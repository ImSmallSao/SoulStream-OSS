import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuthStore } from './stores/authStore'
import LoginPage from './pages/LoginPage'
import HomePage from './pages/HomePage'
import {lazy,Suspense} from 'react'
import ChangePasswordPage from './pages/ChangePasswordPage'
const AdminDashboard=lazy(()=>import('./pages/admin/AdminDashboard'))
const AdminUsers=lazy(()=>import('./pages/admin/AdminUsers'))
const AdminInvites=lazy(()=>import('./pages/admin/AdminInvites'))
const AdminVideos=lazy(()=>import('./pages/admin/AdminVideos'))
const AdminRooms=lazy(()=>import('./pages/admin/AdminRooms'))
const AdminSettings=lazy(()=>import('./pages/admin/AdminSettings'))
const AdminAudit=lazy(()=>import('./pages/admin/AdminAudit'))

const RoomPage=lazy(()=>import('./pages/RoomPage'))

function RequireAuth({ children }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const { pathname } = useLocation()
  const mustChange = useAuthStore((s) => s.user?.mustChangePassword)
  if (isAuthenticated && mustChange && pathname !== '/change-password') return <Navigate to="/change-password" replace />
  if (!isAuthenticated) return <Navigate to="/login" state={{ from: pathname }} replace />
  return children
}

function RequireAdmin({ children }) {
  const role = useAuthStore((s) => s.user?.role)
  if (role !== 'admin' && role !== 'reviewer') return <Navigate to="/" replace />
  return children
}

function RequireFullAdmin({ children }) {
  const role = useAuthStore((s) => s.user?.role)
  if (role !== 'admin') return <Navigate to="/" replace />
  return children
}

function App() {
  return (
    <HashRouter>
      <Suspense fallback={<div role="status" className="min-h-screen grid place-items-center text-sm text-gray-400">正在加载…</div>}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/change-password" element={
          <RequireAuth>
            <ChangePasswordPage />
          </RequireAuth>
        } />
        <Route path="/" element={
          <RequireAuth>
            <HomePage />
          </RequireAuth>
        } />
        <Route path="/room/:roomId" element={
          <RequireAuth>
            <RoomPage />
          </RequireAuth>
        } />

        {/* 管理后台 - 审核员+ */}
        <Route path="/admin/videos" element={<RequireAuth><RequireAdmin><AdminVideos /></RequireAdmin></RequireAuth>} />
        <Route path="/admin/rooms" element={<RequireAuth><RequireAdmin><AdminRooms /></RequireAdmin></RequireAuth>} />

        {/* 管理后台 - 仅管理员 */}
        <Route path="/admin" element={<RequireAuth><RequireFullAdmin><AdminDashboard /></RequireFullAdmin></RequireAuth>} />
        <Route path="/admin/users" element={<RequireAuth><RequireFullAdmin><AdminUsers /></RequireFullAdmin></RequireAuth>} />
        <Route path="/admin/invites" element={<RequireAuth><RequireFullAdmin><AdminInvites /></RequireFullAdmin></RequireAuth>} />
        <Route path="/admin/settings" element={<RequireAuth><RequireFullAdmin><AdminSettings /></RequireFullAdmin></RequireAuth>} />
        <Route path="/admin/audit" element={<RequireAuth><RequireFullAdmin><AdminAudit /></RequireFullAdmin></RequireAuth>} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </HashRouter>
  )
}

export default App