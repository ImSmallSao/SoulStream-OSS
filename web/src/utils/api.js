import axios from 'axios'
import { useAuthStore } from '../stores/authStore'
import { withBase } from './path'

const api = axios.create({
  baseURL: withBase('api'),
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      useAuthStore.getState().logout()
      window.location.href = withBase('#/login')
    }
    return Promise.reject(error)
  }
)

export default api

export const authApi = {
  register: (data) => api.post('/auth/register', data),
  registerWithInvite: (data) => api.post('/auth/register-with-invite', data),
  validateInvite: (code) => api.get(`/auth/invite/${code}`),
  login: (data) => api.post('/auth/login', data),
  me: () => api.get('/auth/me'),
  changePassword: (data) => api.post('/auth/change-password', data),
}

export const videoApi = {
  list: (params) => api.get('/videos', { params }),
  get: (id) => api.get(`/videos/${id}`),
  create: (data) => api.post('/videos', data),
  uploadChunk: (id, formData) => api.post(`/videos/${id}/chunk`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  finalize: (id, data) => api.post(`/videos/${id}/finalize`, data),
  delete: (id) => api.delete(`/videos/${id}`),
  moveToFolder: (id, folderId) => api.put(`/videos/${id}/folder`, { folderId }),
  // 文件夹管理
  listFolders: () => api.get('/videos/folders'),
  createFolder: (name) => api.post('/videos/folders', { name }),
  renameFolder: (id, name) => api.put(`/videos/folders/${id}`, { name }),
  deleteFolder: (id) => api.delete(`/videos/folders/${id}`),
  purgeTrash: (folders,videos) => api.post('/videos/folders/purge', {folders,videos}),
  restoreVideo: id => api.post(`/videos/${id}/restore`),
  restoreFolder: (id) => api.post(`/videos/folders/${id}/restore`),
  // 服务器文件扫描导入
  listServerFiles: (path) => api.get('/videos/server-files', { params: { path } }),
  scanServerFolder: (data) => api.post('/videos/scan', data),
}

export const roomApi = {
  list: (params) => api.get('/rooms', { params }),
  get: (id) => api.get(`/rooms/${id}`),
  create: (data) => api.post('/rooms', data),
  join: (id, password) => api.post(`/rooms/${id}/join`, { password }),
  leave: (id) => api.post(`/rooms/${id}/leave`),
  delete: (id) => api.delete(`/rooms/${id}`),
}

export const adminApi = {
  stats: () => api.get('/admin/stats'),
  listUsers: (params) => api.get('/admin/users', { params }),
  createUser: (data) => api.post('/admin/users', data),
  changeUserRole: (id, role) => api.put(`/admin/users/${id}/role`, { role }),
  resetUserPassword: (id, newPassword) => api.post(`/admin/users/${id}/reset-password`, { newPassword }),
  banUser: (id, data) => api.post(`/admin/users/${id}/ban`, data),
  deleteUser: (id) => api.delete(`/admin/users/${id}`),
  listInvites: () => api.get('/admin/invites'),
  createInvite: (data) => api.post('/admin/invites', data),
  deleteInvite: (id) => api.delete(`/admin/invites/${id}`),
  listAllVideos: (params) => api.get('/admin/videos', { params }),
  reviewVideo: (id, approved) => api.post(`/admin/videos/${id}/review`, { approved }),
  deleteVideo: (id) => api.delete(`/admin/videos/${id}`),
  listAllRooms: () => api.get('/admin/rooms'),
  closeRoom: (id) => api.delete(`/admin/rooms/${id}`),
  getSettings: () => api.get('/admin/settings'),
  updateSettings: (settings) => api.put('/admin/settings', { settings }),
  listAuditLogs: (params) => api.get('/admin/audit-logs', { params }),
}
