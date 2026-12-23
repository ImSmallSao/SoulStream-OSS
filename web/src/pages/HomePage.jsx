import { withBase } from '../utils/path'
import TranscodePanel from './TranscodePanel'
import ScanImportModal from './ScanImportModal'
import { useEffect, useState, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { videoApi, roomApi } from '../utils/api'
import { useAuthStore } from '../stores/authStore'

const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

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
  const [uploadFile, setUploadFile] = useState(null)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadTitle, setUploadTitle] = useState('')
  const [selectedVideo, setSelectedVideo] = useState(null)
  const [roomName, setRoomName] = useState('')
  const [isPrivate, setIsPrivate] = useState(false)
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
  const [contextMenu, setContextMenu] = useState(null)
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

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      if (tab === 'videos') {
        const params = {}
        if (keyword.trim()) params.keyword = keyword.trim()
        if (selectedFolderId) params.folderId = selectedFolderId
        const res = await videoApi.list(params)
        setVideos(res.data.videos || [])
      } else {
        const res = await roomApi.list()
        setRooms(res.data.rooms || [])
      }
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }, [tab, keyword, selectedFolderId])

  useEffect(() => {
    fetchFolders()
  }, [fetchFolders])

  useEffect(() => {
    fetchData()
  }, [fetchData])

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

  // 搜索防抖
  useEffect(() => {
    const timer = setTimeout(() => {
      if (tab === 'videos') fetchData()
    }, 300)
    return () => clearTimeout(timer)
  }, [keyword])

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
    if (!uploadFile || !uploadTitle) return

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

    const maxSize = 50 * 1024 * 1024 * 1024
    if (uploadFile.size > maxSize) {
      return alert('文件大小超过 50GB 限制')
    }

    setUploadProgress(0)
    setUploadStatus('uploading')
    try {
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

      await videoApi.finalize(videoId)
      setUploadStatus('processing')
      setShowUpload(false)
      setUploadFile(null)
      setUploadTitle('')
      fetchData()
    } catch (err) {
      setUploadStatus('error')
      setUploadProgress(0)
      alert(err.response?.data?.message || '上传失败')
    }
  }

  const handleMoveVideo = async (videoId, folderId) => {
    try {
      await videoApi.moveToFolder(videoId, folderId)
      fetchData()
    } catch (err) {
      alert(err.response?.data?.message || '移动失败')
    }
  }

  const handleCreateRoom = async (e) => {
    e.preventDefault()
    if (!selectedVideo || !roomName) return

    try {
      const res = await roomApi.create({
        name: roomName,
        videoId: selectedVideo,
        isPrivate,
        password: isPrivate ? roomPassword : undefined
      })
      setShowCreateRoom(false)
      navigate(`/room/${res.data.id}`)
    } catch (err) {
      alert(err.response?.data?.message || '创建房间失败')
    }
  }

  const handleJoinRoom = room => navigate(`/room/${room.id}`)

  const handleVideoContextMenu = (e, video) => {
    e.preventDefault()
    e.stopPropagation()
    setContextMenu({ x: e.clientX, y: e.clientY, video })
  }

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [contextMenu])

  return (
    <div className="space-y-6">
      {/* Tab 切换 + 操作按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex bg-dark-800 rounded-lg p-1">
            <button
              className={`px-4 py-2 text-sm font-medium rounded-md transition-all ${
                tab === 'videos' ? 'bg-dark-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
              onClick={() => setTab('videos')}
            >
              视频库
            </button>
            <button
              className={`px-4 py-2 text-sm font-medium rounded-md transition-all ${
                tab === 'rooms' ? 'bg-dark-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
              onClick={() => setTab('rooms')}
            >
              房间大厅
            </button>
          </div>
          {tab === 'videos' && (
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索视频..."
              className="px-3 py-2 bg-dark-800 border border-dark-700 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-accent w-full max-w-[120px] sm:max-w-[224px]"
            />
          )}
        </div>

        {tab === 'videos' ? (
          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                onClick={() => setShowScanImport(true)}
                className="px-4 py-2 bg-dark-700 hover:bg-dark-600 text-white text-sm font-medium rounded-lg transition-colors"
              >
                ↓ 服务器导入
              </button>
            )}
            <button
              onClick={() => {
                setUploadFolderId(selectedFolderId || 1)
                setShowUpload(true)
              }}
              className="px-4 py-2 bg-accent hover:bg-accent-hover text-white text-sm font-medium rounded-lg transition-colors"
            >
              + 上传视频
            </button>
          </div>
        ) : (
          <button
            onClick={() => setShowCreateRoom(true)}
            className="px-4 py-2 bg-accent hover:bg-accent-hover text-white text-sm font-medium rounded-lg transition-colors"
          >
            + 创建房间
          </button>
        )}
      </div>

      {tab === 'videos' && isAdmin && <TranscodePanel onFinished={refreshLibrary} />}

      {tab === 'videos' && isMobile && (
        <div className="flex items-center gap-2">
          <select
            value={selectedFolderId || ''}
            onChange={(e) => {
              const v = e.target.value
              setSelectedFolderId(v === '' ? null : parseInt(v))
            }}
            className="flex-1 px-3 py-2 bg-dark-800 border border-dark-700 rounded-lg text-sm text-white"
          >
            <option value="">全部文件夹</option>
            {folders.map(folder => (
              <option key={folder.id} value={folder.id}>{folder.name} ({folder.video_count || 0})</option>
            ))}
          </select>
          <button
            onClick={() => setShowCreateFolder(true)}
            className="px-3 py-2 bg-dark-800 border border-dark-700 rounded-lg text-sm text-accent"
          >
            + 新建
          </button>
        </div>
      )}

      {tab === 'videos' && (
        <div className="flex gap-4">
          {/* 文件夹侧边栏 */}
          <div className="w-48 shrink-0 bg-dark-800 rounded-xl border border-dark-700 p-3 hidden md:block">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-medium">文件夹</span>
              <button
                onClick={() => setShowCreateFolder(true)}
                className="text-xs text-accent hover:text-accent-hover"
              >
                + 新建
              </button>
            </div>
            <div className="space-y-0.5">
              <button
                onClick={() => setSelectedFolderId(null)}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                  selectedFolderId === null ? 'bg-dark-600 text-white' : 'text-gray-400 hover:bg-dark-700 hover:text-white'
                }`}
              >
                全部 ({folders.reduce((sum, f) => sum + (f.video_count || 0), 0)})
              </button>
              {folders.map(folder => (
                <button
                  key={folder.id}
                  onClick={() => setSelectedFolderId(folder.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                    selectedFolderId === folder.id ? 'bg-dark-600 text-white' : 'text-gray-400 hover:bg-dark-700 hover:text-white'
                  }`}
                >
                  {folder.name} ({folder.video_count || 0})
                </button>
              ))}
            </div>
          </div>

          {/* 视频列表 */}
          <div className="flex-1 min-w-0">
            {/* 面包屑导航 */}
            <div className="flex items-center gap-2 mb-4 text-sm">
              <button
                onClick={() => setSelectedFolderId(null)}
                className={`${selectedFolderId === null ? 'text-white font-medium' : 'text-gray-400 hover:text-white'}`}
              >
                全部
              </button>
              {selectedFolderId && (
                <>
                  <span className="text-gray-600">/</span>
                  <span className="text-white font-medium truncate">{currentFolder?.name}</span>
                  {canDeleteFolder(currentFolder) && <button disabled={changing}
                    className="shrink-0 text-red-400 hover:text-red-300 text-xs py-2"
                    onClick={()=>changeFolder(currentFolder)}>删除当前文件夹</button>}
                </>
              )}
              <button className="ml-auto shrink-0 text-gray-300 hover:text-white rounded-lg bg-dark-800 px-3 py-2"
                onClick={()=>{fetchFolders();bin.current.showModal()}}>回收站{trash.length?' ('+trash.length+')':''}</button>
            </div>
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

            {/* 文件夹视图 */}
            {selectedFolderId === null && (
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-4 mb-6">
                {folders.map((folder) => (
                  <div
                    key={folder.id}
                    onClick={() => setSelectedFolderId(folder.id)}
                    className="bg-dark-800 rounded-xl p-4 border border-dark-700 hover:border-dark-500 transition-colors cursor-pointer group"
                  >
                    <div className="aspect-square bg-dark-700/50 rounded-lg flex items-center justify-center mb-3 group-hover:bg-dark-700 transition-colors">
                      <svg className="w-14 h-14 text-yellow-500" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z" />
                      </svg>
                    </div>
                    <h3 className="text-sm font-medium truncate">{folder.name}</h3>
                    <div className="flex items-center justify-between text-xs text-gray-400 min-h-9">
                      <span>{folder.video_count || 0} 个视频</span>
                      {canDeleteFolder(folder) &&
                        <button aria-label={'删除文件夹 '+folder.name} disabled={changing}
                          onClick={e=>{e.stopPropagation();changeFolder(folder)}}
                          className="text-red-400 hover:text-red-300 px-2 py-2">删除</button>}
                    </div>
                  </div>
                ))}
                <div
                  onClick={() => setShowCreateFolder(true)}
                  className="bg-dark-800 rounded-xl p-4 border border-dark-700 hover:border-dark-500 transition-colors cursor-pointer group border-dashed"
                >
                  <div className="aspect-square bg-dark-700/50 rounded-lg flex items-center justify-center mb-3 group-hover:bg-dark-700 transition-colors">
                    <svg className="w-12 h-12 text-gray-500" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                  </div>
                  <h3 className="text-sm font-medium text-gray-400">新建文件夹</h3>
                </div>
              </div>
            )}

            {/* 视频网格 */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {videos.map((video) => (
                <div
                  key={video.id}
                  className="bg-dark-800 rounded-xl overflow-hidden border border-dark-700 hover:border-dark-500 transition-colors cursor-pointer group relative"
                  onClick={() => {
                    setSelectedVideo(video.id)
                    setRoomName(`${video.title} 的观影房间`)
                    setShowCreateRoom(true)
                  }}
                  onContextMenu={(e) => handleVideoContextMenu(e, video)}
                >
                  {isMobile && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setMobileMoveVideo(video)
                      }}
                      className="absolute top-2 right-2 z-20 w-7 h-7 bg-black/50 rounded-full flex items-center justify-center text-white opacity-0 group-hover:opacity-100 active:opacity-100 transition-opacity"
                    >
                      <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
                      </svg>
                    </button>
                  )}
                  <div className="aspect-video bg-dark-700 relative overflow-hidden">
                    {video.poster_url ? (
                      <img src={withBase(video.poster_url.replace(/^.*?\/streams\//,'streams/'))} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-gray-500">
                        <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                      <div className="w-10 h-10 bg-accent rounded-full flex items-center justify-center">
                        <svg className="w-5 h-5 text-white ml-0.5" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      </div>
                    </div>
                    {video.status !== 'processing' && !!video.duration && (
                      <span className="absolute bottom-2 right-2 bg-black/70 text-white text-xs px-1.5 py-0.5 rounded">
                        {formatDuration(video.duration)}
                      </span>
                    )}
                  </div>
                  <div className="p-3">
                    <h3 className="text-sm font-medium truncate">{video.title}</h3>
                    <div className="flex items-center justify-between gap-1 text-xs mt-1">
                      <span className="text-gray-400 truncate">{video.folder_name || '默认'} · {video.owner_name}</span>
                      {(isAdmin || user?.id===video.owner_id) && <button aria-label={'删除视频 '+video.title} disabled={changing}
                        className="shrink-0 text-red-400 hover:text-red-300 py-2 px-1"
                        onClick={e=>{e.stopPropagation();changeVideo(video)}}>删除视频</button>}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {loading && (
              <div className="text-center py-12 text-gray-500">加载中...</div>
            )}

            {!loading && videos.length === 0 && selectedFolderId !== null && (
              <div className="text-center py-12">
                <p className="text-gray-500 mb-4">该文件夹暂无视频</p>
                <button
                  onClick={() => {
                    setUploadFolderId(selectedFolderId || 1)
                    setShowUpload(true)
                  }}
                  className="px-4 py-2 bg-accent hover:bg-accent-hover text-white rounded-lg"
                >
                  上传视频
                </button>
              </div>
            )}

            {!loading && selectedFolderId === null && folders.length === 0 && (
              <div className="text-center py-12 text-gray-500">暂无文件夹</div>
            )}
          </div>
        </div>
      )}

      {/* 房间列表 */}
      {tab === 'rooms' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rooms.map((room) => (
            <div
              key={room.id}
              className="bg-dark-800 rounded-xl p-4 border border-dark-700 hover:border-dark-500 transition-colors cursor-pointer"
              onClick={() => handleJoinRoom(room)}
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <h3 className="font-medium">{room.name}</h3>
                  <p className="text-sm text-gray-400 mt-0.5">{room.video_title}</p>
                </div>
                {room.is_private && (
                  <span className="text-xs bg-dark-700 text-gray-400 px-2 py-1 rounded">私密</span>
                )}
              </div>
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>房主: {room.owner_name}</span>
                <span className="flex items-center gap-1">
                  <span className="w-1.5 h-1.5 bg-green-500 rounded-full"></span>
                  {room.member_count} 人在线
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && tab === 'rooms' && rooms.length === 0 && (
        <div className="text-center py-12 text-gray-500">暂无公开房间</div>
      )}

      {/* 右键菜单 */}
      {contextMenu && (
        <div
          className="fixed z-50 bg-dark-800 border border-dark-700 rounded-lg shadow-lg py-1 min-w-[140px]"
          style={{ top: contextMenu.y, left: contextMenu.x }}
        >
          <div className="px-3 py-2 text-xs text-gray-500 border-b border-dark-700 truncate max-w-[200px]">
            {contextMenu.video.title}
          </div>
          {folders.map(folder => (
            <button
              key={folder.id}
              onClick={() => {
                handleMoveVideo(contextMenu.video.id, folder.id)
                setContextMenu(null)
              }}
              className="w-full text-left px-3 py-2 text-sm text-gray-300 hover:bg-dark-700"
            >
              移动到: {folder.name}
            </button>
          ))}
        </div>
      )}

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
                  type="submit"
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
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                  required
                />
              </div>
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">选择文件夹</label>
                <select
                  value={uploadFolderId}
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
                <input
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
              <p className="text-xs text-gray-500">支持 MP4/MKV/MOV/AVI/WEBM/FLV/WMV/MPG/3GP/RMVB/TS 等常见格式，最大 50GB</p>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowUpload(false)}
                  className="flex-1 py-2.5 bg-dark-700 hover:bg-dark-600 text-white rounded-lg transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-lg transition-colors"
                >
                  开始上传
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 创建房间弹窗 */}
      {showCreateRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-dark-800 rounded-2xl p-6 w-full max-w-md border border-dark-700">
            <h2 className="text-lg font-bold mb-4">创建观影房间</h2>
            <form onSubmit={handleCreateRoom} className="space-y-4">
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">房间名称</label>
                <input
                  type="text"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                  required
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="private"
                  checked={isPrivate}
                  onChange={(e) => setIsPrivate(e.target.checked)}
                  className="w-4 h-4 accent-accent"
                />
                <label htmlFor="private" className="text-sm text-gray-400">私密房间</label>
              </div>
              {isPrivate && (
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">房间密码</label>
                  <input
                    type="password"
                    value={roomPassword}
                    onChange={(e) => setRoomPassword(e.target.value)}
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                    required={isPrivate}
                  />
                </div>
              )}
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateRoom(false)}
                  className="flex-1 py-2.5 bg-dark-700 hover:bg-dark-600 text-white rounded-lg transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-lg transition-colors"
                >
                  创建房间
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 服务器扫描导入弹窗 */}
      {showScanImport && (
        <ScanImportModal
          folders={folders}
          onClose={() => setShowScanImport(false)}
          onSuccess={() => {
            setShowScanImport(false)
            fetchData()
            fetchFolders()
          }}
        />
      )}
    </div>
  )
}

function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}
