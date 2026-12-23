import {useState,useEffect} from 'react'
import api from '../utils/api'

export default function TranscodePanel({onFinished}){
  const [state,setState]=useState(null)
  useEffect(()=>{
    let active=true, timer,previous
    async function poll(){
      try{
        const {data}=await api.get('/live-status')
        if(!active)return
        if(previous && !data.importing)onFinished()
        previous=data.importing
        setState(data)
      }catch{if(active)setState(null)}
      finally{if(active)timer=setTimeout(poll,5000)}
    }
    poll()
    return ()=>{active=false;clearTimeout(timer)}
  },[onFinished])
  return <details className="rounded-xl border border-dark-700 bg-dark-800 p-4 text-sm">
    <summary className="cursor-pointer">实时转码　<span className="text-gray-300">{!state?'正在获取状态':state.active.length?state.active.map(j=>'#'+j.video+' · '+j.mode+' · '+j.mbps+' Mbps · '+j.index*4+' 秒 · 已用 '+(j.elapsed/1000).toFixed(1)+' 秒').join('、'):'空闲'}</span></summary>
    {state&&<div className="pt-3 text-xs text-gray-300 space-y-2">
      <p>最高 1080P SDR · H.264 · 2.5 / 5 / 8 Mbps · 每段 4 秒</p>
      {state.streams?.map(s=><div key={s.video} className="rounded-lg bg-dark-900 p-3 space-y-1">
        <p>影片 #{s.video} · 最近请求 {s.clients} 端 · {s.cap?
          <span className="text-amber-300">共享限档 · {s.cap==='smooth'?'流畅 2.5':'标准 5'} Mbps</span>:'独立选档，相同分片复用'}</p>
        {s.ms && <p>最近 4 秒分片用时 {(s.ms/1000).toFixed(2)} 秒 · 转码速度 {(4000/s.ms).toFixed(2)} 倍</p>}
        {s.cap && <p>{s.reason} · 已稳定 {s.healthy} / 60 秒</p>}
      </div>)}
      <p>本次服务启动后　核显 {state.gpu} 段 · CPU {state.cpu} 段 · 复用 {state.shared} 次</p>
      <p>当前内存缓存 {state.cached} 段 · 最多保留 90 秒</p>
    </div>}
  </details>
}
