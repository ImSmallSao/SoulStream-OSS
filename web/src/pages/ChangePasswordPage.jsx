import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { authApi } from '../utils/api'
import { useAuthStore } from '../stores/authStore'

export default function ChangePasswordPage() {
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()
  const from = useLocation().state?.from
  const destination = /^\/room\/\d+$/.test(from) ? from : '/'
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setSuccess('')

    if (newPassword !== confirm) {
      return setError('两次输入的新密码不一致')
    }
    if (newPassword.length < 6) {
      return setError('新密码至少6位')
    }

    setLoading(true)
    try {
      await authApi.changePassword({ oldPassword, newPassword })
      setUser({ mustChangePassword: false })
      setSuccess('密码修改成功，即将返回首页')
      setTimeout(() => navigate(destination, { replace: true }), 1500)
    } catch (err) {
      setError(err.response?.data?.message || '修改失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-dark-900 px-4">
      <div className="w-full max-w-sm">
        <div className="bg-dark-800 rounded-2xl p-6 border border-dark-700">
          <h2 className="text-xl font-bold mb-1">修改密码</h2>
          <p className="text-sm text-gray-400 mb-6">账号 {user?.username} {user?.mustChangePassword && <span className="text-yellow-400">(首次登录需修改密码)</span>}</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm text-gray-400 mb-1.5">当前密码</label>
              <input
                type="password"
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
                className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                required
              />
            </div>
            <div>
              <label className="block text-sm text-gray-400 mb-1.5">新密码</label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="至少6位"
                className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                required
                minLength={6}
              />
            </div>
            <div>
              <label className="block text-sm text-gray-400 mb-1.5">确认新密码</label>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white focus:outline-none focus:border-accent"
                required
              />
            </div>
            {error && (
              <div className="text-accent text-sm bg-accent/10 px-3 py-2 rounded-lg">
                {error}
              </div>
            )}
            {success && (
              <div className="text-green-400 text-sm bg-green-400/10 px-3 py-2 rounded-lg">
                {success}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-accent hover:bg-accent-hover text-white font-medium rounded-lg transition-colors disabled:opacity-50"
            >
              {loading ? '提交中...' : '确认修改'}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}