import {useState,useEffect} from 'react'
import api,{videoApi} from '../utils/api'

const field='bg-dark-800 border border-dark-600 rounded-lg px-3 py-2 text-sm min-w-0'
const btn='rounded-lg px-3 py-2 bg-dark-700 hover:bg-dark-600 disabled:opacity-40 text-sm'
const primary='rounded-lg px-4 py-2 bg-accent text-sm font-medium disabled:opacity-40'
const needsFolder=m=>!m.existing || (m.restore && !m.restoreTo)
const last=p=>p.split('/').pop()
const size=n=>n>=1073741824?(n/1073741824).toFixed(2)+' GB':n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'
const status={paused:'已停止',queued:'排队中',processing:'读取中',done:'已完成',error:'失败'}
const message=e=>e.response?.data?.message||e.message

export default function ScanImportModal({folders,onClose,onSuccess,subtitleTarget}){
  const [dir,setDir]=useState('')
  const [items,setItems]=useState([])
  const [query,setQuery]=useState('')
  const [picked,setPicked]=useState([])
  const [step,setStep]=useState('browse')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [summary,setSummary]=useState('')
  const [plan,setPlan]=useState({movies:[],subs:[]})
  const [tasks,setTasks]=useState({jobs:[],videos:[],captions:[]})
  const [folder,setFolder]=useState(String(folders[0]?.id||'new'))
  const [name,setName]=useState('')
  const [names,setNames]=useState({})
  const [targets,setTargets]=useState({})
  const [labels,setLabels]=useState({})
  const [repair,setRepair]=useState(null)
  async function action(fn){
    setError('');setBusy(true)
    try {await fn()}catch(e){setError(message(e))}finally{setBusy(false)}
  }
  function browse(path){
    return action(async()=>{
      const {data}=await videoApi.listServerFiles(path)
      setDir(data.path);setItems(data.items);setQuery('');setStep('browse')
    })
  }
  const jobs=async()=>{
    const {data}=await api.get('/videos/disk-jobs')
    setTasks(data)
  }
  useEffect(()=>{browse('')},[])
  useEffect(()=>{
    if(step!=='jobs')return
    const refresh=()=>jobs().catch(e=>setError(message(e)))
    refresh()
    const timer=setInterval(refresh,3500)
    return ()=>clearInterval(timer)
  },[step])
  const visible=items.filter(i=>i.name.toLowerCase().includes(query.toLowerCase())&&(!repair||i.type!=='sub'))
  const selectable=visible.filter(i=>!i.busy).map(i=>i.path)
  const all=selectable.length>0&&selectable.every(p=>picked.includes(p))
  function toggle(paths,remove){setPicked(old=>remove?old.filter(p=>!paths.includes(p)):[...new Set([...old,...paths])])}
  function preview(){
    action(async()=>{
      const {data}=await api.post('/videos/disk-preview',{paths:picked})
      await jobs()
      setPlan(data);setTargets(Object.fromEntries(data.subs.map(s=>[s.path,subtitleTarget && !data.movies.length?'id:'+subtitleTarget.id:s.target?'file:'+s.target:s.targetId?'id:'+s.targetId:''])))
      setNames(Object.fromEntries(data.movies.filter(m=>m.folder && needsFolder(m)).map(m=>[m.folder,last(m.folder)])))
      setLabels({});setStep('preview')
    })
  }
  const loose=plan.movies.some(m=>!m.folder&&needsFolder(m))
  const invalid=(loose&&folder==='new'&&!name.trim())||Object.values(names).some(n=>!n.trim())||
    plan.subs.some(s=>!targets[s.path])||(!plan.movies.length&&plan.subs.every(s=>targets[s.path]==='skip'))
  function submit(){
    action(async()=>{
      const links=Object.fromEntries(Object.entries(targets).map(([src,t])=>[src,t==='skip'?false:t.startsWith('id:')?Number(t.slice(3)):t.slice(5)]))
      const {data}=await videoApi.scanServerFolder({paths:picked,version:plan.version,names,targets:links,labels,
        folderId:folder==='new'?null:Number(folder),name:folder==='new'?name:''})
      setSummary(`影片新增 ${data.imported} 部，恢复 ${data.restored} 部，跳过 ${data.skipped} 部。字幕提交 ${data.attached} 条，跳过重复 ${data.unchanged} 条`)
      setPicked([]);setStep('jobs')
    })
  }
  function relink(job,source){
    if(!window.confirm('确认用所选原片重新读取「'+job.title+'」？原始文件不会被修改。'))return
    action(async()=>{
      await api.post('/videos/disk-relink',{id:job.video_id,source})
      setRepair(null);setSummary('已重新加入入库队列');setStep('jobs');await jobs()
    })
  }
  return <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-5">
    <section role="dialog" aria-label="从服务器导入" className="ss-import bg-dark-900 text-white rounded-2xl w-full max-w-3xl flex flex-col border border-dark-700 shadow-2xl" style={{height:step==='preview'?'auto':'min(86dvh,740px)',maxHeight:'90dvh'}}>
      <header className="px-4 py-4 border-b border-dark-700 flex items-center gap-3">
        <h2 className="font-semibold flex-1">{repair?'重新关联原片':step==='preview'?'确认导入':step==='jobs'?'导入任务':'从服务器导入'}</h2>
        {step==='browse'&&!repair&&<button className={btn} onClick={()=>{setSummary('');setStep('jobs')}}>导入任务</button>}
        <button aria-label="关闭" className="text-gray-400 text-2xl px-1" disabled={busy} onClick={onSuccess}>×</button>
      </header>
      {error&&<p role="alert" className="text-red-300 text-sm p-3 break-all">{error}</p>}
      {step==='browse'&&<>
        <div className="px-4 py-3 space-y-3">
          {subtitleTarget && <p className="text-xs text-gray-300">仅勾选字幕时，默认关联《{subtitleTarget.label}》</p>}
          <div className="text-sm flex gap-2 flex-wrap break-all">
            <button disabled={busy} onClick={()=>browse('')}>服务器媒体目录</button>
            {dir&&dir.split('/').map((part,i,a)=><button key={i} disabled={busy} onClick={()=>browse(a.slice(0,i+1).join('/'))}> / {part}</button>)}
          </div>
          <div className="flex gap-2">
            <button disabled={!dir||busy} className={btn} onClick={()=>browse(dir.split('/').slice(0,-1).join('/'))}>上级</button>
            <input className={field+' flex-1'} placeholder="搜索当前目录" value={query} onChange={e=>setQuery(e.target.value)}/>
            <button disabled={busy} className={btn} onClick={()=>browse(dir)}>刷新</button>
          </div>
          {!repair&&<label className="text-xs text-gray-400 flex items-center gap-3"><input type="checkbox" checked={all} onChange={()=>toggle(selectable,all)}/>全选当前列表 · 可跨目录选择</label>}
        </div>
        <div className="flex-1 overflow-auto px-4">
          {visible.map(i=><div key={i.path} className="flex items-center gap-3 border-t border-dark-700 py-3 text-sm">
            {!repair&&<input aria-label={i.name} type="checkbox" disabled={busy||i.busy} checked={picked.includes(i.path)} onChange={e=>toggle([i.path],!e.target.checked)}/>}
            <span className={'text-xs rounded px-1.5 py-1 '+(i.type==='dir'?'text-amber-300 bg-amber-900/25':i.type==='video'?'text-blue-300 bg-blue-900/25':'text-green-300 bg-green-900/25')}>{({dir:'目录',video:'视频',sub:'字幕'})[i.type]}</span>
            <button className="flex-1 text-left break-all" disabled={busy||i.busy} onClick={()=>i.type==='dir'?browse(i.path):repair?relink(repair,i.path):toggle([i.path],picked.includes(i.path))}>{i.name}{i.type==='dir'?' ›':''}</button>
            <span className="text-xs text-gray-400">{i.busy?'下载中':i.trashed?'回收站中':i.videoId?({changed:'原片已更新',done:'已导入'}[i.job]||status[i.job]):i.attached?'已关联':i.type==='dir'?'':size(i.size)}</span>
          </div>)}
          {!visible.length&&<p className="text-center text-gray-400 py-10">{busy?'读取中…':'没有可选的影片或字幕'}</p>}
        </div>
        <footer className="flex gap-3 items-center p-4 border-t border-dark-700">
          {repair?<><span className="flex-1 text-sm">选择「{repair.title}」的新原片</span><button className={btn} onClick={()=>{setRepair(null);setStep('jobs')}}>取消</button></>:<>
            <div className="flex-1 text-sm">已选 {picked.length} 项<p className="text-gray-400 text-xs mt-1">原片保留在媒体目录，无需复制</p></div>
            <button className={btn} onClick={()=>setPicked([])}>清空</button>
            <button disabled={busy||!picked.length} className={primary} onClick={preview}>下一步</button>
          </>}
        </footer>
      </>}
      {step==='preview'&&<>
        <div className="overflow-auto flex-1 p-4 space-y-4 text-sm">
          <p>{plan.movies.length} 部影片 · {plan.subs.length} 条字幕 · 原片 {size(plan.movies.reduce((n,m)=>n+m.size,0))}</p>
          {Object.entries(names).map(([k,v])=><div key={k} className="space-y-2">
            <p className="break-all text-gray-400">{k} → 电影库文件夹</p>
            <input aria-label="文件夹名称" className={field+' w-full'} value={v} onChange={e=>setNames({...names,[k]:e.target.value})}/>
            {(folders.some(f=>f.name===v.trim())||Object.values(names).filter(n=>n.trim()===v.trim()).length>1)&&<p className="text-amber-300">将合并到同名文件夹，可修改名称</p>}
          </div>)}
          {loose&&<div className="flex gap-2 items-center flex-wrap">单独勾选的影片归入
            <select className={field} value={folder} onChange={e=>setFolder(e.target.value)}>
              {folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}<option value="new">＋ 新建文件夹</option>
            </select>
            {folder==='new'&&<input className={field} value={name} placeholder="新文件夹名称" onChange={e=>setName(e.target.value)}/>}
          </div>}
          {loose&&folder==='new'&&folders.some(f=>f.name===name.trim())&&<p className="text-amber-300">将合并到已有同名文件夹</p>}
          {plan.movies.map(m=><p className="break-all text-gray-300" key={m.path}>{m.path} · {m.restore?<span className="text-amber-300">{m.changed?'回收站中的原片已被替换，请先恢复并重新关联':m.restoreTo?'在回收站中，确认后恢复至「'+m.restoreTo+'」':'原文件夹在回收站中，确认后仅恢复所选影片至上方目标文件夹'}</span>:m.existing?'已导入，跳过原片':size(m.size)}</p>)}
          {plan.subs.length>0&&<p className="text-gray-400">检查字幕对应的影片。已关联的字幕会自动跳过，填写新名称可更新。</p>}
          {plan.subs.map(s=><div key={s.path} className="bg-dark-800 rounded-xl p-3 space-y-2">
            <p className="break-all">{s.path}</p>
            <select aria-label="关联影片" className={field+' w-full'} value={targets[s.path]||''} onChange={e=>setTargets({...targets,[s.path]:e.target.value})}>
              <option value="">请选择关联影片</option>
              {plan.movies.map(m=><option key={m.path} value={'file:'+m.path}>{m.path}</option>)}
              {tasks.videos.map(v=><option key={v.id} value={'id:'+v.id}>片库 · {v.id===subtitleTarget?.id?subtitleTarget.label:v.title} #{v.id}</option>)}
              <option value="skip">不导入这条字幕</option>
            </select>
            <input className={field+' w-full'} placeholder="字幕名称（留空自动识别）" value={labels[s.path]||''} onChange={e=>setLabels({...labels,[s.path]:e.target.value})}/>
          </div>)}
        </div>
        <footer className="p-4 flex justify-end gap-3 border-t border-dark-700">
          <button className={btn} disabled={busy} onClick={()=>setStep('browse')}>返回选择</button>
          <button className={primary} disabled={busy||invalid} onClick={submit}>确认导入</button>
        </footer>
      </>}
      {step==='jobs'&&<>
        <div className="p-4 flex-1 overflow-auto space-y-3 text-sm">
          {summary&&<p className="text-green-300">{summary}</p>}
          {!tasks.jobs.length&&!tasks.captions.length&&<p className="text-gray-400">暂无导入任务</p>}
          {[...tasks.jobs].reverse().map(j=><div key={j.video_id} className="p-3 bg-dark-800 rounded-lg space-y-2">
            <div className="break-all">{j.source}</div>
            <p className="text-gray-400">{status[j.job]} · {j.health} {j.note}</p>
            {!['processing','queued'].includes(j.job)&&<div className="flex gap-3">
              <button className={btn} onClick={()=>{setRepair(j);browse('')}}>重新关联</button>
              {j.health!=='原片缺失'&&<button className={btn} onClick={()=>relink(j,j.source)}>重新读取</button>}
            </div>}
          </div>)}
          {tasks.captions.map(c=><p key={c.video_id+c.source} className="break-all text-gray-300">字幕 · {last(c.source)} → {c.title} · {status[c.status]}</p>)}
        </div>
        <footer className="p-4 border-t border-dark-700 flex justify-between"><button className={btn} onClick={()=>browse(dir)}>继续选择</button><button className={primary} onClick={onSuccess}>返回电影库</button></footer>
      </>}
    </section>
  </div>
}
