import {useEffect,useRef,useState} from 'react'
import {parseSup,draw} from './pgs.mjs'

export default function PgsLayer({videoRef,prefix,controls,scale,offset}){
  const canvas=useRef(null)
  const options=useRef({})
  const refresh=useRef()
  useEffect(()=>{
    options.current={scale,offset,controls}
    refresh.current?.()
  },[scale,offset,controls])
  const [failed,setFailed]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    const video=videoRef.current,layer=canvas.current
    const windows=new Map()
    let current,disposed=false,raf,problem=false
    setFailed(false)
    function load(block){
      if(windows.has(block))return
      const controller=new AbortController()
      const entry={controller}
      windows.set(block,entry)
      fetch(prefix+'-'+block+'.sup',{signal:controller.signal})
        .then(r=>{if(!r.ok)throw Error('PGS '+r.status);return r.arrayBuffer()})
        .then(buffer=>{
          if(controller.signal.aborted)return
          entry.frames=parseSup(buffer)
          sync()
        }).catch(()=>{
          if(controller.signal.aborted)return
          entry.failed=true
          sync()
        })
    }
    function sync(){
      if(disposed || !video.readyState)return
      const time=video.currentTime,block=Math.floor(time/60)
      for(const [n,entry] of windows){
        if(n!==block && n!==block+1){
          entry.controller.abort()
          windows.delete(n)
        }
      }
      load(block)
      if(time%60>54 && (block+1)*60<video.duration)load(block+1)
      const entry=windows.get(block)
      let frame
      if(entry.frames){
        let lo=0,hi=entry.frames.length
        while(lo<hi){
          const mid=(lo+hi)>>>1
          if(entry.frames[mid].time<=time)lo=mid+1
          else hi=mid
        }
        frame=entry.frames[lo-1]
      }
      if(frame!==current || sync.repaint){
        sync.repaint=false
        current=frame
        try{draw(layer,frame,options.current)}catch{entry.failed=true}
      }
      if(problem!==!!entry.failed){problem=!!entry.failed;setFailed(problem)}
    }
    refresh.current=()=>{sync.repaint=true;sync()}
    function tick(){
      sync()
      if(!video.paused && !disposed)raf=requestAnimationFrame(tick)
    }
    function start(){cancelAnimationFrame(raf);tick()}
    const events={playing:start,loadedmetadata:sync,loadeddata:sync,seeked:sync,timeupdate:sync,pause:sync}
    for(const [name,fn] of Object.entries(events))video.addEventListener(name,fn)
    start()
    return ()=>{
      refresh.current=null
      disposed=true
      cancelAnimationFrame(raf)
      for(const entry of windows.values())entry.controller.abort()
      for(const [name,fn] of Object.entries(events))video.removeEventListener(name,fn)
      draw(layer)
    }
  },[videoRef,prefix,retry])
  return <>
    <canvas ref={canvas} aria-label="PGS 字幕" className="absolute inset-0 w-full h-full pointer-events-none"
      style={{objectFit:'contain'}}/>
    {failed && <button className="absolute left-3 top-14 bg-black/80 rounded z-30 text-xs p-2" onClick={()=>setRetry(n=>n+1)}>PGS 加载失败，点击重试</button>}
  </>
}
