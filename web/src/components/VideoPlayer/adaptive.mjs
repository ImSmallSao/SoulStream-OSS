// Levels are sorted by bandwidth by hls.js. Each player owns its own history.
export function controller(){
  let level=1, stable=null
  return ({now,mbps,elapsed,buffer,stall=false,dropped=false})=>{
    const slow=mbps<[3.4,6.5,10.3][level] || elapsed>4
    if(stall || dropped || slow){
      stable=null
      if(stall || dropped || mbps<5 || (slow && buffer<3))level=0
      else level=Math.max(0,level-1)
    }else if(level<2 && buffer>=10 && mbps>[8,13][level] && elapsed<3.6){
      stable??=now
      if(now-stable>=30000){level++;stable=null}
    }else stable=null
    return level
  }
}

export function monitor(hls,video,events,label){
  const choose=controller()
  let last,started=false
  const apply=sample=>{
    const next=choose(sample)
    if(next!==hls.nextLoadLevel)hls.loadLevel=next
  }
  hls.on(events.MANIFEST_PARSED,()=>{hls.loadLevel=1})
  const names=['流畅','标准','高画质']
  const actual=new WeakMap()
  hls.on(events.FRAG_CHANGED,(_, {frag})=>label(actual.get(frag)||names[frag.level]))
  hls.on(events.FRAG_LOADED,(_, {frag,networkDetails})=>{
    if(frag.type!=='main')return
    const header=name=>networkDetails?.getResponseHeader?.(name)??networkDetails?.headers?.get(name)
    const tier=['smooth','standard','high'].indexOf(header('X-Stream-Tier'))
    if(tier>=0)actual.set(frag,names[tier]+(header('X-Stream-Shared')==='1'?' · 共享':''))
    if(frag.duration<3)return
    const {loading,loaded}=frag.stats
    // First-byte wait includes on-demand encoding. Measure transfer separately.
    const mbps=loaded*8/Math.max(1,loading.end-loading.first)/1000
    const elapsed=(loading.end-loading.start)/1000
    const buffer=hls.mainForwardBufferInfo?.len||0
    const q=video.getVideoPlaybackQuality?.()
    const dropped=q && last && q.totalVideoFrames-last.totalVideoFrames>60 &&
      (q.droppedVideoFrames-last.droppedVideoFrames)/(q.totalVideoFrames-last.totalVideoFrames)>0.12
    last=q
    apply({now:performance.now(),mbps,elapsed,buffer,dropped})
  })
  const playing=()=>{started=true}
  const waiting=()=>{
    if(started&&!video.paused&&!video.seeking)apply({stall:true})
  }
  const seeking=()=>{started=false;last=null}
  video.addEventListener('playing',playing)
  video.addEventListener('waiting',waiting)
  video.addEventListener('seeking',seeking)
  hls.on(events.DESTROYING,()=>{
    video.removeEventListener('playing',playing)
    video.removeEventListener('waiting',waiting)
    video.removeEventListener('seeking',seeking)
  })
}

// HEAD runs the authenticated segment handler without sending a second body.
// Only a real download can trigger one lookahead, never another HEAD.
export function lookAhead(video,signal){
  return (xhr,url)=>{
    const match=/\/(?:smooth|standard|high)-(\d+)\.ts$/.exec(url)
    if(!match)return
    xhr.addEventListener('progress',()=>{
      if(xhr.getResponseHeader('X-Stream-Tier')!=='smooth')return
      const next=Number(match[1])+1
      if(signal.aborted || next*4>=video.duration || next*4-video.currentTime>16)return
      const path=url.replace(match[0],'/smooth-'+next+'.ts')
      fetch(path,{method:'HEAD',signal,cache:'no-store'}).catch(()=>{})
    },{once:true})
  }
}
