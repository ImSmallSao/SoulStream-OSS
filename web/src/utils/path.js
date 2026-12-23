const BASE_URL = new URL('.',document.baseURI).pathname

export function withBase(path) {
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  const base = BASE_URL.endsWith('/') ? BASE_URL.slice(0, -1) : BASE_URL
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  return base ? `${base}${cleanPath}` : cleanPath
}

export function apiUrl(path) {
  return withBase(`api/${path}`).replace(/\/+/g, '/')
}

export function socketPath() {
  return withBase('socket.io/')
}
