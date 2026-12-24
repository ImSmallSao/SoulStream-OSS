import api from '../../utils/api'
import {withBase} from '../../utils/path'

const wait = ms => new Promise(resolve=>setTimeout(resolve,ms))
function buffered(video,at) {
  const ranges=video.buffered
  for(let i=0;i<ranges.length;i++){
    if(ranges.start(i)<=at+0.15 && ranges.end(i)>at)return ranges.end(i)-at
  }
  return 0
}

// For MKV, read a bounded window of the server's fragmented MP4 stream.
// A seek outside that window requests a new stream from the preceding keyframe.
export function openOriginal(video,room,position,onFail,onInfo) {
  let disposed=false, session, meta, seekTimer, timeout
  const prefix='original/'+room
  const url=withBase('api/'+prefix+'/play')
  const fail=()=>{if(!disposed)onFail()}
  const ready=()=>clearTimeout(timeout)
  function stop(){
    if(session){
      session.controller.abort()
      URL.revokeObjectURL(session.url)
      session=null
    }
    clearTimeout(timeout)
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  async function start(at){
    stop()
    timeout=setTimeout(fail,30000)
    if(meta.type){
      video.src=url
      return
    }
    const Media=window.MediaSource||window.ManagedMediaSource
    const codec=meta.codec==='hevc'
      ? (meta.profile==='Main 10'?'hvc1.2.4.L153.B0':'hvc1.1.6.L153.B0')
      : 'avc1.640028'
    const mime='video/mp4; codecs="'+codec+(meta.audio?',mp4a.40.2':'')+'"'
    if(!Media?.isTypeSupported(mime)) throw Error('codec')
    const media=new Media()
    const state={controller:new AbortController(),url:URL.createObjectURL(media),at,loading:true}
    session=state
    video.disableRemotePlayback=true
    const opened=new Promise(resolve=>media.addEventListener('sourceopen',resolve,{once:true}))
    video.src=state.url
    await opened
    if(session!==state)return
    try {
      const buffer=media.addSourceBuffer(mime)
      media.duration=meta.duration
      const response=await fetch(url+'?at='+at,{signal:state.controller.signal})
      if(!response.ok)throw Error('stream')
      buffer.timestampOffset=Number(response.headers.get('X-Start-Time'))||0
      const reader=response.body.getReader()
      const update=fn=>new Promise((resolve,reject)=>{
        function finish(e){
          buffer.removeEventListener('updateend',finish)
          buffer.removeEventListener('error',finish)
          buffer.removeEventListener('abort',finish)
          state.controller.signal.removeEventListener('abort',finish)
          if(e.type==='updateend')resolve()
          else reject(e)
        }
        for(const name of ['updateend','error','abort'])buffer.addEventListener(name,finish)
        state.controller.signal.addEventListener('abort',finish)
        try{fn()}catch(e){finish(e)}
      })
      while(session===state){
        if(media.streaming===false || buffered(video,video.currentTime)>18){await wait(300);continue}
        if(buffer.buffered.length && video.currentTime-buffer.buffered.start(0)>18){
          await update(()=>buffer.remove(0,video.currentTime-10))
        }
        const {done,value}=await reader.read()
        if(session!==state)return
        if(done){
          if(media.readyState==='open') media.endOfStream()
          break
        }
        await update(()=>buffer.appendBuffer(value))
        if(buffered(video,at)>0)state.loading=false
      }
    } catch(e){if(session===state)fail()}
  }
  function seek(){
    clearTimeout(seekTimer)
    seekTimer=setTimeout(()=>{
      if(!session || disposed || buffered(video,video.currentTime))return
      if(session.loading && Math.abs(video.currentTime-session.at)<12)return
      start(video.currentTime).catch(fail)
    },180)
  }
  video.addEventListener('seeking',seek)
  video.addEventListener('canplay',ready)
  video.addEventListener('error',fail)
  const ticket=new AbortController()
  api.post('/'+prefix,{}, {signal:ticket.signal,timeout:18000}).then(({data})=>{
    if(disposed)return
    meta=data
    onInfo(data)
    return start(position())
  }).catch(fail)
  return ()=>{
    disposed=true
    ticket.abort()
    clearTimeout(seekTimer)
    video.removeEventListener('seeking',seek)
    video.removeEventListener('canplay',ready)
    video.removeEventListener('error',fail)
    stop()
  }
}
