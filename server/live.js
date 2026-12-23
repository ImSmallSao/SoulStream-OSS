const path=require('node:path')
const fs=require('node:fs')
const {execFile}=require('node:child_process')
const {plan,inputFlags}=require('./renditions')
const home=process.env.FFMPEG_DIR
const devicePath=process.env.VAAPI_DEVICE||'/dev/dri/renderD128'
const env=home?{...process.env,LD_LIBRARY_PATH:home+'/lib',LIBVA_DRIVERS_PATH:home+'/lib/dri'}:process.env
const seconds=4
const TranscodeLoad=require('./transcodeLoad')
const loads=new Map()
function pruneLoads(){
  const now=performance.now()
  for(const [key,load] of loads){
    load.expire(now)
    if(!load.clients.size)loads.delete(key)
  }
}
const cache=new Map(), jobs=new Map()
let gpuRetry=0
const stats={gpu:0,cpu:0,shared:0}
const rates={smooth:2500,standard:5000,high:8000}
function cadence(stream,tier){
  const [a,b]=String(stream.avg_frame_rate || '').split('/').map(Number)
  const fps=a/b
  if(tier==='smooth' && fps>30 && fps<=60)return a+'/'+(2*b)
  if(fps>60 || !(fps>0))return tier==='smooth'?'30':'60'
  return null
}
function master(stream){
  const {w,h}=plan(stream)[0]
  const lines=['#EXTM3U','#EXT-X-VERSION:3','#EXT-X-INDEPENDENT-SEGMENTS']
  for(const tier of ['standard','smooth','high']){
    const rate=rates[tier]
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${(rate*1.25+300)*1000},AVERAGE-BANDWIDTH=${(rate*1.07+220)*1000},RESOLUTION=${w}x${h}`,tier+'.m3u8')
  }
  return lines.join('\n')+'\n'
}
function playlist(duration,tier){
  if(!(duration>0 && duration<=604800))throw Error('影片时长无效')
  const lines=['#EXTM3U','#EXT-X-VERSION:3','#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-TARGETDURATION:4','#EXT-X-MEDIA-SEQUENCE:0']
  for(let t=0;t<duration;t+=seconds)
    lines.push('#EXTINF:'+Math.min(seconds,duration-t).toFixed(6)+',',(tier?tier+'-':'')+t/seconds+'.ts')
  return lines.join('\n')+'\n#EXT-X-ENDLIST\n'
}
function argumentsFor(input,meta,index,gpu){
  const {w,h,hdr}=plan(meta.stream)[0]
  const tier=meta.tier||'standard'
  const rate=rates[tier]
  const target=cadence(meta.stream,tier)
  const start=index*seconds
  const device=['-init_hw_device','vaapi=va:'+devicePath,'-filter_hw_device','va','-hwaccel','vaapi','-hwaccel_output_format','vaapi']
  const filters=gpu?[`scale_vaapi=w=${w}:h=${h}:format=${hdr?'p010':'nv12'}`]:
    [`scale=w=${w}:h=${h}:flags=fast_bilinear`]
  if(target)filters.unshift('fps=fps=min(source_fps\\,'+target+')')
  if(hdr && !home){
    filters.splice(filters.length-1,1,plan(meta.stream)[0].filter)
  }else if(hdr){
    if(gpu)filters.push('hwdownload','format=p010le')
    else filters.push('format=yuv420p10le')
    filters.push('tonemapx=tonemap=bt2390:format='+(gpu?'nv12':'yuv420p'))
    if(gpu)filters.push('hwupload')
  }else if(!gpu)filters.push('format=yuv420p')
  const args=['-nostdin','-loglevel','error',...(gpu?device:[]),...inputFlags(input),
    '-ss',String(start),'-i',input,'-t',String(Math.min(seconds,meta.duration-start)),
    '-map','0:v:0','-map','0:a:0?','-vf',filters.join(','),
    ...(gpu?['-c:v','h264_vaapi']:['-c:v','libx264','-preset','ultrafast']),
    '-g','120','-bf','0','-b:v',rate+'k','-maxrate',Math.round(rate*1.12)+'k','-bufsize',rate*2+'k',
    '-c:a','aac','-b:a','192k','-ac','2','-ar','48000']
  if(hdr)args.push('-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
    '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0')
  return [...args,'-output_ts_offset',String(start),'-muxdelay','0','-f','mpegts','pipe:1']
}
function encode(input,meta,index,gpu,job){
  const args=argumentsFor(input,meta,index,gpu)
  return new Promise((resolve,reject)=>{
    job.mode=gpu?'VAAPI':'CPU'
    job.child=execFile(home?home+'/ffmpeg':'ffmpeg',args,{env,encoding:'buffer',timeout:18000,killSignal:'SIGKILL',maxBuffer:12*1024*1024},
      (err,bytes,stderr)=>{
        job.child=null
        if(err||!bytes.length)return reject(Error(stderr.toString().slice(-320)||'未生成分片'))
        stats[gpu?'gpu':'cpu']++
        resolve(bytes)
      })
  })
}
function evict(){
  let total=0
  for(const [k,entry] of [...cache].reverse()){
    if(entry.until<Date.now()||total+entry.bytes.length>96*1024*1024)cache.delete(k)
    else total+=entry.bytes.length
  }
}
setInterval(()=>{evict();pruneLoads()},10000).unref()
async function segment(open,meta,index,res){
  if(!Number.isSafeInteger(index)||index<0||index*seconds>=meta.duration)return res.sendStatus(404)
  pruneLoads()
  const load=loads.get(meta.key)||new TranscodeLoad(meta.videoId)
  loads.set(meta.key,load)
  const tier=load.request(meta.client,meta.tier,performance.now(),res.req.method==='HEAD')
  meta={...meta,tier}
  res.set('X-Stream-Tier',tier)
  res.set('X-Stream-Shared',load.cap?'1':'0')
  const key=meta.key+'/'+tier+'/'+index
  const send=bytes=>res.type('video/mp2t').send(bytes)
  evict()
  if(cache.has(key)){stats.shared++;return send(cache.get(key).bytes)}
  let job=jobs.get(key)
  if(!job){
    if(jobs.size>=4)return res.sendStatus(503)
    const file=open()
    const started=performance.now(),generation=load.generation
    job={started,viewers:0,child:null,video:meta.videoId,index,mbps:rates[meta.tier]/1000}
    jobs.set(key,job)
    job.result=(async()=>{
      try{
        let bytes
        if(meta.stream.width>=256 && meta.stream.height>=128 && Date.now()>gpuRetry && process.env.HW_ACCEL!=='cpu' && (home || !plan(meta.stream)[0].hdr) && fs.existsSync(devicePath)){
          try{bytes=await encode(file.input,meta,index,true,job)}
          catch(e){
            if(!job.viewers)throw e
            console.warn('[Live] GPU fallback',e.message)
            gpuRetry=Date.now()+30000
          }
        }
        if(!bytes)bytes=await encode(file.input,meta,index,false,job)
        if(job.viewers && meta.duration-index*seconds>=seconds){
          const now=performance.now()
          load.record(index,Math.max(1,Math.round(now-started)),now,generation)
        }
        cache.set(key,{bytes,until:Date.now()+90000})
        evict()
        return bytes
      }finally{file.close();jobs.delete(key)}
    })()
  }else stats.shared++
  job.viewers++
  res.once('close',()=>{
    if(--job.viewers===0 && job.child)job.child.kill('SIGKILL')
  })
  try{const bytes=await job.result;if(!res.destroyed)send(bytes)}
  catch(e){if(!res.destroyed){console.warn('[Live]',e.message);res.sendStatus(503)}}
}
function status(){
  pruneLoads()
  const now=performance.now()
  const streams=Array.from(loads.values(),load=>load.status(now))
  return {...stats,streams,cached:cache.size,active:[...jobs.values()].map(({video,index,viewers,mode,mbps,started})=>({video,index,viewers,mode,mbps,elapsed:Math.round(now-started)}))}
}
module.exports={master,playlist,segment,status,argumentsFor}
