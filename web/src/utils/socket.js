import { io } from 'socket.io-client'
import { useAuthStore } from '../stores/authStore'
import { socketPath } from './path'

let socket = null
let currentToken = null

export function getSocket() {
  const token = useAuthStore.getState().token

  // token 变化时重新创建 socket
  if (socket && token !== currentToken) {
    socket.disconnect()
    socket = null
  }

  if (!socket) {
    currentToken = token
    socket = io('/', {
      path: socketPath(),
      transports: ['websocket', 'polling'],
      auth: { token },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    })
  }
  return socket
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect()
    socket = null
    currentToken = null
  }
}

export function reconnectSocket() {
  disconnectSocket()
  return getSocket()
}
