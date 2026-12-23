import {useEffect,useState} from 'react'

const textDefaults={color:'#ffffff',size:100,bottom:10}
const defaults={...textDefaults,scale:100,offset:0}
export function useSubtitleStyle(userId){
  const key='soul-subtitle-style:'+userId
  const [style,set]=useState(()=>{
    try{return {...defaults,...JSON.parse(localStorage.getItem(key))}}
    catch{return defaults}
  })
  function change(patch){
    const next=patch?{...style,...patch}:defaults
    set(next)
    try{localStorage.setItem(key,JSON.stringify(next))}catch{}
  }
  return [style,change]
}

export function SubtitleOptions({style,change}){
  return <fieldset className="space-y-3">
    <legend className="font-medium">字幕样式</legend>
    <div style={{color:style.color,fontSize:16*style.size/100+'px'}} className="bg-dark-800 p-2 rounded text-center">字幕预览</div>
    <label className="flex items-center justify-between">字幕颜色
      <input type="color" aria-label="字幕颜色" value={style.color} onChange={e=>change({color:e.target.value})}/>
    </label>
    <label className="block">字号 · {style.size}%
      <input type="range" aria-label="字幕大小" min="60" max="180" step="5" className="w-full block h-7 accent-accent"
        value={style.size} onChange={e=>change({size:Number(e.target.value)})}/>
    </label>
    <label className="block">距底部 · {style.bottom}%
      <input type="range" aria-label="字幕位置" min="0" max="90" className="w-full block h-7 accent-accent"
        value={style.bottom} onChange={e=>change({bottom:Number(e.target.value)})}/>
    </label>
    <button onClick={()=>change(textDefaults)} className="text-gray-300 py-2">重置字幕样式</button>
  </fieldset>
}

// Parse WebVTT on a separate media element. HLS clears tracks on its own element.
export function Subtitles({videoRef,url,style,controls}){
  const [text,setText]=useState('')
  const [failed,setFailed]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    setText('')
    setFailed(false)
    if(!url)return
    const video=videoRef.current
    const parser=document.createElement('video')
    const track=document.createElement('track')
    let cues=[],timer,previous=''
    function sync(){
      const time=video.currentTime
      // Binary search the start time, retaining overlapping cues.
      let lo=0,hi=cues.length
      while(lo<hi){
        const mid=(lo+hi)>>>1
        if(cues[mid].cue.startTime<=time)lo=mid+1
        else hi=mid
      }
      const lines=[]
      for(let i=lo-1;i>=0 && cues[i].until>time;i--){
        const {cue}=cues[i]
        if(cue.endTime<=time)continue
        if(!cues[i].text){
          const fragment=cue.getCueAsHTML?.()
          fragment?.querySelectorAll('br').forEach(br=>br.replaceWith('\n'))
          cues[i].text=fragment?.textContent??cue.text
        }
        lines.unshift(cues[i].text)
      }
      const next=lines.join('\n')
      if(next!==previous){previous=next;setText(next)}
    }
    function stop(){clearInterval(timer);sync()}
    function play(){stop();timer=setInterval(sync,60)}
    const events={playing:play,pause:stop,ended:stop,seeked:sync,timeupdate:sync,loadedmetadata:sync}
    track.onload=()=>{
      let until=0
      cues=Array.from(track.track.cues||[],cue=>{
        until=Math.max(until,cue.endTime)
        return {cue,until}
      })
      if(!cues.length){setFailed(true);return}
      for(const [name,fn] of Object.entries(events))video.addEventListener(name,fn)
      if(video.paused)sync()
      else play()
    }
    track.onerror=()=>setFailed(true)
    track.kind='subtitles'
    track.src=url
    parser.appendChild(track)
    track.track.mode='hidden'
    return ()=>{
      clearInterval(timer)
      for(const [name,fn] of Object.entries(events))video.removeEventListener(name,fn)
      track.onload=track.onerror=null
      track.remove()
    }
  },[videoRef,url,retry])
  if(failed)return <button className="absolute left-3 top-14 bg-black/80 rounded z-30 text-xs p-2" onClick={()=>setRetry(n=>n+1)}>字幕加载失败，点击重试</button>
  if(!text)return null
  return <div className="caption-layer" style={{
    color:style.color, fontSize:`calc(clamp(16px, min(4.5cqw, 5.2cqh), 54px) * ${style.size/100})`,
    bottom:`max(${style.bottom}cqh, ${controls?'min(84px, 39cqh)':'2cqh'})`
  }}><span>{text}</span></div>
}

export function PgsOptions({style,change}){
  return <fieldset className="space-y-3">
    <legend>蓝光图形字幕</legend>
    <p className="text-xs text-gray-300">保留原盘字体和配色，放大时自动限制在画面内。</p>
    <label className="block">缩放 · {style.scale}%
      <input aria-label="PGS 缩放" type="range" min="60" max="160" step="5" className="block w-full h-7 accent-accent"
        value={style.scale} onChange={e=>change({scale:Number(e.target.value)})}/>
    </label>
    <label className="block">垂直位置 · {style.offset===0?'原位':(style.offset>0?'上移':'下移')+Math.abs(style.offset)+'%'}
      <input aria-label="PGS 位置" type="range" min="-30" max="80" className="block w-full h-7 accent-accent"
        value={style.offset} onChange={e=>change({offset:Number(e.target.value)})}/>
    </label>
    <button onClick={()=>change({scale:100,offset:0})}>重置图形字幕</button>
  </fieldset>
}
