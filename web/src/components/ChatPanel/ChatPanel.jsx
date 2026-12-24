import { useState, useRef, useEffect } from 'react'

export default function ChatPanel({ open, messages, onSend, currentUser }) {
  const [input, setInput] = useState('')
  const scrollRef = useRef(null)

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages,open])

  const handleSend = (e) => {
    e.preventDefault()
    if (!input.trim()) return
    onSend(input.trim())
    setInput('')
  }

  const formatTime = (ts) => {
    const d = new Date(ts)
    return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  }

  return (
    <div className="ss-chat flex flex-col h-full overflow-hidden">
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
        {messages.length === 0 && (
          <div className="text-center text-gray-500 text-sm py-8">暂无消息，打个招呼吧</div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`flex flex-col ${msg.userId === currentUser?.id ? 'items-end' : msg.userId===0?'items-center':'items-start'}`}>
            <div className={`max-w-[85%] px-3 py-2 rounded-xl text-sm ${
              msg.userId === currentUser?.id
                ? 'bg-accent text-white rounded-br-sm'
                : msg.userId === 0
                ? 'text-gray-400 text-xs text-center'
                : 'bg-dark-700 text-white rounded-bl-sm'
            }`}>
              {msg.userId !== 0 && msg.userId !== currentUser?.id && (
                <div className="text-xs text-accent mb-0.5">{msg.username}</div>
              )}
              <div className="break-words">{msg.content}</div>
            </div>
            {msg.userId!==0 && <span className="text-[10px] text-gray-500 mt-0.5 px-1">{formatTime(msg.time)}</span>}
          </div>
        ))}
      </div>

      <form onSubmit={handleSend} className="pt-3 flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="说点什么…"
          className="flex-1 min-w-0 px-3 py-2 bg-dark-700 border border-dark-600 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={!input.trim()}
          className="shrink-0 px-4 py-2 bg-accent hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors"
        >
          发送
        </button>
      </form>
    </div>
  )
}
