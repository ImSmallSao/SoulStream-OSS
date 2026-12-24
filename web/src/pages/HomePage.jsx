import AppLayout from '../components/Layout/AppLayout'
import {Cover,Icon,Menu,Sheet,duration,quality} from '../components/Cinema'
import TranscodePanel from './TranscodePanel'
import ScanImportModal from './ScanImportModal'
import { useEffect, useState, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import api, { videoApi, roomApi } from '../utils/api'
import { useAuthStore } from '../stores/authStore'

function metadata(v){
  const tracks=v.subtitles||[]
  const subs=tracks.some(t=>/中|汉|國|简|繁|zh|chi/i.test(t))?'中文字幕':tracks.length?tracks.length+' 条字幕':''
  return [v.year,quality(v),duration(v.duration),subs].filter(Boolean).join('　·　')
}

export default function HomePage() {
  const [tab, setTab] = useState('videos')
  const [videos, setVideos] = useState([])
  const [rooms, setRooms] = useState([])
  const bin=useRef(null)
  const [trash,setTrash]=useState([])
  const [changing,setChanging]=useState(false)
  const [folders, setFolders] = useState([])
  const [loading, setLoading] = useState(false)
  const [folderLoading, setFolderLoading] = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [showCreateRoom, setShowCreateRoom] = useState(false)
  const [showCreateFolder, setShowCreateFolder] = useState(false)
  const [showScanImport, setShowScanImport] = useState(false)
  const [subtitleTarget,setSubtitleTarget]=useState(null)
  const [uploadFile, setUploadFile] = useState(null)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [limitMB,setLimitMB]=useState(null)
  const [uploadTitle, setUploadTitle] = useState('')
  const [selectedVideo, setSelectedVideo] = useState(null)
  const [roomName, setRoomName] = useState('')

  const [roomPassword, setRoomPassword] = useState('')
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'

  const [keyword, setKeyword] = useState('')
  const [uploadStatus, setUploadStatus] = useState('')
  const [uploadedVideoId, setUploadedVideoId] = useState(null)
  const [selectedFolderId, setSelectedFolderId] = useState(null)
  const [uploadFolderId, setUploadFolderId] = useState(1)
  const [newFolderName, setNewFolderName] = useState('')
  const [listError,setListError]=useState(false)
  const [mobileMoveVideo, setMobileMoveVideo] = useState(null)

  const fetchFolders = useCallback(async () => {
    try {
      setFolderLoading(true)
      const res = await videoApi.listFolders()
      setFolders(res.data.folders || [])
      setTrash(res.data.trash || [])
    } catch (err) {
      console.error(err)
    } finally {
      setFolderLoading(false)
    }
  }, [])

  const requests=useRef(0)
  const [total,setTotal]=useState(0)
  const [page,setPage]=useState(1)
  const fetchData = useCallback(async (next=1) => {
    const request=++requests.current
    setListError(false)
    setLoading(true)
    try {
      if (tab === 'videos') {
        const params = {page:next}
        if (keyword.trim()) params.keyword = keyword.trim()
        if (selectedFolderId) params.folderId = selectedFolderId
        const res = await videoApi.list(params)
        if(request!==requests.current)return
        setPage(next)
        setTotal(res.data.total)
        setVideos(prev=>next===1?res.data.videos:[...new Map([...prev,...res.data.videos].map(v=>[v.id,v])).values()])
      } else {
        const res = await roomApi.list()
        if(request===requests.current)setRooms(res.data.rooms || [])
      }
    } catch (err) {
      if(request===requests.current)setListError(true)
    } finally {
      if(request===requests.current)setLoading(false)
    }
  }, [tab, keyword, selectedFolderId])

  useEffect(() => {
    fetchFolders()
  }, [fetchFolders])

  useEffect(() => {
    if(!keyword.trim()){fetchData();return}
    const timer=setTimeout(fetchData,250)
    return ()=>clearTimeout(timer)
  }, [fetchData,keyword])

  const refreshLibrary = useCallback(() => { fetchData(); fetchFolders() }, [fetchData, fetchFolders])

  // 转码状态轮询
  useEffect(() => {
    if (!uploadedVideoId || uploadStatus !== 'processing') return
    const interval = setInterval(async () => {
      try {
        const res = await videoApi.get(uploadedVideoId)
        const video = res.data.video
        const status = video?.status
        if (status === 'ready' || status === 'error') {
          setUploadStatus(status)
          setUploadProgress(status === 'ready' ? 100 : 0)
          fetchData()
          clearInterval(interval)
        } else if (status === 'processing') {
          setUploadProgress(video.transcode_progress || 0)
        }
      } catch (e) {
        console.error(e)
      }
    }, 2000)
    return () => clearInterval(interval)
  }, [uploadedVideoId, uploadStatus, fetchData])

  const purgeTrash=async items=>{
    if(changing || !items.length)return
    const singles=items.filter(f=>f.kind==='video')
    const groups=items.filter(f=>f.kind!=='video')
    const count=groups.reduce((sum,f)=>sum+f.video_count,singles.length)
    const target=items.length===1?'「'+items[0].name+'」'+(groups.length?'及其中的 '+count+' 个视频':''):groups.length+' 个文件夹，共 '+count+' 个视频'
    if(!window.confirm('确定永久删除'+target+'？\n本站上传的原片、封面和字幕副本将一并删除，无法恢复。外部媒体和 media 目录中的源文件会保留。'))return
    setChanging(true)
    try{
      const snapshot=({id,deleted_at,video_count})=>({id,deleted_at,video_count})
      await videoApi.purgeTrash(groups.map(snapshot),singles.map(snapshot))
    }catch(err){
      window.alert(err.response?.data?.message||'删除失败，请稍后重试')
    }finally{
      await fetchFolders()
      setChanging(false)
    }
  }

  const currentFolder=folders.find(f=>f.id===selectedFolderId)
  const canDeleteFolder=f=>f && f.id!==1 && (isAdmin || user?.id===f.owner_id)
  const changeVideo=async(video,restore=false)=>{
    if(changing)return
    if(!restore && !window.confirm('将视频「'+video.title+'」移入回收站？原片和字幕会保留。'))return
    setChanging(true)
    try{
      if(restore)await videoApi.restoreVideo(video.id)
      else await videoApi.delete(video.id)
      await Promise.all([fetchFolders(),fetchData()])
    }catch(err){
      window.alert(err.response?.data?.message||'视频操作失败，请重试')
    }finally{setChanging(false)}
  }

  const changeFolder=async(folder,restore=false)=>{
    if(changing)return
    if(!restore && !window.confirm('将「'+folder.name+'」及其中全部影片移入回收站？原片和字幕会保留，可整夹恢复。'))return
    setChanging(true)
    try{
      if(restore)await videoApi.restoreFolder(folder.id)
      else await videoApi.deleteFolder(folder.id)
      if(!restore && uploadFolderId===folder.id)setUploadFolderId(1)
      if(!restore && selectedFolderId===folder.id){
        setSelectedFolderId(null)
        await fetchFolders()
        return
      }
      await Promise.all([fetchFolders(),fetchData()])
    }catch(err){
      window.alert(err.response?.data?.message||'文件夹操作失败，请稍后重试')
      await fetchFolders()
    }finally{setChanging(false)}
  }

  const handleCreateFolder = async (e) => {
    e.preventDefault()
    if (!newFolderName.trim()) return
    try {
      await videoApi.createFolder(newFolderName.trim())
      setNewFolderName('')
      setShowCreateFolder(false)
      fetchFolders()
    } catch (err) {
      alert(err.response?.data?.message || '创建文件夹失败')
    }
  }

  const handleUpload = async (e) => {
    e.preventDefault()
    if (!uploadFile || !uploadTitle || uploadStatus==='uploading') return

    const allowedExts = [
      '.mp4', '.m4v', '.mkv', '.mov', '.qt', '.avi', '.webm',
      '.flv', '.f4v', '.wmv', '.mpg', '.mpeg', '.mp2', '.mpe', '.mpv',
      '.3gp', '.3g2', '.rm', '.rmvb', '.ts', '.m2ts', '.mts', '.vob', '.ogv'
    ]
    const fileName = uploadFile.name.toLowerCase()
    const isAllowedExt = allowedExts.some(ext => fileName.endsWith(ext))
    if (!isAllowedExt) {
      return alert('不支持的文件格式。支持 MP4/MKV/MOV/AVI/WEBM/FLV/WMV/MPG/3GP/RMVB/TS 等常见视频格式')
    }



    setUploadProgress(0)
    setUploadStatus('uploading')
    try {
      const {data}=await api.get('/settings')
      const limit=Number(data.settings.max_upload_size_mb)
      if(uploadFile.size>limit*1024*1024)throw Error('文件超过 '+limit+' MiB 上传限制')
      const createRes = await videoApi.create({ title: uploadTitle, folderId: uploadFolderId })
      const videoId = createRes.data.id
      setUploadedVideoId(videoId)

      const chunkSize = 20 * 1024 * 1024
      const totalChunks = Math.ceil(uploadFile.size / chunkSize)

      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkSize
        const end = Math.min(start + chunkSize, uploadFile.size)
        const chunk = uploadFile.slice(start, end)

        const formData = new FormData()
        formData.append('chunkIndex', String(i))
        formData.append('originalName', uploadFile.name)
        formData.append('chunk', chunk)

        let retries = 0
        while (true) {
          try {
            await videoApi.uploadChunk(videoId, formData)
            break
          } catch (err) {
            retries++
            if (retries >= 3) {
              throw new Error(err.response?.data?.message || `第 ${i + 1}/${totalChunks} 个分片上传失败`)
            }
            await new Promise(r => setTimeout(r, 1000))
          }
        }
        setUploadProgress(Math.round(((i + 1) / totalChunks) * 100))
      }

      await videoApi.finalize(videoId,{totalChunks,size:uploadFile.size})
      setUploadStatus('processing')
      setShowUpload(false)
      setUploadFile(null)
      setUploadTitle('')
      fetchData()
    } catch (err) {
      setUploadStatus('error')
      setUploadProgress(0)
      alert(err.response?.data?.message || err.message || '上传失败')
    }
  }

  const handleMoveVideo = async (videoId, folderId) => {
    try {
      await videoApi.moveToFolder(videoId, folderId)
      refreshLibrary()
    } catch (err) {
      alert(err.response?.data?.message || '移动失败')
    }
  }

  const handleCreateRoom = async (e) => {
    e.preventDefault()
    if (!selectedVideo || creating) return
    setCreating(true)
    const isPrivate=privacy==='password'

    try {
      const res = await roomApi.create({
        name: roomName.trim()||selectedVideo.label,
        videoId: selectedVideo.id,
        resume,autoWait,
        partner:privacy==='partner'?partner.trim():undefined,
        isPrivate,
        password: isPrivate ? roomPassword : undefined
      })
      try{
        if(privacy==='partner')localStorage.setItem(partnerKey,partner.trim())
        else localStorage.removeItem(partnerKey)
      }catch{}
      setShowCreateRoom(false)
      navigate(`/room/${res.data.id}`)
    } catch (err) {
      setProblem(err.response?.data?.message || '创建房间失败')
    }finally{setCreating(false)}
  }

  const handleJoinRoom = room => navigate(`/room/${room.id}`)

  const [search,setSearch]=useState(false)
  const [spotlight,setSpotlight]=useState({})
  const [detail,setDetail]=useState(null)
  const [resume,setResume]=useState(false)
  const [autoWait,setAutoWait]=useState(true)
  const [privacy,setPrivacy]=useState('open')
  const partnerKey='soul-partner:'+user?.id
  const [partner,setPartner]=useState('')
  const [creating,setCreating]=useState(false)
  const [problem,setProblem]=useState('')
  const jobs=useRef()
  const {featured,invite}=spotlight
  useEffect(()=>{
    let active=true, timer
    async function refresh(){
      try{
        if(!document.hidden){
          const res=await api.get('/rooms/home')
          if(active)setSpotlight(res.data)
        }
      }catch{}
      finally{if(active)timer=setTimeout(refresh,12000)}
    }
    refresh()
    return ()=>{active=false;clearTimeout(timer)}
  },[videos,folders])
  function openMovie(movie){
    let saved=''
    try{saved=localStorage.getItem(partnerKey)||''}catch{}
    setPartner(saved)
    setPrivacy(saved?'partner':'open')
    setProblem('')
    setSelectedVideo(movie)
    setRoomName(movie.label.slice(0,80))
    setRoomPassword('')
    setResume(!!movie.position)
    setAutoWait(true)
    setDetail(null)
    setShowCreateRoom(true)
  }
  function upload(){
    api.get('/settings').then(r=>setLimitMB(Number(r.data.settings.max_upload_size_mb))).catch(()=>{})
    setUploadFolderId(selectedFolderId||1)
    if(uploadStatus!=='uploading'){setUploadProgress(0);setUploadStatus('')}
    setShowUpload(true)
  }
  async function saveTitle(e){
    e.preventDefault()
    const title=new FormData(e.currentTarget).get('title')
    try{
      await api.patch('/videos/'+detail.id+'/title',{title})
      setDetail(null)
      fetchData()
    }catch{alert('保存片名失败，请稍后再试')}
  }
  const tools=<>
    <button className="ss-round" aria-label="搜索影片" onClick={()=>{setSearch(!search);setKeyword('');setTab('videos')}}><Icon name={search?'close':'search'}/></button>
    <Menu label="添加影片" trigger={<span className="ss-add"><Icon name="add"/><b>添加影片</b></span>}>
      {isAdmin && <button onClick={()=>setShowScanImport(true)}>从服务器导入</button>}
      <button onClick={upload}>上传视频</button>
      <button onClick={()=>setShowCreateFolder(true)}>新建文件夹</button>
    </Menu>
    <i/>
  </>
  const actions=<>
    <button onClick={()=>{setTab(tab==='rooms'?'videos':'rooms');setSearch(false);setKeyword('')}}>{tab==='rooms'?'返回片库':'公开房间'}</button>
    {isAdmin && <button onClick={()=>{jobs.current.querySelector("details").open=true;jobs.current.showModal()}}>实时转码</button>}
    <button onClick={()=>{fetchFolders();bin.current.showModal()}}>回收站{trash.length?' · '+trash.length:''}</button>
  </>
  const adding=uploadStatus==='uploading'
  return <AppLayout tools={tools} actions={actions}>
    {adding && <button className="ss-notice" onClick={()=>setShowUpload(true)}>正在上传 {uploadTitle} · {uploadProgress}%</button>}
    {isAdmin && <dialog ref={jobs} className="ss-sheet">
      <section>
        <header><h2>播放与转码</h2><button aria-label="关闭" onClick={()=>jobs.current.close()}><Icon name="close"/></button></header>
        <TranscodePanel onFinished={refreshLibrary}/>
      </section>
    </dialog>}
    {tab==='rooms'?<section>
      <div className="ss-row"><h2>公开房间</h2><button onClick={()=>setTab('videos')}>返回片库</button></div>
      {rooms.map(room=><button className="ss-room" key={room.id} onClick={()=>handleJoinRoom(room)}>
        <div><b>{room.name}</b><p>{room.video_title}</p></div>
        <span>{room.owner_name} · {room.member_count} 人在线</span><Icon name="play"/>
      </button>)}
      {!loading && !rooms.length && <p className="ss-empty">暂无公开房间，选一部影片开房吧。</p>}
    </section>:<>
      {search?<div className="ss-search">
        <Icon name="search"/><input autoFocus type="search" aria-label="搜索影片" placeholder="搜索片名" value={keyword}
          onKeyDown={e=>{if(e.key==='Escape'){setSearch(false);setKeyword('')}}} onChange={e=>setKeyword(e.target.value)}/>
        <button onClick={()=>{setSearch(false);setKeyword('')}}>取消</button>
      </div>:featured?<section className="ss-hero">
        <Cover key={featured.id} movie={featured} wide/>
        <div className="ss-intro">
          <div className="ss-kicker">{invite?<><span className="ss-avatar">{invite.host.slice(0,1)}</span>{invite.host} 正在房间等你</>:featured.position?'上次看到 '+duration(featured.position):'最近入库'}</div>
          <h1 title={featured.title}>{featured.label}</h1>
          <p>{metadata(featured)}</p>
          <button className="ss-primary" onClick={()=>invite?handleJoinRoom({id:invite.roomId}):openMovie(featured)}>
            <Icon name="play"/>{invite?'进入房间':featured.position?'继续观看':'一起看'}
          </button>
        </div>
      </section>:!loading && !total && !selectedFolderId?<section className="ss-hero">
        <Cover wide/><div className="ss-intro"><h1>选一部电影，一起看</h1>
          <button className="ss-primary" onClick={isAdmin?()=>setShowScanImport(true):upload}><Icon name="add"/>添加第一部影片</button>
        </div>
      </section>:null}
      <div className="ss-row">
        <h2>我的片库 <small>{total} 部</small></h2>
        <div className="ss-filters">
          <button aria-pressed={!selectedFolderId} onClick={()=>setSelectedFolderId(null)}>全部</button>
          {folders.map(f=><button key={f.id} aria-pressed={selectedFolderId===f.id} onClick={()=>setSelectedFolderId(f.id)}>{f.name}</button>)}
        </div>
        {canDeleteFolder(currentFolder) && <button disabled={changing} className="ss-danger" onClick={()=>changeFolder(currentFolder)}>删除文件夹</button>}
      </div>
      {listError?<button className="ss-empty" onClick={()=>fetchData()}>片库加载失败，点击重试</button>:!videos.length?<p className="ss-empty">{loading?'正在加载…':keyword?'未找到符合条件的影片':selectedFolderId?'文件夹中还没有影片':'暂无影片'}</p>:null}
      <div className="ss-grid">
        {videos.map(v=><article key={v.id} className="ss-card">
          <button className="ss-tile" title={v.title} onClick={()=>openMovie(v)}>
            <div className="ss-frame">
              <Cover movie={v}/>
              {quality(v) && <b>{quality(v)}</b>}
              {!!v.duration && <time>{duration(v.duration)}</time>}
              {!!v.position && <i style={{width:Math.min(100,v.position/v.duration*100)+'%'}}/>}
              <span><Icon name="play"/></span>
            </div>
            <strong>{v.label}</strong>
          </button>
          <button className="ss-more" aria-label={'管理 '+v.label} onClick={()=>setDetail(v)}><Icon name="more"/></button>
          <p>{[v.year,v.folder_name].filter(Boolean).join(' · ')}</p>
        </article>)}
      </div>
      {videos.length<total && <button className="ss-next" disabled={loading} onClick={()=>fetchData(page+1)}>{loading?'加载中…':'加载更多'}</button>}
    </>}
    {detail && <Sheet title="影片详情" close={()=>setDetail(null)}>
      <h3>{detail.label}</h3><p>{metadata(detail)}</p>
      <p className="ss-filename">{detail.filename||detail.title}</p>
      <p>字幕　{detail.subtitles?.join('、')||'暂无文本字幕'}</p>
      {(isAdmin || user?.id===detail.owner_id) && <form className="ss-edit" onSubmit={saveTitle}>
        <input aria-label="显示片名" defaultValue={detail.display_title||''} placeholder="自定义片名，留空自动识别" name="title" maxLength={150}/>
        <button>保存</button>
      </form>}
      <div className="ss-actions">
        {user?.id===detail.owner_id && <button onClick={()=>{setMobileMoveVideo(detail);setDetail(null)}}>移动到…</button>}
        {isAdmin && <button onClick={()=>{setSubtitleTarget(detail);setDetail(null);setShowScanImport(true)}}>导入字幕</button>}
        {(isAdmin || user?.id===detail.owner_id) && <button className="ss-danger" disabled={changing} onClick={()=>{changeVideo(detail);setDetail(null)}}>移入回收站</button>}
      </div>
      <button className="ss-primary" onClick={()=>openMovie(detail)}><Icon name="play"/>一起看</button>
    </Sheet>}
            <dialog ref={bin} aria-label="回收站" className="w-11/12 max-w-md rounded-xl bg-dark-800 text-white p-5 backdrop:bg-black/70">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-bold">回收站</h2>
                <button onClick={()=>bin.current.close()} className="text-sm text-gray-300 p-2">关闭</button>
              </div>
              <p className="text-sm text-gray-400 mb-4">视频和文件夹可分别恢复。原文件夹已删除时，视频将恢复到默认文件夹。</p>
              {trash.length===0 && <p className="text-center py-8 text-gray-400">{folderLoading?'正在加载…':'回收站为空'}</p>}
              {trash.map(f=><div key={(f.kind||'folder')+f.id} className="flex items-center gap-3 border-t border-dark-700 py-3">
                <div className="min-w-0 flex-1"><p className="break-all">{f.name}</p>
                  <p className="text-xs text-gray-400 mt-1">{f.kind==='video'?'视频 · 恢复至「'+f.destination+'」':'文件夹 · '+f.video_count+' 个视频'} · {new Date(f.deleted_at.replace(' ','T')+'Z').toLocaleString()} 删除</p>
                </div>
                <button disabled={changing||folderLoading} className="text-sm text-red-400 py-2 disabled:opacity-50" onClick={()=>purgeTrash([f])}>永久删除</button>
                <button disabled={changing} className="rounded-lg bg-accent px-4 py-2 text-sm disabled:opacity-50" onClick={()=>f.kind==='video'?changeVideo(f,true):changeFolder(f,true)}>恢复</button>
              </div>)}
              {trash.length>0 && <button disabled={changing||folderLoading} onClick={()=>purgeTrash(trash)}
                className="mt-3 w-full rounded-lg bg-red-500/10 text-red-400 text-sm py-3 disabled:opacity-50">清空回收站</button>}
            </dialog>
      {/* 移动端移动视频弹窗 */}
      {mobileMoveVideo && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
          onClick={() => setMobileMoveVideo(null)}
        >
          <div className="bg-dark-800 rounded-t-2xl sm:rounded-2xl p-4 w-full max-w-sm border border-dark-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-center mb-3">
              <div className="w-8 h-1 bg-dark-600 rounded-full mx-auto mb-3 sm:hidden"></div>
              <h3 className="text-base font-medium">移动到文件夹</h3>
              <p className="text-xs text-gray-500 mt-1 truncate px-4">{mobileMoveVideo.title}</p>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-1">
              {folders.map(folder => (
                <button
                  key={folder.id}
                  onClick={() => {
                    handleMoveVideo(mobileMoveVideo.id, folder.id)
                    setMobileMoveVideo(null)
                  }}
                  disabled={folder.id === mobileMoveVideo.folder_id}
                  className="w-full text-left px-4 py-3 rounded-lg text-sm text-gray-300 hover:bg-dark-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {folder.name}
                </button>
              ))}
            </div>
            <button
              onClick={() => setMobileMoveVideo(null)}
              className="w-full mt-3 py-3 bg-dark-700 hover:bg-dark-600 rounded-lg text-sm"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 新建文件夹弹窗 */}
      {showCreateFolder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-dark-800 rounded-2xl p-6 w-full max-w-sm border border-dark-700">
            <h2 className="text-lg font-bold mb-4">新建文件夹</h2>
            <form onSubmit={handleCreateFolder} className="space-y-4">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="文件夹名称"
                className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                required
                maxLength={50}
              />
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateFolder(false)}
                  className="flex-1 py-2.5 bg-dark-700 hover:bg-dark-600 text-white rounded-lg"
                >
                  取消
                </button>
                <button
                  type="submit" disabled={adding}
                  className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-lg"
                >
                  创建
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 上传弹窗 */}
      {showUpload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-dark-800 rounded-2xl p-6 w-full max-w-md border border-dark-700">
            <h2 className="text-lg font-bold mb-4">上传视频</h2>
            <form onSubmit={handleUpload} className="space-y-4">
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">视频标题</label>
                <input
                  type="text"
                  disabled={adding} value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                  required
                />
              </div>
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">选择文件夹</label>
                <select
                  disabled={adding} value={uploadFolderId}
                  onChange={(e) => setUploadFolderId(parseInt(e.target.value))}
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white"
                >
                  {folders.map(folder => (
                    <option key={folder.id} value={folder.id}>{folder.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">选择文件</label>
                <input disabled={adding}
                  type="file"
                  accept="video/*"
                  onChange={(e) => {
                    setUploadFile(e.target.files[0])
                    if (e.target.files[0] && !uploadTitle) {
                      setUploadTitle(e.target.files[0].name.replace(/\.[^/.]+$/, ''))
                    }
                  }}
                  className="w-full text-sm text-gray-400 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-dark-700 file:text-white"
                  required
                />
              </div>
              {uploadProgress > 0 && uploadProgress < 100 && (
                <div className="w-full bg-dark-700 rounded-full h-2">
                  <div className="bg-accent h-2 rounded-full transition-all" style={{ width: `${uploadProgress}%` }}></div>
                </div>
              )}
              {uploadStatus === 'processing' && (
                <div className="text-sm text-yellow-400 bg-yellow-400/10 px-3 py-2 rounded-lg flex items-center gap-2">
                  <span className="animate-spin">⟳</span>
                  正在读取影片信息…
                </div>
              )}
              {uploadStatus === 'ready' && (
                <div className="text-sm text-green-400 bg-green-400/10 px-3 py-2 rounded-lg">
                  ✓ 已入库，播放时按需转码
                </div>
              )}
              {uploadStatus === 'error' && (
                <div className="text-sm text-red-400 bg-red-400/10 px-3 py-2 rounded-lg">
                  ✗ 影片解析失败
                </div>
              )}
              <p className="text-xs text-gray-500">支持 MP4/MKV/MOV/AVI/WEBM/FLV/WMV/MPG/3GP/RMVB/TS 等常见格式{limitMB>0 && `，最大 ${limitMB%1024?limitMB+" MiB":limitMB/1024+" GiB"}`}</p>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowUpload(false)}
                  className="flex-1 py-2.5 bg-dark-700 hover:bg-dark-600 text-white rounded-lg transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit" disabled={adding}
                  className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-lg transition-colors"
                >
                  {adding?'正在上传…':'开始上传'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showCreateRoom && <Sheet title="一起看" close={()=>setShowCreateRoom(false)}>
        <div className="ss-movie"><div className="ss-frame"><Cover movie={selectedVideo}/></div>
          <div><h3>{selectedVideo.label}</h3><p>{metadata(selectedVideo)}</p></div></div>
        <form onSubmit={handleCreateRoom} className="ss-form">
          {!!selectedVideo.position && <label><input type="checkbox" checked={resume} onChange={e=>setResume(e.target.checked)}/>从 {duration(selectedVideo.position)} 继续</label>}
          <label>谁能加入
            <select value={privacy} onChange={e=>setPrivacy(e.target.value)}>
              <option value="open">公开房间</option><option value="partner">只限我们两人</option><option value="password">凭密码加入</option>
            </select>
          </label>
          {privacy==='partner' && <input aria-label="对方用户名" required value={partner} onChange={e=>setPartner(e.target.value)} placeholder="对方用户名，本机记住选择"/>}
          {privacy==='password' && <input aria-label="房间密码" required type="password" value={roomPassword} onChange={e=>setRoomPassword(e.target.value)} placeholder="设置房间密码"/>}
          <details><summary>房间设置</summary>
            <input aria-label="房间名称" required maxLength={80} value={roomName} onChange={e=>setRoomName(e.target.value)} placeholder="房间名称"/>
            <label><input type="checkbox" checked={autoWait} onChange={e=>setAutoWait(e.target.checked)}/>对方缓冲时自动等待</label>
          </details>
          {problem && <p role="alert" className="ss-danger">{problem}</p>}
          <button className="ss-primary" disabled={creating}><Icon name="play"/>{creating?'正在创建…':'创建房间'}</button>
        </form>
      </Sheet>}
      {/* 服务器扫描导入弹窗 */}
      {showScanImport && (
        <ScanImportModal
          folders={folders} subtitleTarget={subtitleTarget}
          onClose={() => {setSubtitleTarget(null);setShowScanImport(false)}}
          onSuccess={() => {
            setSubtitleTarget(null)
            setShowScanImport(false)
            fetchData()
            fetchFolders()
          }}
        />
      )}
  </AppLayout>
}
