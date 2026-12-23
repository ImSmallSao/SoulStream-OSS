import { NavLink, useNavigate } from 'react-router-dom'
import { useEffect } from 'react'
import { useAuthStore } from '../../stores/authStore'

const adminMenu = [
  { path: '/admin', label: '仪表盘', icon: '📊', end: true, adminOnly: true },
  { path: '/admin/users', label: '用户管理', icon: '👥', adminOnly: true },
  { path: '/admin/invites', label: '邀请码', icon: '🎟️', adminOnly: true },
  { path: '/admin/videos', label: '视频审核', icon: '🎬', adminOnly: false },
  { path: '/admin/rooms', label: '房间管理', icon: '🏠', adminOnly: false },
  { path: '/admin/settings', label: '系统设置', icon: '⚙️', adminOnly: true },
  { path: '/admin/audit', label: '审计日志', icon: '📋', adminOnly: true },
]

export default function AdminLayout({ children, title }) {
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const navigate = useNavigate()
  const isAdmin = user?.role === 'admin'
  const isReviewer = user?.role === 'reviewer' || isAdmin

  useEffect(() => {
    if (!isReviewer) {
      navigate('/', { replace: true })
    }
  }, [isReviewer, navigate])

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  if (!isReviewer) return null

  return (
    <div className="min-h-screen bg-dark-900 flex">
      {/* 侧边栏 */}
      <aside className="w-56 bg-dark-800 border-r border-dark-700 flex flex-col shrink-0">
        <div className="px-4 py-4 border-b border-dark-700">
          <NavLink to="/" className="flex items-center gap-2">
            <div className="w-8 h-8 bg-accent rounded-lg flex items-center justify-center">
              <span className="text-white font-bold text-sm">S</span>
            </div>
            <div>
              <div className="text-sm font-bold">SoulStream</div>
              <div className="text-[10px] text-gray-500">管理后台</div>
            </div>
          </NavLink>
        </div>

        <nav className="flex-1 p-2 space-y-0.5">
          {adminMenu.filter(item => !item.adminOnly || isAdmin).map(item => (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                  isActive
                    ? 'bg-accent text-white'
                    : 'text-gray-400 hover:bg-dark-700 hover:text-white'
                }`
              }
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-dark-700">
          <NavLink to="/" className="flex items-center gap-2 mb-3 px-2 py-1.5 rounded-lg hover:bg-dark-700 transition-colors">
            <span className="text-xs text-gray-400">← 返回前台</span>
          </NavLink>
          <div className="flex items-center justify-between">
            <div className="text-xs">
              <div className="text-white">{user?.username}</div>
              <div className="text-gray-500 text-[10px]">
                {user?.role === 'admin' ? '超级管理员' : user?.role === 'reviewer' ? '审核员' : '用户'}
              </div>
            </div>
            <button
              onClick={handleLogout}
              className="text-xs text-gray-500 hover:text-white"
            >
              退出
            </button>
          </div>
        </div>
      </aside>

      {/* 主内容区 */}
      <main className="flex-1 overflow-y-auto">
        <header className="sticky top-0 z-10 bg-dark-800/90 backdrop-blur border-b border-dark-700 px-6 h-12 flex items-center">
          <h1 className="text-base font-medium">{title}</h1>
        </header>
        <div className="p-6">
          {children}
        </div>
      </main>
    </div>
  )
}