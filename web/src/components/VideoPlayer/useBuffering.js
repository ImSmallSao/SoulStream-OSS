import {useEffect,useRef} from 'react'
import {ahead,recovery,waitPolicy} from './recovery.mjs'

export function useBuffering(ref,connected,sync,report,needsGesture,delivery,original,userId){
  const current=useRef(sync)
  const stalled=useRef(false)
  const reserve=useRef(null)
  if(!reserve.current)reserve.current=waitPolicy()
  current.current=sync
  useEffect(()=>{
    const v=ref.current
    if(!connected || !v)return
    const started=performance.now()
    let since=null, lastCorrection=-Infinity, decoderRetries=0
    function sample(){
      const state=current.current
      if(!state)return
      const now=performance.now()
      // During a seek or source reload the browser can be paused or have no
      // metadata, even though the room is playing. Keep that interval visible.
      const loading=!v.readyState || !!v.error
      const blocked=state.status==='playing' && !v.ended &&
        (needsGesture || loading || v.seeking || v.paused || v.readyState<3)
      if(blocked)since??=now
      else since=null
      stalled.current=blocked
      const stats=original?null:delivery.current?.()
      const tier=original?'source':stats?.tier||'standard'
      const constrained=!!stats?.constrained
      const buffer=ahead(v)
      const cause=needsGesture?'gesture':loading?'loading':v.seeking?'seek':
        v.readyState===2 && buffer>=3.8?'decode':stats?.cause||'unknown'
      const localStall=state.waitingFor===userId && !needsGesture && !v.seeking && !loading
      const target=reserve.current(state,now,buffer,localStall,constrained)
      let ready=false
      if(state.waitingFor!=null){
        const decision=recovery(v,state.currentTime,now-started,decoderRetries,target)
        ready=decision.ready && !needsGesture
        // During a hold there are no periodic force-syncs. Retry if the initial
        // seek did not stick, without sending a user seek to the room.
        if(decision.seek!=null && now-started>=500 && now-lastCorrection>=1500){
          if(decision.wake)decoderRetries++
          lastCorrection=now
          v.currentTime=decision.seek
        }
      }
      const isBuffering=since!==null && now-since>=700
      // Do not roll a room back to zero when a new media element is booting.
      const elapsed=state.status==='playing' ? Math.max(0,(now-state.received)/1000+state.delay) : 0
      const position=loading ? state.currentTime+elapsed : v.currentTime
      report({revision:state.revision,serverTime:state.serverTime,currentTime:position,ready,isBuffering,loading,
        tier,constrained,cause,buffer:Math.round(buffer*100)/100},
        state.waitingFor!=null || isBuffering)
    }
    let timer
    function changed(){
      clearTimeout(timer)
      sample()
      if(stalled.current)timer=setTimeout(sample,750)
    }
    const events=['waiting','playing','seeking','seeked','canplay','pause','emptied','error','visibilitychange']
    for(const name of events)(name==='visibilitychange'?document:v).addEventListener(name,changed)
    const interval=setInterval(sample,sync?.waitingFor!=null ? 500 : 1500)
    changed()
    return ()=>{
      for(const name of events)(name==='visibilitychange'?document:v).removeEventListener(name,changed)
      clearTimeout(timer)
      clearInterval(interval)
      stalled.current=false
    }
  },[ref,connected,report,sync?.revision,sync?.waitingFor,needsGesture,delivery,original,userId])
  return stalled
}
