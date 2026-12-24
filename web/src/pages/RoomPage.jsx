import {Icon} from '../components/Cinema'
import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../stores/authStore'
import { getSocket } from '../utils/socket'
import { withBase } from '../utils/path'

import VideoPlayer from '../components/VideoPlayer/VideoPlayer'
import ChatPanel from '../components/ChatPanel/ChatPanel'
import RoomMemberList from '../components/RoomMemberList/RoomMemberList'

function roomLayout() {
  if (matchMedia('(orientation: landscape) and (max-height: 540px)').matches) return 'compact'
  return matchMedia('(orientation: portrait), (max-width: 560px)').matches ? 'stacked' : 'wide'
}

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
  const [layout, setLayout] = useState(roomLayout)
  const [panelOpen, setPanelOpen] = useState(layout !== 'compact')
  useEffect(() => {
    let width = window.innerWidth
    let previous = roomLayout()
    function resize() {
      // A keyboard can make a portrait viewport wider than it is tall.
      // Preserve both the panel and its layout during height-only changes.
      const typing = document.activeElement?.matches('.ss-chat input')
      if (typing && window.innerWidth === width) return
      width = window.innerWidth
      const next = roomLayout()
      if (next === previous) return
      if (next === 'compact' || previous === 'compact') {
        setPanelOpen(typing || next !== 'compact')
      }
      previous = next
      setLayout(next)
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const [error, setError] = useState(null)
  const [peer,setPeer]=useState(null)
  const [replaced,setReplaced]=useState(false)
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
    let taken=false
    setReplaced(false)
    setPeer(null)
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
      if(taken)return
      setError(null)
      measure()
      join()
    }
    function refresh(){
      if(document.hidden || !socket.connected || taken)return
      measure()
      socket.emit('player:snapshot',{roomId:Number(roomId)})
    }
    document.addEventListener('visibilitychange',refresh)
    const timer = setInterval(measure, 15000)
    listen('connect', connect)
    listen('disconnect', () => {setConnected(false);setPeer(null)})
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
      setRoomState(prev=>prev && prev.status!==data.status ? {...prev,status:data.status} : prev)
    })

    listen('member:state',setPeer)
    listen('room:replaced',data=>{
      if(Number(roomId)!==data.roomId)return
      taken=true
      setReplaced(true)
      setConnected(false)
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
      setPeer(null)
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
      if(data.code==='NOT_HOST')return refresh()
      if (data.code === 'WRONG_PASSWORD') {
        password = window.prompt(password ? '密码错误，请重新输入' : '请输入私密房间密码')
        if (password) return join()
        return navigate('/')
      }
      setError(data.message || data)
    })

    if (socket.connected) connect()
    return () => {
      document.removeEventListener('visibilitychange',refresh)
      clearInterval(timer)
      for (const [event, handler] of listeners) socket.off(event, handler)
      if (!taken && socket.connected) socket.emit('room:leave', { roomId: Number(roomId) })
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

  const report=useCallback((data,holding)=>{
    const socket=socketRef.current
    if(!socket?.connected)return
    const channel=holding ? socket : socket.volatile
    channel.emit('player:heartbeat',{...data,roomId:Number(roomId)})
  },[roomId])

  const onlineMembers = connected ? members.filter(member => member.is_online) : []
  const peerOnline = onlineMembers.some(member => member.user_id !== user?.id)
  const handleLeave=()=>navigate('/')
  if(replaced)return <div className="min-h-screen grid place-items-center text-center"><div>
    <p>此账号已在另一台设备进入房间</p>
    <button onClick={handleLeave} className="mt-4 px-4 py-2 bg-accent rounded-lg">返回首页</button>
  </div></div>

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
    <div data-layout={layout} className="watch-room bg-dark-900 flex flex-col overflow-hidden">
      <header className="ss-watchbar">
        <button onClick={handleLeave} aria-label="返回片库"><Icon name="back"/></button>
        <h1 className="truncate">{roomState?.videoTitle||'正在加入房间…'}</h1>
        <span className="ss-role">{roomState?.isHost?'房主':roomState?.allowSeek?'可调进度':'成员'}</span>
        <button aria-label="切换聊天面板" aria-expanded={panelOpen} onClick={()=>setPanelOpen(!panelOpen)}>
          <Icon name="chat"/><span>聊天</span>
        </button>
      </header>

      {/* 主内容区 */}
      <div className={`watch-main flex-1 min-h-0 flex ${panelOpen ? 'panel-open' : ''} overflow-hidden`}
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
              report={report}
              peer={peer}
              peerOnline={peerOnline}
              toggleSeek={allowed=>{
                if(!socketRef.current?.connected)return
                setRoomState(prev=>({...prev,allowSeek:allowed}))
                socketRef.current.emit('room:seek-permission',{roomId:Number(roomId),allowed})
              }}
              toggleWait={enabled=>socketRef.current?.emit('room:auto-wait',{roomId:Number(roomId),enabled})}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center bg-black"
            >
              <div className="text-gray-500"
              >加载视频中...</div>
            </div>
          )}

          <div className="ss-watchstatus">
            <span data-online={peerOnline}>
              {!connected ? '正在连接房间…' : peerOnline
                ? peer?.isBuffering?'对方正在缓冲':lastSync?.waitingFor?'正在同步缓冲':lastSync?.status==='playing'?'同步播放中':'已连接 · 暂停中' : '等待对方加入'}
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
                成员 · {onlineMembers.length}
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3"
            >
              {sidePanel === 'chat' ? (
                <ChatPanel open={panelOpen}
                  messages={messages}
                  onSend={handleSendMessage}
                  currentUser={user}
                />
              ) : (
                <RoomMemberList
                  onlineMembers={onlineMembers}
                  currentUserId={user?.id}
                />
              )}
            </div>
          </div>
      </div>
    </div>
  )
}