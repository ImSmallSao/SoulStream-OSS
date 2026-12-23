import { useEffect, useState } from 'react'
import { adminApi } from '../../utils/api'
import AdminLayout from '../../components/Layout/AdminLayout'

export default function AdminDashboard() {
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)

  const [error, setError] = useState('')

  useEffect(() => {
    adminApi.stats()
      .then(res => setStats(res.data.stats))
      .catch(err => setError(err.response?.data?.message || '加载统计失败'))
      .finally(() => setLoading(false))
  }, [])

  const cards = stats ? [
    { label: '总用户数', value: stats.userCount, color: 'text-blue-400', icon: '👥' },
    { label: '管理员数', value: stats.adminCount, color: 'text-yellow-400', icon: '👑' },
    { label: '封禁用户', value: stats.bannedCount, color: 'text-red-400', icon: '🚫' },
    { label: '视频总数', value: stats.videoCount, color: 'text-green-400', icon: '🎬' },
    { label: '待审核视频', value: stats.pendingVideoCount, color: 'text-orange-400', icon: '⏳' },
    { label: '房间总数', value: stats.roomCount, color: 'text-purple-400', icon: '🏠' },
    { label: '活跃房间', value: stats.activeRoomCount, color: 'text-pink-400', icon: '📺' },
    { label: '可用邀请码', value: stats.inviteCount, color: 'text-cyan-400', icon: '🎟️' },
  ] : []

  return (
    <AdminLayout title="仪表盘">
      {loading ? (
        <div className="text-center text-gray-500 py-12">加载中...</div>
      ) : error ? (
        <div className="text-center text-red-400 bg-red-400/10 rounded-xl p-6">{error}</div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {cards.map(card => (
            <div key={card.label} className="bg-dark-800 rounded-xl p-4 border border-dark-700">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-gray-500">{card.label}</span>
                <span className="text-xl">{card.icon}</span>
              </div>
              <div className={`text-2xl font-bold ${card.color}`}>{card.value}</div>
            </div>
          ))}
        </div>
      )}
    </AdminLayout>
  )
}