import { useEffect, useState } from 'react'
import { adminApi } from '../../utils/api'
import AdminLayout from '../../components/Layout/AdminLayout'

export default function AdminSettings() {
  const [settings, setSettings] = useState({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    adminApi.getSettings()
      .then(res => {
        const flat = {}
        Object.entries(res.data.settings).forEach(([k, v]) => flat[k] = v.value)
        setSettings(flat)
      })
      .finally(() => setLoading(false))
  }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      await adminApi.updateSettings(settings)
      alert('设置已保存')
    } catch (err) {
      alert(err.response?.data?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <AdminLayout title="系统设置"><div className="text-center text-gray-500 py-12">加载中...</div></AdminLayout>

  return (
    <AdminLayout title="系统设置">
      <div className="max-w-2xl space-y-4">
        <div className="bg-dark-800 rounded-xl p-4 border border-dark-700">
          <h3 className="text-sm font-medium mb-3">注册设置</h3>
          <label className="flex items-center gap-3 mb-2">
            <input
              type="checkbox"
              checked={settings.allow_registration === '1'}
              onChange={(e) => setSettings({ ...settings, allow_registration: e.target.checked ? '1' : '0' })}
              className="w-4 h-4 accent-accent"
            />
            <div>
              <div className="text-sm">允许公开注册</div>
              <div className="text-xs text-gray-500">开启后用户无需邀请码即可注册</div>
            </div>
          </label>
        </div>

        <div className="bg-dark-800 rounded-xl p-4 border border-dark-700">
          <h3 className="text-sm font-medium mb-3">视频设置</h3>
          <label className="flex items-center gap-3 mb-3">
            <input
              type="checkbox"
              checked={settings.video_review_required === '1'}
              onChange={(e) => setSettings({ ...settings, video_review_required: e.target.checked ? '1' : '0' })}
              className="w-4 h-4 accent-accent"
            />
            <div>
              <div className="text-sm">视频需要审核</div>
              <div className="text-xs text-gray-500">开启后上传的视频需审核员通过才能观看</div>
            </div>
          </label>
          <div>
            <label className="block text-sm text-gray-400 mb-1.5">单文件最大体积 (MB)</label>
            <input
              type="number"
              min="100"
              max="10240"
              value={settings.max_upload_size_mb || '2048'}
              onChange={(e) => setSettings({ ...settings, max_upload_size_mb: e.target.value })}
              className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg"
            />
          </div>
        </div>

        <div className="bg-dark-800 rounded-xl p-4 border border-dark-700">
          <h3 className="text-sm font-medium mb-3">站点信息</h3>
          <div className="space-y-3">
            <div>
              <label className="block text-sm text-gray-400 mb-1.5">站点名称</label>
              <input
                type="text"
                value={settings.site_name || ''}
                onChange={(e) => setSettings({ ...settings, site_name: e.target.value })}
                className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm text-gray-400 mb-1.5">站点公告（可选）</label>
              <textarea
                value={settings.site_announcement || ''}
                onChange={(e) => setSettings({ ...settings, site_announcement: e.target.value })}
                className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg"
                rows={3}
              />
            </div>
          </div>
        </div>

        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full py-2.5 bg-accent hover:bg-accent-hover text-white font-medium rounded-lg disabled:opacity-50"
        >
          {saving ? '保存中...' : '保存设置'}
        </button>
      </div>
    </AdminLayout>
  )
}