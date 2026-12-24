const TranscodeLoad=require('./transcodeLoad')
const windowPlan=require('./playbackWindow')
const encoder=require('./liveEncoder')
const {guard,master,playlist,argumentsFor,rates}=encoder

// All indices are shared by source revision + actual tier + segment. Reserve
// keys before opening a file so a queued, prefetched or running part is joined.
const cache=new Map(), jobs=new Map(), loads=new Map(), viewers=new Map()
const running=new Set(), queue=[]
const stats={gpu:0,cpu:0,shared:0,hits:0,prepared:0,errors:0}
const {capacity,maxBytes,prefetchSeconds}=require('./liveOptions')(process.env)
const ttl=150000
let cacheBytes=0, retryPreview=0
const events=[]
const keyFor=(meta,tier=meta.tier)=>meta.key+'/'+tier+'/'

function prune(now){
  for(const [key,load] of loads){
    load.expire(now)
    if(!load.clients.size && ![...viewers.values()].some(v=>v.meta.key===key && v.signal && now-v.signal.at<6500))loads.delete(key)
  }
  for(const [key,entry] of cache){
    if(entry.until>now && cacheBytes<=maxBytes)break
    cache.delete(key)
    cacheBytes-=entry.bytes.length
  }
}
function remember(key,bytes,now){
  cache.set(key,{bytes,until:now+ttl})
  cacheBytes+=bytes.length
  prune(now)
}
function clearParts(job){
  for(const part of job.parts){
    if(jobs.get(part.key)===part)jobs.delete(part.key)
    part.resolve(null)
  }
}
function cancel(job){
  if(job.cancelled)return
  job.cancelled=true
  job.child?.kill('SIGKILL')
  const queued=queue.indexOf(job)
  if(queued!==-1)queue.splice(queued,1)
  clearParts(job)
}
function release(client,finishDemand=false){
  const previous=viewers.get(client)
  viewers.delete(client)
  const load=previous && loads.get(previous.meta.key)
  if(load){
    load.clients.delete(client)
    if(!finishDemand && load.clients.size<2){
      load.samples.clear()
      load.limit(null,'')
    }
  }
  for(const job of [...running,...queue]){
    if(!job.clients.delete(client))continue
    if(!job.clients.size && (!finishDemand || !job.requests))cancel(job)
  }
}
function releaseRoom(room,finishDemand=false){
  for(const [client,v] of viewers)if(v.meta.room===room)release(client,finishDemand)
  // A seek or pause may have detached an in-flight download. Closing the
  // empty room also releases those last references.
  if(!finishDemand)for(const job of [...running,...queue]){
    if(job.meta.room===room && !job.clients.size)cancel(job)
  }
}

function reserve(open,meta,index,load,limit,demand,clients){
  const job={open,meta,index,load,requests:0,clients:new Set(clients),parts:[],
    child:null,queued:performance.now(),mode:'等待',cancelled:false}
  for(let n=0;n<limit;n++){
    const key=keyFor(meta)+(index+n)
    if(jobs.has(key)||cache.has(key)|| (n && (index+n+1)*4>meta.duration))break
    let resolve
    const result=new Promise(done=>{resolve=done})
    const part={job,key,resolve,result,demand:demand && n===0}
    jobs.set(key,part)
    job.parts.push(part)
  }
  job.count=job.parts.length
  return job
}
async function run(job){
  const {load,meta,index}=job
  const generation=load.generation
  job.started=performance.now()
  let previous=job.started, file
  function deliver(n,bytes){
    if(job.cancelled)return
    const part=job.parts[n],now=performance.now()
    const ms=Math.max(1,Math.round(now-previous))
    previous=now
    if(meta.duration-(index+n)*4>=4)load.record(index+n,ms,now,generation)
    stats[job.mode==='VAAPI'?'gpu':'cpu']++
    if(!part.demand)stats.prepared++
    remember(part.key,bytes,now)
    part.done=true
    part.resolve({bytes,ms,mode:job.mode})
  }
  running.add(job)
  try{
    file=job.open()
    await encoder.run(file,job,deliver)
  }catch{
    if(!job.cancelled){
      stats.errors++
      retryPreview=performance.now()+15000
      console.warn('[Live] 无法生成分片',meta.videoId,index)
    }
  }finally{
    clearParts(job)
    running.delete(job)
    file?.close()
    drain()
  }
}
function drain(){
  // Count cancelled children until FFmpeg exits.
  while(queue.length && running.size<capacity)run(queue.shift())
  if(queue.length){
    const spare=[...running].find(j=>!j.requests && !j.cancelled)
    if(spare && ![...running].some(j=>j.cancelled))cancel(spare)
  }
}

// Only a current, authenticated playback heartbeat can enable speculative work.
// Ordinary HTTP downloads and HEADs by themselves never create a rolling job.
function heartbeat(client,room,p,position,holding){
  const viewer=viewers.get(client)
  if(!viewer || viewer.meta.room!==room)return
  if(p.tier==='source'){release(client,true);return}
  const now=performance.now()
  viewer.signal=windowPlan.update(viewer.signal,p,position,holding,now)
  const load=loads.get(viewer.meta.key)
  if(!load)return
  const entry=load.clients.get(client)
  if(entry)entry.at=now
  const {buffer,since,cause}=viewer.signal
  load.predict(now,now-since>5000 && buffer<6 && cause!=='seek' && cause!=='gesture')
}
function plan(v,now){
  const load=loads.get(v.meta.key)
  if(!load)return
  // No new GETs means the player is no longer consuming media. A connected
  // tab sending heartbeats alone must never encode an entire movie.
  if(now-v.at>25000 || guard.consecutive || v.signal?.cause==='gesture')return
  const tier=load.cap || v.requested
  const prefix=keyFor(v.meta,tier)
  // Budget one cache share per viewer at the playlist peak rate. An oversized
  // window would repeatedly evict and re-encode its own first segment.
  const peakBytes=(rates[tier]*1.25+300)*1000*4/8
  const parts=Math.max(0,Math.floor(maxBytes/(viewers.size*peakBytes))-1)
  const goal=Math.min(prefetchSeconds,(v.signal?.buffer || 0)+parts*4)
  const span=windowPlan.windowFor(v.signal,load,now,v.meta.duration,i=>cache.has(prefix+i),Math.floor(goal))
  return {...span,tier,prefix,load}
}
function preview(){
  const now=performance.now()
  prune(now)
  for(const [client,v] of viewers){
    if(now-Math.max(v.at,v.signal?.at||0)>90000)release(client)
    else if(v.signal && now-v.signal.at>6500)v.signal=null
  }
  if(prefetchSeconds<4 || running.size || queue.length || guard.consecutive || now<retryPreview)return
  // Use one idle slot. Prioritize the smallest contiguous reserve first.
  let next
  for(const [client,v] of viewers){
    if(!v.signal || v.meta.duration<=v.signal.position)continue
    const proposal=plan(v,now)
    if(!proposal?.count)continue
    if(!next || proposal.ahead<next.ahead)next={...proposal,v,clients:[client]}
    else if(proposal.prefix===next.prefix && proposal.index===next.index)next.clients.push(client)
  }
  if(!next)return
  const {v,index,load,clients,tier,count}=next
  const job=reserve(v.open,{...v.meta,tier},index,load,encoder.canBatch()?count:1,false,clients)
  if(job.count)run(job)
}
setInterval(preview,500).unref()

async function segment(open,meta,index,res){
  if(!Number.isSafeInteger(index)||index<0||index*4>=meta.duration)return res.sendStatus(404)
  const now=performance.now()
  prune(now)
  const head=res.req.method==='HEAD'
  const last=viewers.get(meta.client)
  const same=last && last.meta.key===meta.key && last.meta.room===meta.room
  const sequential=same && last.index+1===index && now-last.at<15000
  if(!head && last && (!same || (!sequential && last.index!==index) || last.requested!==meta.tier))release(meta.client,true)
  const load=loads.get(meta.key)||new TranscodeLoad(meta.videoId)
  loads.set(meta.key,load)
  const requested=meta.tier
  let tier=load.request(meta.client,requested,now,head)
  // During a fault prefer already produced bytes, then a shared smooth
  // rendition. The first cold request after cooldown probes once.
  if(!guard.available(now) && !cache.has(keyFor(meta,tier)+index) && !jobs.has(keyFor(meta,tier)+index))tier='smooth'
  meta={...meta,tier}
  const key=keyFor(meta)+index
  const signal=same?last.signal:null
  if(!head)viewers.set(meta.client,{open,meta,requested,at:now,index,signal})
  res.set('X-Stream-Tier',tier)
  res.set('X-Stream-Shared',load.cap || tier!==requested?'1':'0')
  const send=bytes=>res.type('video/mp2t').send(bytes)
  if(cache.has(key)){
    jobs.get(key)?.job.clients.add(meta.client)
    stats.shared++
    stats.hits++
    res.set('X-Stream-Mode','cache')
    res.set('X-Stream-Encode-Ms','0')
    return send(cache.get(key).bytes)
  }
  let part=jobs.get(key)
  if(!part){
    if(queue.length>=4)return res.sendStatus(503)
    const batch=!head && prefetchSeconds>=4 && encoder.canBatch() && !load.cap && running.size<capacity
    // On a slow link encode the second startup segment while the first
    // downloads. Never start this work for a manually paused room.
    const startup=meta.starting && tier==='smooth' && index<=1
    const sequentialBatch=sequential && (!meta.managed || windowPlan.target(signal,load,now)>0)
    const limit=batch && startup?2:batch && sequentialBatch?(running.size?2:3):1
    const job=reserve(open,meta,index,load,Math.min(limit,1+Math.floor(prefetchSeconds/4)),true,[meta.client])
    part=job.parts[0]
    queue.push(job)
  }else{
    stats.shared++
    res.set('X-Stream-Mode',part.demand?'shared':'prefetch')
    part.demand=true
  }
  const job=part.job
  job.clients.add(meta.client)
  job.requests++
  res.once('close',()=>{
    job.requests--
    if(!job.requests && !job.cancelled && !job.parts.every(p=>p.done) &&
       (!res.writableFinished || !job.clients.size))cancel(job)
  })
  drain()
  const result=await part.result
  if(res.destroyed)return
  if(!result)return res.sendStatus(503)
  if(!res.get('X-Stream-Mode'))res.set('X-Stream-Mode',result.mode)
  res.set('X-Stream-Encode-Ms',String(result.ms))
  return send(result.bytes)
}

// Only bounded diagnostics, without account names, socket ids or media paths.
function note(room,state,action,p){
  if(action==='wait'){
    events.unshift({room,video:state.videoId,position:Math.round(state.currentTime),
      at:Date.now(),cause:windowPlan.causes.has(p?.cause)?p.cause:'unknown',action})
    events.length=Math.min(events.length,12)
    return
  }
  const e=events.find(e=>e.room===room && e.action==='wait')
  if(e){e.action=action;e.elapsed=Date.now()-e.at}
}
function status(){
  const now=performance.now()
  prune(now)
  const streams=[]
  for(const [key,load] of loads){
    const windows=[]
    for(const v of viewers.values()){
      if(v.meta.key!==key || !v.signal)continue
      const span=plan(v,now)
      if(span?.goal)windows.push({ahead:span.ahead,goal:span.goal,tier:span.tier,buffer:Math.round(v.signal.buffer),
        holding:v.signal.holding,constrained:v.signal.weakUntil>now})
    }
    streams.push({...load.status(now),windows})
  }
  return {...stats,streams,cached:cache.size,cacheBytes,maxBytes,capacity,prefetchSeconds,queue:queue.length,events,
    guard:guard.status(now),active:[...running].map(j=>({
      video:j.meta.videoId,index:j.index,viewers:j.requests,mode:j.mode,mbps:rates[j.meta.tier]/1000,
      count:j.count,elapsed:Math.round(now-j.started),preview:!j.requests
    }))}
}
module.exports={master,playlist,segment,status,argumentsFor,release,releaseRoom,heartbeat,note}
