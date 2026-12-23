import { useEffect, useState } from 'react'
import { adminApi } from '../../utils/api'
import AdminLayout from '../../components/Layout/AdminLayout'

const STATUS_LABELS = {
  pending: { label: '上传中', color: 'text-blue-400' },
  processing: { label: '读取中', color: 'text-orange-400' },
  ready: { label: '可播放', color: 'text-green-400' },
  error: { label: '失败', color: 'text-red-400' },
  rejected: { label: '已拒绝', color: 'text-gray-400' }
}

export default function AdminVideos() {
  const [videos, setVideos] = useState([])
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState({})

  const fetchVideos = () => {
    adminApi.listAllVideos(filter ? { status: filter } : {})
      .then(res => setVideos(res.data.videos))
  }
  useEffect(() => { fetchVideos() }, [filter])

  const setAction = (id, v) => setLoading(prev => ({ ...prev, [id]: v }))

  const handleApprove = async (video) => {
    if (!confirm(`通过视频 "${video.title}"?`)) return
    setAction(video.id, true)
    try {
      await adminApi.reviewVideo(video.id, true)
      fetchVideos()
    } catch (err) {
      alert(err.response?.data?.message || '操作失败')
    } finally {
      setAction(video.id, false)
    }
  }

  const handleReject = async (video) => {
    if (!confirm(`拒绝视频 "${video.title}"?`)) return
    setAction(video.id, true)
    try {
      await adminApi.reviewVideo(video.id, false)
      fetchVideos()
    } catch (err) {
      alert(err.response?.data?.message || '操作失败')
    } finally {
      setAction(video.id, false)
    }
  }

  const handleDelete = async (video) => {
    if (!confirm(`确定删除视频 "${video.title}"? 将删除片库记录和关联播放文件，外部媒体目录内的原片和字幕会保留。`)) return
    setAction(`del-${video.id}`, true)
    try {
      await adminApi.deleteVideo(video.id)
      fetchVideos()
    } catch (err) {
      alert(err.response?.data?.message || '删除失败')
    } finally {
      setAction(`del-${video.id}`, false)
    }
  }

  return (
    <AdminLayout title="视频管理">
      <div className="flex items-center gap-3 mb-4">
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="px-3 py-1.5 bg-dark-800 border border-dark-700 rounded-lg text-sm"
        >
          <option value="">全部状态</option>
          <option value="ready">可播放</option>
          <option value="processing">读取中</option>
          <option value="pending">上传中</option>
          <option value="error">失败</option>
          <option value="rejected">已拒绝</option>
        </select>
        <span className="text-sm text-gray-500">共 {videos.length} 个</span>
      </div>

      <div className="bg-dark-800 rounded-xl border border-dark-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-dark-700/50 text-gray-400 text-xs uppercase">
            <tr>
              <th className="px-4 py-2.5 text-left">ID</th>
              <th className="px-4 py-2.5 text-left">标题</th>
              <th className="px-4 py-2.5 text-left">上传者</th>
              <th className="px-4 py-2.5 text-left">时长</th>
              <th className="px-4 py-2.5 text-left">状态</th>
              <th className="px-4 py-2.5 text-left">上传时间</th>
              <th className="px-4 py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-700">
            {videos.map(video => {
              const s = STATUS_LABELS[video.status] || STATUS_LABELS.pending
              return (
                <tr key={video.id} className="hover:bg-dark-700/30">
                  <td className="px-4 py-3 text-gray-500">{video.id}</td>
                  <td className="px-4 py-3 text-white font-medium">{video.title}</td>
                  <td className="px-4 py-3 text-gray-400 text-xs">{video.owner_name}</td>
                  <td className="px-4 py-3 text-gray-400 text-xs">
                    {video.duration ? `${Math.floor(video.duration / 60)}:${String(Math.floor(video.duration % 60)).padStart(2, '0')}` : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs ${s.color}`}>{s.label}</span>
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{video.created_at}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end items-center gap-1.5 text-xs">
                      {(video.status === 'pending' || video.status === 'processing') && (
                        <span className="text-gray-500 mr-1">处理中</span>
                      )}
                      {(video.status === 'rejected' || video.status === 'error') && (
                        <button
                          onClick={() => handleApprove(video)}
                          disabled={loading[video.id]}
                          className="px-2 py-0.5 bg-green-500/20 text-green-400 rounded disabled:opacity-50"
                        >
                          {loading[video.id] ? '...' : '通过'}
                        </button>
                      )}
                      {video.status === 'ready' && (
                        <button
                          onClick={() => handleReject(video)}
                          disabled={loading[video.id]}
                          className="px-2 py-0.5 bg-orange-500/20 text-orange-400 rounded disabled:opacity-50"
                        >
                          {loading[video.id] ? '...' : '拒绝'}
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(video)}
                        disabled={loading[`del-${video.id}`]}
                        className="px-2 py-0.5 bg-red-500/20 text-red-400 rounded disabled:opacity-50"
                      >
                        {loading[`del-${video.id}`] ? '...' : '删除'}
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {videos.length === 0 && (
          <div className="text-center text-gray-500 py-12">没有视频</div>
        )}
      </div>
    </AdminLayout>
  )
}
