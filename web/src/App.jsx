import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuthStore } from './stores/authStore'
import AppLayout from './components/Layout/AppLayout'
import LoginPage from './pages/LoginPage'
import HomePage from './pages/HomePage'
import RoomPage from './pages/RoomPage'
import ChangePasswordPage from './pages/ChangePasswordPage'
import AdminDashboard from './pages/admin/AdminDashboard'
import AdminUsers from './pages/admin/AdminUsers'
import AdminInvites from './pages/admin/AdminInvites'
import AdminVideos from './pages/admin/AdminVideos'
import AdminRooms from './pages/admin/AdminRooms'
import AdminSettings from './pages/admin/AdminSettings'
import AdminAudit from './pages/admin/AdminAudit'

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
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/change-password" element={
          <RequireAuth>
            <ChangePasswordPage />
          </RequireAuth>
        } />
        <Route path="/" element={
          <RequireAuth>
            <AppLayout>
              <HomePage />
            </AppLayout>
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
    </HashRouter>
  )
}

export default App