import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../stores/authStore'
import api from '../../utils/api'

export default function AppLayout({ children }) {
  const { user, logout } = useAuthStore()
  const navigate = useNavigate()
  const [announcement, setAnnouncement] = useState('')
  const [siteName, setSiteName] = useState('SoulStream')

  useEffect(() => {
    api.get('/settings')
      .then(res => {
        const s = res.data.settings || {}
        if (s.site_name) setSiteName(s.site_name)
        if (s.site_announcement) setAnnouncement(s.site_announcement)
      })
      .catch((err) => {
        console.warn('[AppLayout] 加载站点设置失败:', err.response?.data?.message || err.message)
      })
  }, [])

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  return (
    <div className="min-h-screen bg-dark-900">
      {/* 系统公告 */}
      {announcement && (
        <div className="bg-accent/10 border-b border-accent/20 px-4 py-2">
          <div className="max-w-7xl mx-auto flex items-center gap-2 text-sm">
            <span className="text-accent">📢</span>
            <span className="text-white/90">{announcement}</span>
          </div>
        </div>
      )}

      {/* 顶部导航 */}
      <header className="sticky top-0 z-50 bg-dark-800/90 backdrop-blur border-b border-dark-700">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <div className="w-8 h-8 bg-accent rounded-lg flex items-center justify-center">
              <span className="text-white font-bold text-sm">S</span>
            </div>
            <span className="text-lg font-bold tracking-tight">{siteName}</span>
          </Link>

          <div className="flex items-center gap-4">
            {user && (
              <>
                {(user.role === 'admin' || user.role === 'reviewer') && (
                  <Link to="/admin" className="text-sm text-yellow-400 hover:text-yellow-300">
                    管理后台
                  </Link>
                )}
                <Link to="/change-password" className="text-sm text-gray-400 hover:text-white">
                  修改密码
                </Link>
                <span className="text-sm text-gray-400 hidden sm:block">
                  {user.username}
                  {user.role === 'admin' && <span className="ml-1 text-xs text-yellow-400">[管理员]</span>}
                  {user.role === 'reviewer' && <span className="ml-1 text-xs text-blue-400">[审核员]</span>}
                </span>
                <button
                  onClick={handleLogout}
                  className="text-sm text-gray-400 hover:text-white transition-colors"
                >
                  退出
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* 主内容 */}
      <main className="max-w-7xl mx-auto px-4 py-6">
        {children}
      </main>
    </div>
  )
}