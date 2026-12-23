import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../stores/authStore'
import { getSocket, disconnectSocket } from '../utils/socket'
import { withBase } from '../utils/path'
import { roomApi } from '../utils/api'
import VideoPlayer from '../components/VideoPlayer/VideoPlayer'
import ChatPanel from '../components/ChatPanel/ChatPanel'
import RoomMemberList from '../components/RoomMemberList/RoomMemberList'

const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

export default function RoomPage() {
  const { roomId } = useParams()
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const socketRef = useRef(null)

  const [connected, setConnected] = useState(false)
  const [roomState, setRoomState] = useState(null)
  const [members, setMembers] = useState([])
  const [messages, setMessages] = useState([])
  const [sidePanel, setSidePanel] = useState('chat') // chat | members
  const [showMobilePanel, setShowMobilePanel] = useState(false)
  const [error, setError] = useState(null)
  const [lastSync, setLastSync] = useState(null)

  // 连接 WebSocket
  useEffect(() => {
    const socket = getSocket()
    socketRef.current = socket

    const listeners = []
    function listen(event, handler) {
      socket.on(event, handler)
      listeners.push([event, handler])
    }
    let password
    let delay = 0
    const join = () => socket.emit('room:join', { roomId: Number(roomId), password })
    function measure() {
      if (!socket.connected) return
      const start = performance.now()
      socket.timeout(2000).emit('player:clock', err => {
        if (!err) delay = (performance.now() - start) / 2000
      })
    }
    const sample = data => ({ ...data, received: performance.now(), delay })
    function connect() {
      setError(null)
      measure()
      join()
    }
    const timer = setInterval(measure, 15000)
    listen('connect', connect)
    listen('disconnect', () => setConnected(false))
    listen('connect_error', () => setConnected(false))

    // 房间状态
    listen('room:state', (data) => {
      setConnected(true)
      setError(null)
      setLastSync(sample(data))
      setRoomState(data)
      if (data.members) setMembers(data.members)
      setMessages(prev => [
        ...prev,
        { userId: 0, username: '系统', content: '已加入房间', time: Date.now() }
      ])
    })

    listen('room:seek-permission', ({allowed})=>{
      setRoomState(prev=>prev?{...prev,allowSeek:allowed}:prev)
    })

    // 播放同步
    listen('player:sync', (data) => {
      setLastSync(sample(data))
      setRoomState(prev => prev ? { ...prev, status: data.action === 'play' ? 'playing' : data.action === 'pause' ? 'paused' : prev.status } : prev)
    })

    // 聊天消息
    listen('chat:message', (data) => {
      setMessages(prev => [...prev, data])
    })

    // 成员加入
    listen('room:member_join', (data) => {
      setMembers(prev => {
        const exists = prev.find(m => m.user_id === data.userId)
        if (exists) {
          return prev.map(m => m.user_id === data.userId ? { ...m, is_online: 1 } : m)
        }
        return [...prev, { user_id: data.userId, username: data.username, role: data.role, is_online: 1 }]
      })
      setMessages(prev => [...prev, {
        userId: 0,
        username: '系统',
        content: `${data.username} 加入了房间`,
        time: Date.now()
      }])
    })

    // 成员离开
    listen('room:member_leave', (data) => {
      setMembers(prev => prev.map(m => m.user_id === data.userId ? { ...m, is_online: 0 } : m))
      setMessages(prev => [...prev, {
        userId: 0,
        username: '系统',
        content: `${data.username} 离开了房间`,
        time: Date.now()
      }])
    })

    // 房主变更
    listen('room:host_changed', (data) => {
      setMembers(prev => prev.map(m => m.user_id === data.newHostId ? { ...m, role: 'host' } : { ...m, role: 'viewer' }))
      const promoted=data.newHostId===user?.id
      setRoomState(prev => prev ? { ...prev, isHost: promoted, promotedAt: promoted?Date.now():null } : prev)
      setMessages(prev => [...prev, {
        userId: 0,
        username: '系统',
        content: promoted?'对方已离开，你已成为房主':`${data.newHostName} 成为新房主`,
        time: Date.now()
      }])
    })

    // 错误
    listen('error', (data) => {
      if(data.code==='NOT_HOST')return join()
      if (data.code === 'WRONG_PASSWORD') {
        password = window.prompt(password ? '密码错误，请重新输入' : '请输入私密房间密码')
        if (password) return join()
        return navigate('/')
      }
      setError(data.message || data)
    })

    if (socket.connected) connect()
    return () => {
      clearInterval(timer)
      for (const [event, handler] of listeners) socket.off(event, handler)
      if (socket.connected) socket.emit('room:leave', { roomId: Number(roomId) })
    }
  }, [roomId, user?.id])

  // 发送播放控制
  const handlePlayerAction = useCallback((action, currentTime) => {
    const socket = socketRef.current
    if (!socket?.connected || (action==='seek' && !roomState?.isHost && !roomState?.allowSeek)) return
    socket.emit('player:action', {
      roomId: parseInt(roomId),
      action,
      currentTime
    })
  }, [roomId, roomState?.isHost, roomState?.allowSeek])

  // 发送聊天消息
  const handleSendMessage = useCallback((content) => {
    const socket = socketRef.current
    if (!socket) return
    socket.emit('chat:message', {
      roomId: parseInt(roomId),
      content
    })
  }, [roomId])

  // 发送心跳
  useEffect(() => {
    if (!connected || !roomState) return
    const interval = setInterval(() => {
      const video = document.querySelector('video')
      if (video) {
        socketRef.current?.emit('player:heartbeat', {
          roomId: parseInt(roomId),
          currentTime: video.currentTime,
          isBuffering: video.readyState < 3
        })
      }
    }, 3000)
    return () => clearInterval(interval)
  }, [connected, roomState, roomId])

  // 离开房间
  const handleLeave = async () => {
    try {
      await roomApi.leave(roomId)
    } catch {}
    navigate('/')
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-dark-900 px-4">
        <div className="text-center">
          <p className="text-red-400 mb-4">{error}</p>
          <button onClick={() => navigate('/')} className="px-4 py-2 bg-accent text-white rounded-lg">
            返回首页
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={`watch-room bg-dark-900 flex flex-col overflow-hidden ${isMobile?'handheld':''}`}
    >
      {/* 顶部栏 */}
      <header className="shrink-0 bg-dark-800 border-b border-dark-700 px-3 sm:px-4 h-12 flex items-center justify-between"
      >
        <div className="flex items-center gap-3 min-w-0"
        >
          <button onClick={handleLeave} className="text-gray-400 hover:text-white p-1"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
            </svg>
          </button>
          <div className="min-w-0"
          >
            <h1 className="text-sm font-medium truncate"
            >{roomState?.videoTitle || '加载中...'}</h1>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0"
        >
          {!connected && (
            <span className="text-xs text-red-400 bg-red-400/10 px-2 py-0.5 rounded"
            >连接中…</span>
          )}
          {roomState?.isHost ? (
            <label className="flex items-center gap-2 text-xs cursor-pointer py-2">
              <span className="text-yellow-400 hidden sm:inline">房主</span>
              <input type="checkbox" className="accent-accent w-4 h-4" disabled={!connected}
                checked={!!roomState.allowSeek}
                onChange={e=>{
                  const allowed=e.target.checked
                  if(!socketRef.current?.connected)return
                  setRoomState(prev=>({...prev,allowSeek:allowed}))
                  socketRef.current.emit('room:seek-permission',{roomId:Number(roomId),allowed})
                }}/>
              允许成员调进度
            </label>
          ) : roomState && <span className="text-xs text-gray-300">{roomState.allowSeek?'可调进度':'仅房主可调进度'}</span>}
          {/* 移动端面板切换 */}
          <button aria-label="切换聊天面板" aria-expanded={showMobilePanel}
              onClick={() => setShowMobilePanel(!showMobilePanel)}
              className="watch-toggle text-gray-400 hover:text-white p-1"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </button>
        </div>
      </header>

      {/* 主内容区 */}
      <div className={`watch-main flex-1 min-h-0 flex ${showMobilePanel ? 'panel-open' : ''} overflow-hidden`}
      >
        {/* 播放器区域 */}
        <div className="watch-stage flex flex-1 flex-col min-h-0 min-w-0"
        >
          {roomState?.videoUrl ? (
            <VideoPlayer
              connected={connected}
              src={roomState.videoUrl}
              roomState={{ ...roomState, lastSync }}
              isHost={roomState?.isHost || false}
              onPlayerAction={handlePlayerAction}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center bg-black"
            >
              <div className="text-gray-500"
              >加载视频中...</div>
            </div>
          )}

          <div className="shrink-0 px-4 py-2 border-t border-dark-700 flex items-center justify-between">
            <span className="text-sm text-gray-300">
              {!connected ? '正在连接房间…' : members.some(m => m.is_online && m.user_id !== user?.id)
                ? '对方已加入' : '等待对方加入'}
            </span>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href)
                  alert('房间链接已复制')
                } catch {
                  window.prompt('复制房间链接', window.location.href)
                }
              }}
              className="px-3 py-1.5 bg-dark-700 hover:bg-dark-600 text-sm rounded-lg">
              复制邀请链接
            </button>
          </div>
        </div>

        {/* 侧边面板 */}
          <div className="watch-panel shrink-0 min-h-0 border-l border-dark-700 flex flex-col bg-dark-900"
          >
            {/* Tab 切换 */}
            <div className="flex border-b border-dark-700 shrink-0"
            >
              <button
                className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
                  sidePanel === 'chat' ? 'text-white border-b-2 border-accent' : 'text-gray-500 hover:text-gray-300'
                }`}
                onClick={() => setSidePanel('chat')}
              >
                聊天
              </button>
              <button
                className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
                  sidePanel === 'members' ? 'text-white border-b-2 border-accent' : 'text-gray-500 hover:text-gray-300'
                }`}
                onClick={() => setSidePanel('members')}
              >
                成员
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3"
            >
              {sidePanel === 'chat' ? (
                <ChatPanel
                  messages={messages}
                  onSend={handleSendMessage}
                  currentUser={user}
                />
              ) : (
                <RoomMemberList
                  members={members}
                  currentUserId={user?.id}
                  hostId={members.find(m => m.role === 'host')?.user_id}
                />
              )}
            </div>
          </div>
      </div>
    </div>
  )
}