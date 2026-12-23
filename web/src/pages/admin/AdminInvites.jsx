import { useEffect, useState } from 'react'
import { adminApi } from '../../utils/api'
import AdminLayout from '../../components/Layout/AdminLayout'
import { withBase } from '../../utils/path'

export default function AdminInvites() {
  const [invites, setInvites] = useState([])
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ role: 'user', maxUses: 1, expiresIn: 7, note: '' })
  const [created, setCreated] = useState(null)

  const fetchInvites = () => adminApi.listInvites().then(res => setInvites(res.data.invites))
  useEffect(() => { fetchInvites() }, [])

  const makeLink = (code) => `${window.location.origin}${withBase('#/login?code=' + encodeURIComponent(code))}`

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      const res = await adminApi.createInvite(form)
      setCreated({ ...res.data, link: makeLink(res.data.code) })
      fetchInvites()
    } catch (err) {
      alert(err.response?.data?.message || '创建失败')
    }
  }

  const handleDelete = async (invite) => {
    if (!confirm(`删除邀请码 ${invite.code}？`)) return
    await adminApi.deleteInvite(invite.id)
    fetchInvites()
  }

  const copyLink = async (link) => {
    try {
      await navigator.clipboard.writeText(link)
      alert('链接已复制到剪贴板')
    } catch (err) {
      console.warn('[AdminInvites] 复制失败:', err)
      // 降级：选中文本
      const textarea = document.createElement('textarea')
      textarea.value = link
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      try {
        document.execCommand('copy')
        alert('链接已复制到剪贴板')
      } catch {
        alert('复制失败，请手动复制：' + link)
      }
      document.body.removeChild(textarea)
    }
  }

  return (
    <AdminLayout title="邀请码管理">
      <div className="flex items-center justify-between mb-4">
        <span className="text-sm text-gray-500">共 {invites.length} 个邀请码</span>
        <button
          onClick={() => { setShowCreate(true); setCreated(null) }}
          className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-white text-sm rounded-lg"
        >
          + 创建邀请码
        </button>
      </div>

      <div className="bg-dark-800 rounded-xl border border-dark-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-dark-700/50 text-gray-400 text-xs uppercase">
            <tr>
              <th className="px-4 py-2.5 text-left">邀请码</th>
              <th className="px-4 py-2.5 text-left">角色</th>
              <th className="px-4 py-2.5 text-left">使用情况</th>
              <th className="px-4 py-2.5 text-left">有效期</th>
              <th className="px-4 py-2.5 text-left">创建人</th>
              <th className="px-4 py-2.5 text-left">备注</th>
              <th className="px-4 py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-700">
            {invites.map(inv => {
              const expired = inv.expires_at && new Date(inv.expires_at) < new Date()
              const usedUp = inv.used_count >= inv.max_uses
              const isValid = !expired && !usedUp
              return (
                <tr key={inv.id} className="hover:bg-dark-700/30">
                  <td className="px-4 py-3 font-mono text-white">
                    {inv.code}
                    {!isValid && <span className="ml-2 text-xs text-red-400">已失效</span>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded text-xs ${inv.role === 'reviewer' ? 'bg-blue-500/20 text-blue-400' : 'bg-gray-500/20 text-gray-400'}`}>
                      {inv.role === 'reviewer' ? '审核员' : '普通用户'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-400 text-xs">
                    {inv.used_count} / {inv.max_uses}
                  </td>
                  <td className="px-4 py-3 text-gray-400 text-xs">
                    {inv.expires_at ? new Date(inv.expires_at).toLocaleDateString() : '永久'}
                  </td>
                  <td className="px-4 py-3 text-gray-400 text-xs">{inv.creator_name}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{inv.note || '-'}</td>
                  <td className="px-4 py-3 text-right">
                    {isValid && (
                      <button
                        onClick={() => copyLink(makeLink(inv.code))}
                        className="px-2 py-0.5 bg-accent/20 text-accent rounded text-xs mr-1"
                      >
                        复制链接
                      </button>
                    )}
                    <button onClick={() => handleDelete(inv)} className="px-2 py-0.5 bg-red-500/20 text-red-400 rounded text-xs">
                      删除
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {invites.length === 0 && (
          <div className="text-center text-gray-500 py-12">没有邀请码</div>
        )}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-dark-800 rounded-2xl p-6 w-full max-w-md border border-dark-700">
            <h2 className="text-lg font-bold mb-4">创建邀请码</h2>
            {created ? (
              <div className="space-y-3">
                <div className="bg-green-500/10 text-green-400 p-3 rounded-lg text-sm space-y-2">
                  <div>邀请码：<span className="font-mono font-bold text-base">{created.code}</span></div>
                  <div className="break-all">注册链接：<span className="font-mono text-xs">{created.link}</span></div>
                </div>
                <button
                  onClick={() => copyLink(created.link)}
                  className="w-full py-2.5 bg-accent hover:bg-accent-hover text-white rounded-lg"
                >
                  复制注册链接
                </button>
                <button
                  onClick={() => { setShowCreate(false); setCreated(null) }}
                  className="w-full py-2.5 bg-dark-700 hover:bg-dark-600 rounded-lg"
                >
                  关闭
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreate} className="space-y-4">
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">注册后角色</label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg"
                  >
                    <option value="user">普通用户</option>
                    <option value="reviewer">审核员</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">可使用次数</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={form.maxUses}
                    onChange={(e) => setForm({ ...form, maxUses: parseInt(e.target.value) || 1 })}
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">有效期（天，0=永久）</label>
                  <input
                    type="number"
                    min="0"
                    max="365"
                    value={form.expiresIn}
                    onChange={(e) => setForm({ ...form, expiresIn: parseInt(e.target.value) || 0 })}
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-sm text-gray-400 mb-1.5">备注（可选）</label>
                  <input
                    type="text"
                    value={form.note}
                    onChange={(e) => setForm({ ...form, note: e.target.value })}
                    placeholder="如：给好友XXX"
                    className="w-full px-4 py-2.5 bg-dark-700 border border-dark-600 rounded-lg"
                  />
                </div>
                <div className="flex gap-3">
                  <button type="button" onClick={() => setShowCreate(false)} className="flex-1 py-2.5 bg-dark-700 hover:bg-dark-600 rounded-lg">取消</button>
                  <button type="submit" className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-lg">生成</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </AdminLayout>
  )
}