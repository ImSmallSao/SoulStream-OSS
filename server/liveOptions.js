// Shared limits for the whole server, including speculative encoding.
function liveOptions(env) {
  function integer(key, fallback, min, max) {
    const raw = env[key]?.trim()
    if (!raw) return fallback
    const value = Number(raw)
    if (!/^\d+$/.test(raw) || value < min || value > max) {
      throw new Error(`${key} must be an integer from ${min} to ${max}`)
    }
    return value
  }
  return {
    capacity: integer('LIVE_MAX_WORKERS', 2, 1, 2),
    maxBytes: integer('LIVE_CACHE_MIB', 224, 32, 1024) * 1024 * 1024,
    prefetchSeconds: integer('LIVE_PREFETCH_SECONDS', 88, 0, 88)
  }
}

module.exports = liveOptions
