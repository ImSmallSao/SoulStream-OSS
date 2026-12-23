import { useEffect, useState } from 'react'
import { adminApi } from '../../utils/api'
import AdminLayout from '../../components/Layout/AdminLayout'

const ACTION_LABELS = {
  create_user: { label: '创建用户', color: 'text-green-400' },
  delete_user: { label: '删除用户', color: 'text-red-400' },
  change_role: { label: '修改角色', color: 'text-yellow-400' },
  reset_password: { label: '重置密码', color: 'text-orange-400' },
  ban_user: { label: '封禁用户', color: 'text-red-400' },
  unban_user: { label: '解封用户', color: 'text-green-400' },
  change_password: { label: '修改自己密码', color: 'text-gray-400' },
  create_invite: { label: '创建邀请码', color: 'text-blue-400' },
  delete_invite: { label: '删除邀请码', color: 'text-red-400' },
  delete_video: { label: '删除视频', color: 'text-red-400' },
  approve_video: { label: '通过视频', color: 'text-green-400' },
  reject_video: { label: '拒绝视频', color: 'text-orange-400' },
  close_room: { label: '关闭房间', color: 'text-red-400' },
  update_setting: { label: '更新设置', color: 'text-blue-400' },
}

function formatDetails(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return '-'
  const entries = Object.entries(details)
    .filter(([k]) => !['password', 'token', 'secret'].includes(k.toLowerCase()))
    .map(([k, v]) => `${k}: ${v}`)
  return entries.length ? entries.join(', ') : '-'
}

export default function AdminAudit() {
  const [logs, setLogs] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const limit = 50

  const fetchLogs = () => {
    adminApi.listAuditLogs({ page, limit })
      .then(res => {
        setLogs(res.data.logs)
        setTotal(res.data.total)
      })
  }
  useEffect(() => { fetchLogs() }, [page])

  return (
    <AdminLayout title="审计日志">
      <div className="bg-dark-800 rounded-xl border border-dark-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-dark-700/50 text-gray-400 text-xs uppercase">
            <tr>
              <th className="px-4 py-2.5 text-left">时间</th>
              <th className="px-4 py-2.5 text-left">操作员</th>
              <th className="px-4 py-2.5 text-left">操作</th>
              <th className="px-4 py-2.5 text-left">目标</th>
              <th className="px-4 py-2.5 text-left">详情</th>
              <th className="px-4 py-2.5 text-left">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-700">
            {logs.map(log => {
              const action = ACTION_LABELS[log.action] || { label: log.action, color: 'text-gray-400' }
              let details = null
              try { details = log.details ? JSON.parse(log.details) : null } catch {}
              return (
                <tr key={log.id} className="hover:bg-dark-700/30">
                  <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{log.created_at}</td>
                  <td className="px-4 py-3 text-white text-xs">{log.admin_name || '-'}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs ${action.color}`}>{action.label}</span>
                  </td>
                  <td className="px-4 py-3 text-gray-400 text-xs">
                    {log.target_type ? `${log.target_type}#${log.target_id}` : '-'}
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs max-w-md truncate" title={details ? JSON.stringify(details) : ''}>
                    {details ? formatDetails(details) : '-'}
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{log.ip}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {logs.length === 0 && (
          <div className="text-center text-gray-500 py-12">没有日志</div>
        )}
      </div>

      {total > limit && (
        <div className="flex items-center justify-center gap-2 mt-4">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page === 1}
            className="px-3 py-1.5 bg-dark-800 border border-dark-700 rounded text-sm disabled:opacity-50"
          >
            上一页
          </button>
          <span className="text-sm text-gray-500">第 {page} 页 / 共 {Math.ceil(total / limit)} 页</span>
          <button
            onClick={() => setPage(p => p + 1)}
            disabled={page * limit >= total || logs.length === 0}
            className="px-3 py-1.5 bg-dark-800 border border-dark-700 rounded text-sm disabled:opacity-50"
          >
            下一页
          </button>
        </div>
      )}
    </AdminLayout>
  )
}