// The playlist levels are sorted by bandwidth by hls.js.
const tiers=['smooth','standard','high']
const names=['流畅','标准','高画质']
const minimumMbps=[3.4,6.5,10.3]

// Keep the recent delivery history per viewer. A seek can spend seconds
// waiting for the first byte even on a fast connection.
export function startingLevel(connection){
  // A hint for the first request only. Real transfer samples decide the rest.
  const speed=connection?.downlink
  return connection?.saveData || (Number.isFinite(speed) && speed>0 && speed<5.5) ? 0 : 1
}

export function controller(initial=1){
  let level=initial, stable=null, previous=null, history=[]
  const recent=now=>history.filter(h=>now-h.at<60000)
  function status(now){
    const samples=recent(now)
    const last=samples[samples.length-1]
    const weak=samples.filter(s=>s.weak)
    return {tier:tiers[level],
      constrained:weak.length>=2 || weak.some(s=>now-s.at<15000),
      cause:last && now-last.at<15000 ? last.cause : 'unknown'}
  }
  function choose({now=performance.now(),mbps,elapsed,download=elapsed,buffer,
    stall=false,dropped=false,reset=false,locating=false,paused=false,encode=0}){
    if(reset){stable=null;previous=null;return level}
    history=recent(now)
    const falling=previous!=null && buffer<previous-0.8
    previous=locating || paused ? null : buffer
    // A slow transfer consumes actual playback time. A single slow encode
    // or a one-off seek does not necessarily warrant a new rendition.
    const slow=mbps<minimumMbps[level] || download>3.8
    const late=!locating && elapsed>4 && (falling || buffer<6)
    const prior=history[history.length-1]
    const repeatedLate=late && prior?.late && now-prior.at<15000
    // A 4 Mbps link can keep up with smooth video while still needing
    // extra reserve. Do not shrink the buffer just because that tier fits.
    const weak=slow || (level===0 && mbps<minimumMbps[1]) || (repeatedLate && encode<2.5)
    const cause=dropped?'decode':slow?'network':late && encode>=2.5?'encode':
      weak?'network':'unknown'
    history.push({at:now,weak,late,cause})
    if(history.length>32)history.shift()
    if(stall || dropped || slow || repeatedLate){
      stable=null
      if(stall || dropped || mbps<5 || buffer<3)level=0
      else level=Math.max(0,level-1)
    }else if(!paused && !locating && level<2 && buffer>=10 &&
             mbps>[8,13][level] && elapsed<3.6){
      stable??=now
      if(now-stable>=30000 && !status(now).constrained){level++;stable=null}
    }else stable=null
    return level
  }
  choose.status=status
  return choose
}

export function bufferTarget(paused,waiting,constrained){
  if(paused && !waiting)return [8,12]
  if(constrained)return [28,36]
  return waiting?[20,24]:[16,24]
}

export function monitor(hls,video,events,label,update=()=>{},waiting=()=>false,initial=1){
  const choose=controller(initial)
  let last,started=false,locating=true
  function tune(){
    const state=choose.status(performance.now())
    const [target,limit]=bufferTarget(video.paused,waiting(),state.constrained)
    hls.config.maxBufferLength=target
    hls.config.maxMaxBufferLength=limit
    return state
  }
  tune()
  const apply=sample=>{
    const next=choose(sample)
    if(next!==hls.nextLoadLevel)hls.loadLevel=next
    return tune()
  }
  hls.on(events.MANIFEST_PARSED,()=>{hls.loadLevel=initial})
  const actual=new WeakMap()
  hls.on(events.FRAG_CHANGED,(_, {frag})=>label(actual.get(frag)||names[frag.level]))
  hls.on(events.FRAG_LOADED,(_, {frag,networkDetails})=>{
    if(frag.type!=='main')return
    const header=name=>networkDetails?.getResponseHeader?.(name)??networkDetails?.headers?.get(name)
    const tier=tiers.indexOf(header('X-Stream-Tier'))
    if(tier>=0)actual.set(frag,names[tier]+(header('X-Stream-Shared')==='1'?' · 共享':''))
    if(frag.duration<3)return
    const {loading,loaded}=frag.stats
    const elapsed=(loading.end-loading.start)/1000
    const ttfb=(loading.first-loading.start)/1000
    const download=Math.max(0,elapsed-ttfb)
    const mbps=loaded*8/Math.max(1,loading.end-loading.first)/1000
    const mode=header('X-Stream-Mode')
    const rawEncode=header('X-Stream-Encode-Ms')
    const encode=rawEncode!=null?Number(rawEncode)/1000:undefined
    const buffer=hls.mainForwardBufferInfo?.len||0
    const q=video.getVideoPlaybackQuality?.()
    const dropped=q && last && q.totalVideoFrames-last.totalVideoFrames>60 &&
      (q.droppedVideoFrames-last.droppedVideoFrames)/(q.totalVideoFrames-last.totalVideoFrames)>0.12
    last=q
    apply({now:performance.now(),mbps,elapsed,download,encode,buffer,dropped,locating,paused:video.paused})
    locating=false
    update({size:(loaded/1e6).toFixed(2),ttfb:ttfb.toFixed(2),download:download.toFixed(2),
      encode:Number.isFinite(encode)?encode.toFixed(2):null,
      mode:({cache:'缓存',shared:'复用',prefetch:'预缓冲',VAAPI:'核显',CPU:'CPU'})[mode]||'实时'})
  })
  const playing=()=>{started=true;choose({reset:true});tune()}
  const stalled=()=>{
    if(started && !video.paused && !video.seeking && !locating && tune().constrained)
      apply({stall:true,mbps:0,buffer:0})
  }
  const pause=()=>{choose({reset:true});tune()}
  const seeking=()=>{started=false;locating=true;last=null;choose({reset:true})}
  video.addEventListener('pause',pause)
  video.addEventListener('playing',playing)
  video.addEventListener('waiting',stalled)
  video.addEventListener('seeking',seeking)
  hls.on(events.DESTROYING,()=>{
    video.removeEventListener('pause',pause)
    video.removeEventListener('playing',playing)
    video.removeEventListener('waiting',stalled)
    video.removeEventListener('seeking',seeking)
  })
  // Retune on heartbeats too. A manual pause can replace a synchronized wait
  // without the browser generating another pause event.
  return tune
}
