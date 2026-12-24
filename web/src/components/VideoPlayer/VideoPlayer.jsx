import usePlaybackSource from './usePlaybackSource'
import {Icon} from '../Cinema'
import {useBuffering} from './useBuffering'
import {ahead} from './recovery.mjs'
import useFraming from './useFraming'
import {useLocation,useNavigate} from 'react-router-dom'
import PgsLayer from './PgsLayer'
import {Subtitles,PgsOptions,SubtitleOptions,useSubtitleStyle} from './Subtitles'
import { useEffect, useRef, useState, useCallback } from 'react'
import {withBase} from '../../utils/path'
import { useAuthStore } from '../../stores/authStore'

const android = /Android/i.test(navigator.userAgent)
const fullscreenElement=()=>document.fullscreenElement || document.webkitFullscreenElement
const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

export default function VideoPlayer({ connected, src, roomState, isHost, onPlayerAction, report, peer, peerOnline, toggleWait, toggleSeek }) {
  const videoRef = useRef(null)
  const containerRef = useRef(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [showControls, setShowControls] = useState(true)
  const navigate=useNavigate()
  const location=useLocation()
  const [nativeFullscreen,setNativeFullscreen]=useState(false)
  const webFullscreen=!!location.state?.webFullscreen
  const isFullscreen=nativeFullscreen || webFullscreen
  // A same-room history entry lets Android Back exit the player without leaving the room.
  const expandWeb=()=>navigate(location.pathname+location.search,{
    state:{...location.state,webFullscreen:true},preventScrollReset:true
  })
  const [blocked, setBlocked] = useState(false)
  const controlsTimer = useRef(null)
  const touchStartRef = useRef({ x: 0, y: 0, time: 0 })
  const [toast, setToast] = useState(null)
  const [promotion,setPromotion]=useState(false)
  useEffect(()=>{
    if(!roomState.promotedAt){setPromotion(false);return}
    setPromotion(true)
    const timer=setTimeout(()=>setPromotion(false),4000)
    return ()=>clearTimeout(timer)
  },[roomState.promotedAt])

  const [textTracks, setCaptions] = useState([])
  const userId = useAuthStore(s => s.user?.id)
  const canSeek=connected && (isHost || roomState.allowSeek)
  const audioKey='soul-audio:'+userId
  const [audio,setAudio]=useState(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem(audioKey))
      if(Number.isFinite(saved?.level) && saved.level>=0 && saved.level<=100)return saved
    }catch{}
    return {level:100,muted:false}
  })
  const [settings,setSettings]=useState(false)
  const [brightness,setBrightness]=useState(100)
  const [framing,setFraming]=useState('auto')
  const mode=framing==='auto' && !(isMobile && isFullscreen)?'original':framing
  const zoom=useFraming(videoRef,mode,src)
  const [preview,setPreview]=useState(null)
  const dragging=useRef(false)
  const silent=audio.muted || !audio.level
  const mute=()=>setAudio(a=>({level:a.level||50,muted:!a.muted && a.level>0}))
  const changeVolume=e=>setAudio({level:Number(e.target.value),muted:false})
  useEffect(()=>{
    const video=videoRef.current
    video.muted=audio.muted || !audio.level
    try{video.volume=audio.level/100}catch{}
    try{localStorage.setItem(audioKey,JSON.stringify(audio))}catch{}
  },[audio,audioKey])
  useEffect(()=>{
    if(!canSeek){dragging.current=false;setPreview(null)}
  },[canSeek])
  useEffect(()=>{
    function shortcut(e){
      if(e.altKey || e.metaKey || e.ctrlKey || e.target.closest('input,textarea,select,[contenteditable]'))return
      if(e.key.toLowerCase()==='m')mute()
      else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
        e.preventDefault()
        setAudio(a=>({level:Math.max(0,Math.min(100,a.level+(e.key==='ArrowUp'?5:-5))),muted:false}))
      }else return
      showControlsTemp()
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[isPlaying])
  const [subtitleStyle,changeStyle]=useSubtitleStyle(userId)
  const prefKey = 'soul-captions:' + userId + ':' + src
  const [choice, setChoice] = useState(() => localStorage.getItem(prefKey) || 'auto')
  const subtitleDir = src.replace(/master\.m3u8$/, 'subtitles/')
  useEffect(() => setChoice(localStorage.getItem(prefKey) || 'auto'), [prefKey])
  const latest=useRef()
  latest.current=roomState.lastSync
  const {sourceInfo,original,selectSource,tier,sourceError,transfer,dismissError,retry,delivery}=
    usePlaybackSource(videoRef,roomState.roomId,src,connected,latest)
  useEffect(()=>{
    setBuffered(0)
    setBlocked(false)
  },[src,original,connected,retry])
  const captions=[...(sourceInfo?.pgs||[]),...textTracks]
  const selected = choice === 'off' ? null : captions.find(c => c.file === choice)
    || captions.find(c=>c.preferred && ['chi','zho','zh'].includes(c.lang))
    || captions.find(c=>c.lang==='zh-CN') || captions.find(c=>c.preferred) || captions[0]

  useEffect(() => {
    let active = true
    setCaptions([])
    async function refresh() {
      try {
        const response = await fetch(subtitleDir + 'index.json', {cache:'no-store',headers:{Authorization:'Bearer '+useAuthStore.getState().token}})
        if (!response.ok) return
        const data = await response.json()
        if (active) setCaptions(data.tracks)
      } catch { /* keep current subtitles during temporary network outages */ }
    }
    refresh()
    const timer = setInterval(refresh, 30000)
    return () => { active = false; clearInterval(timer) }
  }, [subtitleDir])

  // 仅显式操作发送指令，避免异步 seeked/play 事件回传引起反复跳转。
  const sync = roomState.lastSync
  const peerReady=peer?.revision===sync?.revision && peer?.ready
  const stalled=useBuffering(videoRef,connected,sync,report,blocked,delivery,original,userId)
  const waitReason=peerReady?'对方已就绪，正在同步本机播放进度':
    sync?.waitingFor===userId?'正在缓冲，对方已同步暂停':'正在等待对方缓冲'
  const [metrics,setMetrics]=useState(null)
  useEffect(()=>{
    if(!settings)return
    function inspect(){
      const v=videoRef.current
      if(!v)return
      const q=v.getVideoPlaybackQuality?.()
      setMetrics({width:v.videoWidth,height:v.videoHeight,buffer:ahead(v).toFixed(1),
        dropped:q?.droppedVideoFrames,total:q?.totalVideoFrames,rate:v.playbackRate,...(!original?transfer.current:null)})
    }
    inspect()
    const timer=setInterval(inspect,1000)
    return ()=>clearInterval(timer)
  },[settings,original])
  const pauseRequested=useRef(false)
  const lastWake=useRef(-Infinity)
  const playLocal=useCallback(video=>{
    video.play().catch(err=>{
      if(err.name==='NotAllowedError' && latest.current?.status==='playing')setBlocked(true)
    })
  },[])
  // Some mobile browsers pause an otherwise healthy decoder without a room
  // command. Restart locally at the same frame before the next clock update.
  // Never undo an explicit pause or keep fighting an OS playback restriction.
  function handlePause(event){
    setIsPlaying(false)
    setShowControls(true)
    const video=event.currentTarget
    if(!connected || latest.current?.status!=='playing' || pauseRequested.current ||
       blocked || !video.paused || video.ended || video.error || video.seeking ||
       video.readyState<3 || document.hidden)return
    const now=performance.now()
    if(now-lastWake.current<3000){setBlocked(true);return}
    lastWake.current=now
    playLocal(video)
  }
  const align = useCallback((newSource=false) => {
    const video = videoRef.current
    if (!video || !sync) return
    if (!connected) {
      video.pause()
      return
    }
    const playing = sync.status === 'playing'
    const elapsed = (performance.now() - sync.received) / 1000 + sync.delay
    const target = Math.min(video.duration || Infinity, sync.currentTime + (playing ? elapsed : 0))
    const delta = target - video.currentTime
    const drift = Math.abs(delta)
    video.playbackRate = 1
    if (!playing) {
      video.pause()
      if(sync.waitingFor==null)setBlocked(false)
    }
    if(!video.readyState || video.error)return
    // Do not cancel an in-flight media request every time the room clock ticks.
    // Match the server's maximum wait window. A solo viewer has no second
    // player to wait for and should keep following the room clock.
    // The preceding element may have been stalled. A freshly loaded source
    // needs its own initial seek and play, even between periodic clock ticks.
    const periodic = !newSource && sync.action === 'force-sync'
    if(playing && periodic && sync.autoWait && peerOnline &&
       (stalled.current || video.seeking) && drift<=8)return
    if (periodic && drift <= 1.5) {
      if (drift > 0.15) video.playbackRate = delta > 0 ? 1.05 : 0.95
    } else if (drift > 0.08 && !(sync.action==='resume' && drift<.35)) {
      video.currentTime = target
    }
    if (playing && !blocked && video.paused && target < video.duration) {
      playLocal(video)
    }
  }, [sync, connected, blocked, playLocal, peerOnline])

  useEffect(() => {
    align()
  }, [align])

  function allowPlayback(){
    const video=videoRef.current
    if(!video || !connected)return
    video.play().then(()=>{
      if(latest.current?.status!=='playing')video.pause()
      setBlocked(false)
    }).catch(()=>setBlocked(true))
  }

  function togglePlayback() {
    const video = videoRef.current
    if (!connected || !video.readyState) return
    if(sync?.waitingFor)return
    if(blocked)return allowPlayback()
    if (video.paused) {
      if (video.ended) video.currentTime = 0
      video.play().catch(err => { if (err.name === 'NotAllowedError') setBlocked(true) })
      onPlayerAction('play', video.currentTime)
    } else {
      pauseRequested.current=true
      video.pause()
      onPlayerAction('pause', video.currentTime)
    }
  }

  function seekTo(time) {
    const video = videoRef.current
    if (!canSeek || !video.readyState || !Number.isFinite(video.duration)) return
    video.currentTime = Math.max(0, Math.min(video.duration, time))
    // The native range may emit a trailing change on pointer release. Keep
    // the controlled value on the selected frame until timeupdate catches up.
    setCurrentTime(video.currentTime)
    onPlayerAction('seek', video.currentTime)
  }

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    setCurrentTime(video.currentTime)
    setDuration(video.duration || 0)
    setBuffered(video.currentTime+ahead(video))
  }, [])

  // 控制条显隐
  const showControlsTemp = useCallback(() => {
    setShowControls(true)
    clearTimeout(controlsTimer.current)
    controlsTimer.current = setTimeout(() => {
      if (isPlaying) setShowControls(false)
    }, 3000)
  }, [isPlaying])

  useEffect(()=>{
    if(isPlaying && !settings)showControlsTemp()
    return ()=>clearTimeout(controlsTimer.current)
  },[isPlaying,settings,showControlsTemp])

  // Keep browser exits (including Android Back) and the player in sync.
  useEffect(()=>{
    const el=containerRef.current
    let locked=false
    const unlock=()=>{
      if(locked){
        locked=false
        try{screen.orientation?.unlock?.()}catch{}
      }
    }
    const change=()=>{
      const full=fullscreenElement()===el
      setNativeFullscreen(full)
      if(!full)unlock()
      else if(android && !locked && screen.orientation?.lock){
        locked=true
        // Portrait CSS covers unsupported, rejected and ignored orientation locks.
        try{screen.orientation.lock('landscape').catch(()=>{})}catch{}
      }
    }
    document.addEventListener('fullscreenchange',change)
    document.addEventListener('webkitfullscreenchange',change)
    return ()=>{
      unlock()
      document.removeEventListener('fullscreenchange',change)
      document.removeEventListener('webkitfullscreenchange',change)
      clearTimeout(controlsTimer.current)
    }
  },[])

  useEffect(()=>{
    if(!webFullscreen)return
    const escape=e=>{if(e.key==='Escape')navigate(-1)}
    document.addEventListener('keydown',escape)
    return ()=>document.removeEventListener('keydown',escape)
  },[webFullscreen,navigate])

  const toggleFullscreen = async () => {
    const el=containerRef.current
    if(fullscreenElement()===el){
      try{await (document.exitFullscreen||document.webkitExitFullscreen).call(document)}
      catch{showToast('请使用系统返回键退出全屏')}
    }else if(webFullscreen)navigate(-1)
    else{
      const request=el.requestFullscreen||el.webkitRequestFullscreen
      try{
        if(request)await request.call(el)
        else expandWeb()
      }catch{if(el.isConnected)expandWeb()}
    }
  }

  // 移动端触摸手势
  const handleTouchStart = useCallback((e) => {
    const touch = e.touches[0]
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() }
  }, [])

  const handleTouchMove = useCallback((e) => {
    if (!isMobile || !canSeek || e.target.closest('input,select,button')) return
    const touch = e.touches[0]
    const start = touchStartRef.current
    const rotated=android && isFullscreen && window.matchMedia('(orientation: portrait)').matches
    const dx=touch.clientX-start.x, dy=touch.clientY-start.y
    const diffX=rotated?dy:dx
    const diffY=rotated?-dx:dy
    const video = videoRef.current

    if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 40) {
      e.preventDefault()
      const seekAmount = diffX > 0 ? 10 : -10
      seekTo(video.currentTime + seekAmount)
      showToast(`${seekAmount > 0 ? '快进' : '后退'} ${Math.abs(seekAmount)} 秒`)
      start.x=touch.clientX
      start.y=touch.clientY
    }
  }, [canSeek, onPlayerAction,isFullscreen])

  const handleTouchEnd = useCallback((e) => {
    const start = touchStartRef.current
    const duration = Date.now() - start.time

    if (duration < 200) {
      showControlsTemp()
    }
  }, [showControlsTemp])

  function showToast(msg) {
    setToast(msg)
    setTimeout(() => setToast(null), 1500)
  }

  const formatTime = (s) => {
    if (!s || isNaN(s)) return '0:00'
    const m = Math.floor(s / 60)
    const sec = Math.floor(s % 60)
    const h = Math.floor(m / 60)
    if (h > 0) return `${h}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    return `${m}:${String(sec).padStart(2, '0')}`
  }

  const seek = (delta) => {
    const video = videoRef.current
    if (!video) return
    seekTo(video.currentTime + delta)
  }

  const subtitleMenu=captions.length > 0 && (
              <select aria-label="字幕" value={selected?.file || 'off'}
                className="w-full bg-black/70 text-white text-xs rounded px-1 py-2"
                onFocus={() => clearTimeout(controlsTimer.current)} onBlur={showControlsTemp}
                onChange={e => {
                  const value = e.target.value
                  setChoice(value)
                  localStorage.setItem(prefKey, value)
                }}>
                <option value="off">关闭字幕</option>
                {captions.map((c,i) => <option key={i} value={c.file}>{c.label}</option>)}
              </select>
            )

  return (
    <div
      ref={containerRef}
      className={`watch-player bg-black select-none group ${isFullscreen?'expanded':''} ${android?'android':''}`}
    >
    <div className="watch-surface"
      onMouseMove={showControlsTemp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      <video
        ref={videoRef}
        className="absolute inset-0 w-full h-full"
        style={{filter:brightness===100?'none':'brightness('+brightness+'%)',objectFit:'contain',transform:'scale('+zoom+')'}}
        playsInline
        webkit-playsinline="true"
        x5-playsinline="true"
        crossOrigin="anonymous"
        onPlay={() => { pauseRequested.current=false; setIsPlaying(true); setBlocked(false) }}
        onPause={handlePause}
        onEnded={e => { if (isHost) onPlayerAction('pause', e.currentTarget.currentTime) }}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={() => { handleTimeUpdate(); align(true) }}
        onClick={showControlsTemp}
      />
      {selected?.pgs ? <PgsLayer videoRef={videoRef} scale={subtitleStyle.scale} offset={subtitleStyle.offset}
        prefix={withBase('api/original/'+roomState.roomId+'/'+selected.file)}
        controls={showControls || settings || preview!==null}/>
        : <Subtitles videoRef={videoRef} url={selected?subtitleDir+selected.file:null}
          style={subtitleStyle} controls={showControls || settings || preview!==null}/>}

      {connected && !settings && (sourceError || sync?.waitingFor || blocked) && (
        <div className="absolute z-30 top-1/3 left-1/2 -translate-x-1/2 rounded-xl bg-black/85 p-3 text-center text-sm w-max max-w-full">
          {sourceError && <button className="px-2 py-1"
            onClick={()=>sourceError.startsWith('实时')?selectSource(false):dismissError()}>
            {sourceError} · {sourceError.startsWith('实时')?'重试':'关闭'}
          </button>}
          {blocked && <button onClick={allowPlayback} className="block mx-auto rounded-full bg-accent text-white px-5 py-2">
            点击同步播放
          </button>}
          {sync?.waitingFor && <>
            {!blocked && !sourceError && <p>{waitReason}</p>}
            <div className="flex justify-center gap-3 mt-2">
              <button className="text-gray-300" onClick={()=>onPlayerAction('pause',sync.currentTime)}>保持暂停</button>
              {isHost && <button className="text-white bg-accent rounded px-2 py-1" onClick={()=>onPlayerAction('play',sync.currentTime)}>继续播放</button>}
            </div>
          </>}
        </div>
      )}
      {sync?.action==='timeout' && !settings && <div className="absolute top-16 left-3 text-sm bg-black/75 p-2 rounded">等待超时，已暂停，点击播放继续</div>}

      {settings && <div className="absolute inset-0 z-40 bg-black/40 flex justify-end" onClick={()=>setSettings(false)}>
        <div role="dialog" aria-label="播放设置" className="w-64 max-w-full bg-black/90 p-4 overflow-y-auto text-sm space-y-3"
          onClick={e=>e.stopPropagation()} onTouchMove={e=>e.stopPropagation()}>
          <div className="sticky -top-4 z-10 bg-black py-1 flex items-center justify-between"><strong>播放设置</strong>
            <button className="text-gray-300 px-2 py-1" onClick={()=>setSettings(false)}>完成</button>
          </div>
          <label className="block">音量 · {silent?'静音':audio.level+'%'}
            <input aria-label="本机音量" type="range" className="block w-full h-7 accent-accent" value={silent?0:audio.level} onChange={changeVolume}/>
          </label>
          <label className="block">亮度 · {brightness}%
            <input aria-label="画面亮度" type="range" min="50" max="150" className="block w-full h-7 accent-accent" value={brightness} onChange={e=>setBrightness(Number(e.target.value))}/>
          </label>
          <label className="block">画面显示
            <select aria-label="画面显示" value={framing} onChange={e=>setFraming(e.target.value)} className="block mt-1 w-full bg-dark-800 rounded p-2">
              <option value="auto">自动（手机全屏去黑边）</option>
              <option value="original">完整画面（不裁切）</option>
              <option value="trim">仅去黑边</option>
              <option value="fill">铺满屏幕（裁切边缘）</option>
            </select>
          </label>
          <button className="text-gray-300 py-2" onClick={()=>{setBrightness(100);setFraming('auto')}}>重置画面</button>
          {isHost && <label className="flex items-center gap-2 py-1">
            <input type="checkbox" className="accent-accent" checked={!!sync?.autoWait} onChange={e=>toggleWait(e.target.checked)}/>
            房间同步等待缓冲
          </label>}
          {isHost && <label className="flex items-center gap-2 py-1">
            <input type="checkbox" className="accent-accent" disabled={!connected} checked={!!roomState.allowSeek}
              onChange={e=>toggleSeek(e.target.checked)}/>允许成员调进度
          </label>}
          {!isHost && <p className="text-xs text-gray-400">{roomState.allowSeek?'可拖动进度条':'仅房主可调进度'} · 可暂停和播放</p>}
          {metrics && <div className="space-y-1 rounded-lg bg-white/10 p-3 text-xs text-gray-200 tabular-nums">
            <strong className="text-white">播放信息</strong>
            <p>{original?'原片':tier||'自动'} · {metrics.width}×{metrics.height}</p>
            <p>已缓冲 {metrics.buffer} 秒 · {metrics.rate} 倍速</p>
            {metrics.total!=null && <p>掉帧 {metrics.dropped} / {metrics.total}</p>}
            {metrics.size && <><p>分片 {metrics.size} MB · 首字节 {metrics.ttfb} 秒</p>
            <p>下载 {metrics.download} 秒 · {metrics.mode}</p>
            {metrics.encode!=null && <p>分片生成耗时 {metrics.encode} 秒</p>}</>}
            {peer && <p>对方 {formatTime(peer.currentTime)} · {peer.isBuffering?'缓冲中':'在线'}</p>}
          </div>}
          {captions.length>0 && <div className="space-y-3 border-t border-white/20 pt-3">
            {subtitleMenu}
            {selected?.pgs ? <PgsOptions style={subtitleStyle} change={changeStyle}/>
              : <SubtitleOptions style={subtitleStyle} change={changeStyle}/>}
          </div>}
        </div>
      </div>}
      {/* Toast */}
      {promotion && <div role="status" className="absolute top-1/3 left-1/2 -translate-x-1/2 whitespace-nowrap z-50 pointer-events-none rounded-lg bg-black/80 px-4 py-2 text-sm">对方已离开，你已成为房主</div>}
      {toast && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 bg-black/70 text-white px-4 py-2 rounded-lg text-sm backdrop-blur">
          {toast}
        </div>
      )}

      {/* 控制条 */}
      {(showControls || preview!==null || settings) && (
        <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/50 to-transparent pt-16 pb-3 px-3 sm:px-4">
          {/* 进度条 */}
          <div className="relative mb-1 py-2 group/progress">
            <div className="h-1 bg-white/20 rounded-full overflow-hidden">
              <div
                className="h-full bg-white/40 rounded-full"
                style={{ width: `${duration ? (buffered / duration) * 100 : 0}%` }}
              />
              <div
                className="h-1 bg-accent rounded-full absolute top-2 left-0"
                style={{ width: `${duration ? ((preview??currentTime) / duration) * 100 : 0}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              aria-label="播放进度" disabled={!canSeek}
              value={preview??currentTime}
              onPointerDown={e=>{dragging.current=true;e.currentTarget.setPointerCapture(e.pointerId);setPreview(currentTime)}}
              onPointerUp={e=>{
                if(dragging.current)seekTo(Number(e.currentTarget.value))
                dragging.current=false
                setPreview(null)
              }}
              onPointerCancel={()=>{dragging.current=false;setPreview(null)}}
              onChange={e=>{
                if(dragging.current)setPreview(Number(e.target.value))
                else if(e.nativeEvent.type==='input')seekTo(Number(e.target.value))
              }}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              style={{touchAction:'none', cursor: canSeek ? 'pointer' : 'not-allowed' }}
            />
          </div>

          {/* 按钮区 */}
          <div className="ss-controls flex items-center">
            {canSeek && <button aria-label="后退 10 秒" onClick={() => seek(-10)} className="ss-skip text-white/70 hover:text-white p-1">
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M11 18V6l-8.5 6 8.5 6zm.5-6l8.5 6V6l-8.5 6z"/>
              </svg>
            </button>}
            <button disabled={!connected || !!sync?.waitingFor} aria-label={sync?.waitingFor?'正在同步缓冲':isPlaying?'暂停播放':'播放影片'}
              onClick={togglePlayback}
              className="w-9 h-9 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center text-white"
            >
              {sync?.waitingFor ? <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin"/> : isPlaying ? (
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
              ) : (
                <svg className="w-4 h-4 ml-0.5" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
              )}
            </button>
            {canSeek && <button aria-label="前进 10 秒" onClick={() => seek(10)} className="ss-skip text-white/70 hover:text-white p-1">
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/>
              </svg>
            </button>}

            <span className="text-xs text-white/70 min-w-0 tabular-nums">
              {formatTime(preview??currentTime)}<span className="ss-duration"> / {formatTime(duration)}</span>
            </span>

            <div className="flex-1" />

            <button className="shrink-0 p-1" aria-label={silent?'取消静音':'静音'} title={silent?'取消静音 (M)':'静音 (M)'} onClick={mute}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 4L5 9H2v6h3l6 5z"/>
                <path d={silent?'M16 9l6 6m0-6l-6 6':'M15 8a6 6 0 010 8m3-11a10 10 0 010 14'}/>
              </svg>
            </button>
            <input type="range" aria-label="音量" title={audio.level+'%'} value={silent?0:audio.level}
              onChange={changeVolume} className="volume-slider w-24 accent-accent"/>
            <div className="ss-switch">
              <span aria-hidden="true">{original?'原片':'自动'}</span>
              <select className="ss-quality"  aria-label="播放画质" value={original?'source':'auto'}
              onFocus={()=>clearTimeout(controlsTimer.current)} onBlur={showControlsTemp}
              onChange={e=>{selectSource(e.target.value==='source');showControlsTemp()}}>
              <option value="auto">{sourceInfo?.width>=1920?'1080P · ':''}自动{!original && tier?' ('+tier+')':''}</option>
              <option value="source">原片{original && sourceInfo?' · '+sourceInfo.width+'×'+sourceInfo.height:''}</option>
              </select>
            </div>
            {captions.length>0 && !settings && <div className="subtitle-shortcut max-w-32">{subtitleMenu}</div>}
            <button className="text-xs shrink-0 p-1" aria-label="播放设置" onClick={()=>setSettings(true)}><Icon name="sliders"/></button>
            <button aria-label={isFullscreen?'退出全屏':'全屏'} onClick={toggleFullscreen} className="text-white/70 hover:text-white p-1">
              {isFullscreen ? (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5M15 15l5.25 5.25" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
                </svg>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
    </div>
  )
}