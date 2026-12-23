import { useEffect, useState } from 'react'
import { adminApi } from '../../utils/api'
import AdminLayout from '../../components/Layout/AdminLayout'

export default function AdminRooms() {
  const [rooms, setRooms] = useState([])
  const [loading, setLoading] = useState({})

  const fetchRooms = () => adminApi.listAllRooms().then(res => setRooms(res.data.rooms))
  useEffect(() => { fetchRooms() }, [])

  const handleClose = async (room) => {
    if (!confirm(`强制关闭房间 "${room.name}"?`)) return
    setLoading(prev => ({ ...prev, [room.id]: true }))
    try {
      await adminApi.closeRoom(room.id)
      fetchRooms()
    } catch (err) {
      alert(err.response?.data?.message || '操作失败')
    } finally {
      setLoading(prev => ({ ...prev, [room.id]: false }))
    }
  }

  return (
    <AdminLayout title="房间管理">
      <div className="bg-dark-800 rounded-xl border border-dark-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-dark-700/50 text-gray-400 text-xs uppercase">
            <tr>
              <th className="px-4 py-2.5 text-left">ID</th>
              <th className="px-4 py-2.5 text-left">房间名</th>
              <th className="px-4 py-2.5 text-left">视频</th>
              <th className="px-4 py-2.5 text-left">房主</th>
              <th className="px-4 py-2.5 text-left">在线人数</th>
              <th className="px-4 py-2.5 text-left">私密</th>
              <th className="px-4 py-2.5 text-left">创建时间</th>
              <th className="px-4 py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-700">
            {rooms.map(room => (
              <tr key={room.id} className="hover:bg-dark-700/30">
                <td className="px-4 py-3 text-gray-500">{room.id}</td>
                <td className="px-4 py-3 text-white">{room.name}</td>
                <td className="px-4 py-3 text-gray-400 text-xs max-w-[200px] truncate">{room.video_title}</td>
                <td className="px-4 py-3 text-gray-400 text-xs">{room.owner_name}</td>
                <td className="px-4 py-3">
                  <span className="text-green-400">● {room.member_count}</span>
                </td>
                <td className="px-4 py-3">
                  {room.is_private ? <span className="text-xs text-yellow-400">🔒 私密</span> : <span className="text-xs text-gray-500">公开</span>}
                </td>
                <td className="px-4 py-3 text-gray-500 text-xs">{room.created_at}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => handleClose(room)}
                    disabled={loading[room.id]}
                    className="px-2 py-0.5 bg-red-500/20 text-red-400 rounded text-xs disabled:opacity-50"
                  >
                    {loading[room.id] ? '关闭中...' : '强制关闭'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rooms.length === 0 && (
          <div className="text-center text-gray-500 py-12">没有房间</div>
        )}
      </div>
    </AdminLayout>
  )
}
