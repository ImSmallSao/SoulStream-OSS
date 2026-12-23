import { useEffect, useState } from 'react'
import { adminApi } from '../../utils/api'
import AdminLayout from '../../components/Layout/AdminLayout'
import { useAuthStore } from '../../stores/authStore'

const ROLE_LABELS = { user: '普通用户', reviewer: '审核员', admin: '管理员' }
const ROLE_COLORS = { user: 'bg-gray-500/20 text-gray-400', reviewer: 'bg-blue-500/20 text-blue-400', admin: 'bg-yellow-500/20 text-yellow-400' }

export default function AdminUsers() {
  const [users, setUsers] = useState([])
  const [total, setTotal] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [filterRole, setFilterRole] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'user' })
  const [showPwd, setShowPwd] = useState(false)
  const [createdPwd, setCreatedPwd] = useState(null)
  const [editingUser, setEditingUser] = useState(null)
  const [loading, setLoading] = useState({})
  const me = useAuthStore((s) => s.user)
  const isAdmin = me?.role === 'admin'

  const setActionLoading = (key, value) => setLoading(prev => ({ ...prev, [key]: value }))

  const fetchUsers = () => {
    adminApi.listUsers({ keyword, role: filterRole })
      .then(res => {
        setUsers(res.data.users)
        setTotal(res.data.total)
      })
  }

  useEffect(() => {
    fetchUsers()
  }, [keyword, filterRole])

  const handleCreate = async (e) => {
    e.preventDefault()
    setActionLoading('create', true)
    try {
      const res = await adminApi.createUser(newUser)
      setCreatedPwd({ username: res.data.username, password: newUser.password })
      setNewUser({ username: '', password: '', role: 'user' })
      setShowPwd(false)
      fetchUsers()
    } catch (err) {
      alert(err.response?.data?.message || '创建失败')
    } finally {
      setActionLoading('create', false)
    }
  }

  const handleRoleChange = async (user, role) => {
    if (user.role === role) return

    // 防止将最后一个管理员降级
    if (user.role === 'admin' && role !== 'admin') {
      const adminCount = users.filter(u => u.role === 'admin').length
      if (adminCount <= 1) {
        return alert('系统中至少保留一名管理员')
      }
    }

    if (!confirm(`确定将 ${user.username} 的角色改为 ${ROLE_LABELS[role]}?`)) return
    setActionLoading(`role-${user.id}`, true)
    try {
      await adminApi.changeUserRole(user.id, role)
      fetchUsers()
    } catch (err) {
      alert(err.response?.data?.message || '修改失败')
    } finally {
      setActionLoading(`role-${user.id}`, false)
    }
  }

  const handleResetPwd = async (user) => {
    if (!confirm(`确定重置 ${user.username} 的密码？`)) return
    setActionLoading(`reset-${user.id}`, true)
    try {
      const res = await adminApi.resetUserPassword(user.id)
      setEditingUser({ ...user, newPassword: res.data.newPassword, reveal: false })
    } catch (err) {
      alert(err.response?.data?.message || '重置失败')
    } finally {
      setActionLoading(`reset-${user.id}`, false)
    }
  }

  const handleBan = async (user) => {
    const isBanned = !!user.is_banned
    let reason = null
    if (!isBanned) {
      reason = prompt(`封禁原因（可选，最多 200 字符）：`)
      if (reason === null) return
      if (reason.length > 200) return alert('封禁原因过长')
    }
    setActionLoading(`ban-${user.id}`, true)
    try {
      await adminApi.banUser(user.id, { banned: !isBanned, reason })
      fetchUsers()
    } catch (err) {
      alert(err.response?.data?.message || '操作失败')
    } finally {
      setActionLoading(`ban-${user.id}`, false)
    }
  }

  const handleDelete = async (user) => {
    if (!confirm(`确定删除用户 ${user.username}？此操作不可恢复！`)) return
    setActionLoading(`delete-${user.id}`, true)
    try {
      await adminApi.deleteUser(user.id)
      fetchUsers()
    } catch (err) {
      alert(err.response?.data?.message || '删除失败')
    } finally {
      setActionLoading(`delete-${user.id}`, false)
    }
  }

  return (
    <AdminLayout title="用户管理">
      {/* 工具栏 */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input
          type="text"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="搜索用户名..."
          className="px-3 py-1.5 bg-dark-800 border border-dark-700 rounded-lg text-sm focus:outline-none focus:border-accent"
        />
        <select
          value={filterRole}
          onChange={(e) => setFilterRole(e.target.value)}
          className="px-3 py-1.5 bg-dark-800 border border-dark-700 rounded-lg text-sm"
        >
          <option value="">全部角色</option>
          <option value="user">普通用户</option>
          <option value="reviewer">审核员</option>
          <option value="admin">管理员</option>
        </select>
        <div className="flex-1" />
        <span className="text-sm text-gray-500">共 {total} 人</span>
        {isAdmin && (
          <button
            onClick={() => { setShowCreate(true); setCreatedPwd(null) }}
            className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-white text-sm rounded-lg"
          >
            + 创建用户
          </button>
        )}
      </div>

      {/* 用户列表 */}
      <div className="bg-dark-800 rounded-xl border border-dark-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-dark-700/50 text-gray-400 text-xs uppercase">
            <tr>
              <th className="px-4 py-2.5 text-left">ID</th>
              <th className="px-4 py-2.5 text-left">用户名</th>
              <th className="px-4 py-2.5 text-left">角色</th>
              <th className="px-4 py-2.5 text-left">状态</th>
              <th className="px-4 py-2.5 text-left">注册时间</th>
              <th className="px-4 py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-700">
            {users.map(user => (
              <tr key={user.id} className="hover:bg-dark-700/30">
                <td className="px-4 py-3 text-gray-500">{user.id}</td>
                <td className="px-4 py-3 text-white font-medium">
                  {user.username}
                  {user.must_change_password ? <span className="ml-2 text-xs text-yellow-400">待改密</span> : null}
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded text-xs ${ROLE_COLORS[user.role]}`}>
                    {ROLE_LABELS[user.role]}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {user.is_banned ? (
                    <span className="text-red-400 text-xs">🚫 已封禁</span>
                  ) : (
                    <span className="text-green-400 text-xs">● 正常</span>
                  )}
                </td>
                <td className="px-4 py-3 text-gray-500 text-xs">{user.created_at}</td>
                <td className="px-4 py-3 text-right">
                  {isAdmin && user.id !== me.id && (
                    <div className="flex justify-end gap-1.5 text-xs">
                      <select
                        value={user.role}
                        onChange={(e) => handleRoleChange(user, e.target.value)}
                        disabled={loading[`role-${user.id}`]}
                        className="px-2 py-0.5 bg-dark-700 border border-dark-600 rounded text-xs disabled:opacity-50"
                      >
                        <option value="user">普通用户</option>
                        <option value="reviewer">审核员</option>
                        <option value="admin">管理员</option>
                      </select>
                      <button
                        onClick={() => handleResetPwd(user)}
                        disabled={loading[`reset-${user.id}`]}
                        className="px-2 py-0.5 bg-dark-700 hover:bg-dark-600 rounded disabled:opacity-50"
                      >
                        {loading[`reset-${user.id}`] ? '...' : '重置密码'}
                      </button>
                      <button
                        onClick={() => handleBan(user)}
                        disabled={loading[`ban-${user.id}`]}
                        className={`px-2 py-0.5 rounded disabled:opacity-50 ${user.is_banned ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'}`}
                      >
                        {loading[`ban-${user.id}`] ? '...' : (user.is_banned ? '解封' : '封禁')}
                      </button>
                      <button
                        onClick={() => handleDelete(user)}
                        disabled={loading[`delete-${user.id}`]}
                        className="px-2 py-0.5 bg-red-500/20 text-red-400 rounded disabled:opacity-50"
                      >
                        {loading[`delete-${user.id}`] ? '...' : '删除'}
                      </button>
                    </div>
                  )}
                  {user.id === me.id && <span className="text-xs text-gray-500">（当前账号）</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {users.length === 0 && (
          <div className="text-center text-gray-500 py-12">没有用户</div>
        )}
      </div>

      {/* 创建用户弹窗 */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-dark-800 rounded-2xl p-6 w-full max-w-md border border-dark-700">
            <h2 className="text-lg font-bold mb-4">创建用户</h2>
            {createdPwd ? (
              <div className="space-y-3">
                <div className="bg-green-500/10 text-green-400 p-3 rounded-lg text-sm">
                  ✓ 用户 {createdPwd.username} 创建成功<br/>
                  初始密码：<span className="font-mono font-bold">{createdPwd.password}</span>
                </div>
                <p className="text-xs text-gray-500">请妥善保存此密码，首次登录需修改</p>
                <button
                  onClick={() => { setShowCreate(false); setCreatedPwd(null) }}
                  className="w-full py-2.5 bg-dark-700 hover:bg-dark-600 rounded-lg"
                >
                  关闭
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreate} className="space-y-4">
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">用户名</label>
                  <input
                    type="text"
                    value={newUser.username}
                    onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg"
                    required
                    minLength={3}
                    maxLength={20}
                  />
                </div>
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">初始密码（至少8位）</label>
                  <div className="relative">
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg pr-16"
                      required
                      minLength={8}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd(v => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-white"
                    >
                      {showPwd ? '隐藏' : '显示'}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">角色</label>
                  <select
                    value={newUser.role}
                    onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg"
                  >
                    <option value="user">普通用户</option>
                    <option value="reviewer">审核员</option>
                  </select>
                </div>
                <div className="flex gap-3">
                  <button type="button" onClick={() => setShowCreate(false)} className="flex-1 py-2.5 bg-dark-700 hover:bg-dark-600 rounded-lg">取消</button>
                  <button
                    type="submit"
                    disabled={loading['create']}
                    className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-lg disabled:opacity-50"
                  >
                    {loading['create'] ? '创建中...' : '创建'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* 重置密码弹窗 */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-dark-800 rounded-2xl p-6 w-full max-w-md border border-dark-700">
            <h2 className="text-lg font-bold mb-4">密码重置成功</h2>
            <div className="bg-yellow-500/10 text-yellow-400 p-3 rounded-lg text-sm space-y-2">
              <div>用户：<span className="font-mono">{editingUser.username}</span></div>
              <div className="flex items-center gap-2">
                新密码：
                {editingUser.reveal ? (
                  <span className="font-mono font-bold text-base">{editingUser.newPassword}</span>
                ) : (
                  <span className="font-mono text-base">••••••••</span>
                )}
                <button
                  type="button"
                  onClick={() => setEditingUser(prev => ({ ...prev, reveal: !prev.reveal }))}
                  className="text-xs text-gray-400 hover:text-white underline"
                >
                  {editingUser.reveal ? '隐藏' : '显示'}
                </button>
              </div>
            </div>
            <p className="text-xs text-gray-500 mt-3">该用户首次登录时需修改密码</p>
            <button
              onClick={() => setEditingUser(null)}
              className="w-full mt-4 py-2.5 bg-dark-700 hover:bg-dark-600 rounded-lg"
            >
              关闭
            </button>
          </div>
        </div>
      )}
    </AdminLayout>
  )
}
