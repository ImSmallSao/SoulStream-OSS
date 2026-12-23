import { useState, useEffect } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuthStore } from '../stores/authStore'
import { authApi } from '../utils/api'

export default function LoginPage() {
  const [searchParams] = useSearchParams()
  const inviteCodeFromUrl = searchParams.get('code') || ''

  const [mode, setMode] = useState('login') // login | register-invite
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [inviteCode, setInviteCode] = useState(inviteCodeFromUrl)
  const [inviteInfo, setInviteInfo] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()
  const from = useLocation().state?.from
  const destination = /^\/room\/\d+$/.test(from) ? from : '/'
  const setAuth = useAuthStore((s) => s.setAuth)

  // 验证邀请码
  useEffect(() => {
    if (mode === 'register-invite' && inviteCode) {
      authApi.validateInvite(inviteCode)
        .then(res => setInviteInfo(res.data))
        .catch(err => setError(err.response?.data?.message || '邀请码无效'))
    } else {
      setInviteInfo(null)
    }
  }, [mode, inviteCode])

  const handleLogin = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await authApi.login({ username, password })
      setAuth(res.data.token, res.data.user)
      if (res.data.user.mustChangePassword) {
        navigate('/change-password', { state: { from } })
      } else {
        navigate(destination, { replace: true })
      }
    } catch (err) {
      setError(err.response?.data?.message || '登录失败')
    } finally {
      setLoading(false)
    }
  }

  const handleRegister = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await authApi.registerWithInvite({
        code: inviteCode,
        username,
        password
      })
      setAuth(res.data.token, res.data.user)
      navigate(destination, { replace: true })
    } catch (err) {
      setError(err.response?.data?.message || '注册失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-dark-900 px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-accent rounded-xl flex items-center justify-center mx-auto mb-4">
            <span className="text-white font-bold text-2xl">S</span>
          </div>
          <h1 className="text-2xl font-bold mb-1">SoulStream</h1>
          <p className="text-gray-400 text-sm">与好友同步观影，共享每一刻精彩</p>
        </div>

        <div className="bg-dark-800 rounded-2xl p-6 border border-dark-700">
          <div className="flex mb-6 bg-dark-700 rounded-lg p-1">
            <button
              className={`flex-1 py-2 text-sm font-medium rounded-md transition-all ${
                mode === 'login' ? 'bg-dark-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
              onClick={() => { setMode('login'); setError('') }}
            >
              登录
            </button>
            <button
              className={`flex-1 py-2 text-sm font-medium rounded-md transition-all ${
                mode === 'register-invite' ? 'bg-dark-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
              onClick={() => { setMode('register-invite'); setError('') }}
            >
              注册
            </button>
          </div>

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">用户名</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="请输入用户名"
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-accent transition-colors"
                  required
                />
              </div>
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">密码</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-accent transition-colors"
                  required
                />
              </div>
              {error && (
                <div className="text-accent text-sm bg-accent/10 px-3 py-2 rounded-lg">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 bg-accent hover:bg-accent-hover text-white font-medium rounded-lg transition-colors disabled:opacity-50"
              >
                {loading ? '请稍候...' : '登录'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-4">
              {!inviteCodeFromUrl && (
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">邀请码</label>
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => {
                      const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
                      setInviteCode(v)
                    }}
                    placeholder="请输入邀请码"
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-accent font-mono"
                    required
                  />
                  {inviteInfo && (
                    <div className="mt-2 text-xs text-green-400 bg-green-400/10 px-3 py-2 rounded-lg">
                      ✓ 邀请码有效，由 {inviteInfo.creatorName} 创建，角色：{inviteInfo.role}
                    </div>
                  )}
                </div>
              )}
              {inviteCodeFromUrl && (
                <div className="text-xs text-green-400 bg-green-400/10 px-3 py-2 rounded-lg">
                  ✓ 邀请码：{inviteCode}
                  {inviteInfo && <span className="block mt-1">由 {inviteInfo.creatorName} 邀请</span>}
                </div>
              )}
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">用户名</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="3-20个字符"
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-accent"
                  required
                  minLength={3}
                  maxLength={20}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">密码</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="至少6位"
                  className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-accent"
                  required
                  minLength={6}
                />
              </div>
              {error && (
                <div className="text-accent text-sm bg-accent/10 px-3 py-2 rounded-lg">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={loading || !inviteCode}
                className="w-full py-2.5 bg-accent hover:bg-accent-hover text-white font-medium rounded-lg transition-colors disabled:opacity-50"
              >
                {loading ? '注册中...' : '注册并登录'}
              </button>
              <p className="text-xs text-gray-500 text-center">
                本系统已关闭公开注册，需要管理员提供的邀请码才能注册
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}