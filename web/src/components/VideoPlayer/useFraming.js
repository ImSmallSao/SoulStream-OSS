import {useEffect,useState} from 'react'
import {bounds,zoomFor} from './framing.mjs'

export default function useFraming(ref,mode,src){
  const [zoom,setZoom]=useState(1)
  useEffect(()=>{
    const video=ref.current
    if(!video || mode==='original'){setZoom(1);return}
    let box={width:1,height:1},last,disabled=false
    const canvas=document.createElement('canvas')
    canvas.width=320
    canvas.height=180
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    function resize(){
      if(video.videoWidth && video.clientHeight){
        setZoom(zoomFor(video.videoWidth/video.videoHeight,video.clientWidth/video.clientHeight,box,mode))
      }
    }
    function sample(){
      if(video.readyState<2 || disabled)return
      try{
        ctx.drawImage(video,0,0,320,180)
        const next=bounds(ctx.getImageData(0,0,320,180).data,320,180)
        if(!next)return
        if(last && last.width===next.width && last.height===next.height){
          box=next
          resize()
        }
        last=next
      }catch{disabled=true}
    }
    function check(){resize();sample()}
    const observer=new ResizeObserver(resize)
    observer.observe(video)
    video.addEventListener('resize',resize)
    video.addEventListener('loadeddata',check)
    video.addEventListener('seeked',check)
    check()
    const timer=setInterval(()=>{
      if(!video.paused || box!==last)sample()
    },900)
    return ()=>{
      observer.disconnect()
      clearInterval(timer)
      video.removeEventListener('resize',resize)
      video.removeEventListener('loadeddata',check)
      video.removeEventListener('seeked',check)
    }
  },[ref,mode,src])
  return zoom
}
