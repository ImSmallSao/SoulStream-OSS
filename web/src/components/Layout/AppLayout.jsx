import logo from '../../logo.svg'
import {Menu} from '../Cinema'
import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../stores/authStore'
import api from '../../utils/api'

export default function AppLayout({ children, tools, actions }) {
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

      <div className="ss-home">
        <header className="ss-header">
          <Link to="/" className="ss-brand"><img src={logo} alt=""/>{siteName}</Link>
          <div className="ss-tools">
            {tools}
            <Menu label="个人菜单" trigger={<span className="ss-avatar">{user?.username?.slice(0,1).toUpperCase()}</span>}>
              <strong>{user?.username}</strong>
              {actions}
              {['admin','reviewer'].includes(user?.role) && <Link to={user.role==='admin'?'/admin':'/admin/videos'}>管理后台</Link>}
              <Link to="/change-password">修改密码</Link>
              <button onClick={handleLogout}>退出登录</button>
            </Menu>
          </div>
        </header>
        <main>{children}</main>
      </div>
    </div>
  )
}
