const path=require('node:path')
const fs=require('node:fs')
const {execFile}=require('node:child_process')
const {plan,inputFlags}=require('./renditions')
const home=process.env.FFMPEG_DIR
const devicePath=process.env.VAAPI_DEVICE||'/dev/dri/renderD128'
const env=home?{...process.env,LD_LIBRARY_PATH:home+'/lib',LIBVA_DRIVERS_PATH:home+'/lib/dri'}:process.env
const seconds=4
const rates={smooth:2500,standard:5000,high:8000}
function cadence(stream,tier){
  const [a,b]=String(stream.avg_frame_rate || '').split('/').map(Number)
  const fps=a/b
  if(tier==='smooth' && fps>30 && fps<=60)return a+'/'+(2*b)
  if(fps>60)return tier==='smooth'?'30':'60'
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
  if(target)filters.unshift("fps=fps="+target)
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

const batch=require('./batch')
const GpuGuard=require('./gpuGuard')
const guard=new GpuGuard()
const binary=home?home+'/ffmpeg':'ffmpeg'
let batchRetry=0

function supportsGpu(meta){
  return process.env.HW_ACCEL!=='cpu' && meta.stream.width>=256 && meta.stream.height>=128 &&
    (home || !plan(meta.stream)[0].hdr) && fs.existsSync(devicePath)
}
function single(args,job){
  return new Promise((resolve,reject)=>{
    job.child=execFile(binary,args,{env,encoding:'buffer',timeout:job.mode==='VAAPI'?9000:18000,
      killSignal:'SIGKILL',maxBuffer:12*1024*1024},(err,bytes)=>{
      job.child=null
      if(err || bytes.length<188){
        const reason=err?.killed?'timeout':err?.code?'exit':'error'
        return reject(Object.assign(Error('未生成分片'),{reason}))
      }
      resolve(bytes)
    })
  })
}

async function run(file,job,deliver){
  const {meta,index}=job
  // One token represents one FFmpeg child, never an HTTP request.
  async function attempt(n,multi){
    const token=supportsGpu(meta) && guard.start(performance.now())
    job.mode=token?'VAAPI':'CPU'
    try{
      const args=argumentsFor(file.input,meta,index+n,!!token)
      if(multi)await batch(binary,env,args,job,deliver)
      else {
        const data=await single(args,job)
        if(!job.cancelled)deliver(n,data)
      }
      if(token)guard[job.cancelled?'cancel':'success'](token,performance.now())
      return true
    }catch(err){
      // A segmentation error is not evidence of a broken device.
      if(token){
        if(job.cancelled || !err.reason)guard.cancel(token,performance.now())
        else {
          guard.failure(token,performance.now(),err.reason)
          console.warn('[Live] 核显异常',err.reason,'冷却',guard.status(performance.now()).cooldownSeconds,'秒')
        }
      }
      if(job.cancelled)return true
      if(multi){
        batchRetry=performance.now()+60000
        console.warn('[Live] 本批次回退单片')
      }else if(!token)throw err
      return false
    }
  }
  if(job.count>1 && guard.consecutive===0 && performance.now()>=batchRetry && await attempt(0,true))return
  // Preserve the requested representation on in-flight retries. Future cold
  // requests during a GPU cooldown will be served from a single lighter tier.
  for(const [n,part] of job.parts.entries()){
    if(job.cancelled || part.done || (!part.demand && job.count>1))continue
    if(!(await attempt(n,false)) && !job.cancelled && part.demand){
      job.mode='CPU'
      const bytes=await single(argumentsFor(file.input,meta,index+n,false),job)
      if(!job.cancelled)deliver(n,bytes)
    }
  }
}
function canBatch(){return guard.consecutive===0 && performance.now()>=batchRetry}
module.exports={master,playlist,argumentsFor,rates,run,guard,canBatch,supportsGpu}
