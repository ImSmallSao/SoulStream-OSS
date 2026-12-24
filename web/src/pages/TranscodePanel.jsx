import {useState,useEffect,useRef} from 'react'
import api from '../utils/api'

const names={smooth:'流畅',standard:'标准',high:'高画质'}
const causes={network:'下载偏慢',encode:'转码偏慢',decode:'设备解码',gesture:'等待点击播放',
  seek:'定位中',loading:'加载播放源',unknown:'等待媒体数据'}
const actions={wait:'正在等待',resume:'自动续播',pause:'保持暂停',play:'手动继续',timeout:'等待超时',leave:'已离房'}
function deviceText(g){
  if(g.state==='cooldown')return '核显冷却中，约 '+g.cooldownSeconds+' 秒后可重试'
  if(g.state==='ready')return '下次需要转码时尝试恢复核显'
  if(g.state==='probing')return '正在验证核显是否恢复'
  return '核显保护待命'
}
function describe(j){
  return '#'+j.video+' · '+(j.preview?'提前准备':'按需转码')+' · '+(j.mode==='VAAPI'?'核显':j.mode)+
    ' · '+j.mbps+' Mbps · 从 '+j.index*4+' 秒开始 · 已用 '+(j.elapsed/1000).toFixed(1)+' 秒'
}

export default function TranscodePanel({onFinished}){
  const [state,setState]=useState(null)
  const previous=useRef({importRevision:0,importing:0})
  useEffect(()=>{
    let active=true, timer
    async function poll(){
      try{
        const {data}=await api.get('/live-status')
        if(!active)return
        // A quick import can start and finish entirely between two polls.
        if(!data.importing && (previous.current.importing || previous.current.importRevision!==data.importRevision))
          onFinished()
        previous.current={importing:data.importing,importRevision:data.importRevision}
        setState(data)
      }catch{if(active)setState(null)}
      finally{if(active)timer=setTimeout(poll,5000)}
    }
    poll()
    return ()=>{active=false;clearTimeout(timer)}
  },[onFinished])
  return <details className="rounded-xl border border-dark-700 bg-dark-800 p-4 text-sm">
    <summary className="cursor-pointer">实时转码　<span className="text-gray-300">{!state?'正在获取状态':state.active.length?state.active.map(describe).join('、'):'空闲'}</span></summary>
    {state&&<div className="pt-3 text-xs text-gray-300 space-y-2">
      <p>最高 1080P SDR · H.264 · 2.5 / 5 / 8 Mbps · 每段 4 秒{state.queue>0 && ' · '+state.queue+' 项排队中'}</p>
      {state.capacity && <p>最多同时转码 {state.capacity} 路 · {state.prefetchSeconds>=4
        ? '预备目标上限 '+state.prefetchSeconds+' 秒（含播放器缓存）'
        : '仅按需转码，提前准备已关闭'}</p>}
      {state.streams?.map((s,i)=><div key={s.video+'-'+i} className="rounded-lg bg-dark-900 p-3 space-y-2">
        <p>影片 #{s.video} · 最近请求 {s.clients} 端 · {s.cap?
          <span className="text-amber-300">共享限档 · {s.cap==='smooth'?'流畅 2.5':'标准 5'} Mbps</span>:'独立选档，相同分片复用'}</p>
        {s.ms && <p>最近 4 秒分片用时 {(s.ms/1000).toFixed(2)} 秒 · 转码速度 {(4000/s.ms).toFixed(2)} 倍</p>}
        {s.cap && <p>{s.reason} · 已稳定 {s.healthy} / 60 秒</p>}
        {s.windows?.map((w,k)=><p key={k}>
          播放端 {k+1} · {names[w.tier]}{w.constrained?' · 弱网':''}{w.holding?' · 同步等待':''} · 本地缓存 {w.buffer} 秒 ·
          含服务端共备好 {w.ahead} 秒，目标 {w.goal} 秒
        </p>)}
      </div>)}
      <p>本次服务启动后　核显 {state.gpu} 段 · CPU {state.cpu} 段 · 复用 {state.shared} 次 · 缓存命中 {state.hits} 次</p>
      {state.maxBytes>0 && <p>内存缓存 {state.cached} 段 · {(state.cacheBytes/1048576).toFixed(1)} / {state.maxBytes/1048576} MiB · 最长保留 150 秒</p>}
      {state.guard && <p className={state.guard.state==='healthy'?'':'text-amber-300'}>{deviceText(state.guard)} · 异常 {state.guard.failures} 次（含超时 {state.guard.timeouts} 次） · 已恢复 {state.guard.recoveries} 次</p>}
      {state.events?.length>0 && <div className="border-t border-dark-700 pt-3 space-y-1">
        <strong>最近的同步等待</strong>
        {state.events.slice(0,5).map((e,i)=><p key={e.at+'-'+i}>
          {new Date(e.at).toLocaleTimeString()} · 影片 #{e.video} 第 {e.position} 秒 · {causes[e.cause]} · {actions[e.action]}
          {e.elapsed!=null && '（'+(e.elapsed/1000).toFixed(1)+' 秒）'}
        </p>)}
      </div>}
    </div>}
  </details>
}
