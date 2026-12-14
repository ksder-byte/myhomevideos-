export function cdnBase(value) {
  if (!value?.trim()) return null
  const base = new URL(value.trim())
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
    throw new Error('CDN_BASE_URL must be an HTTPS URL without credentials, query or fragment')
  return base.href.replace(/\/+$/, '')
}

export function cdnUrl(base,key) {
  if (!base) return null
  const parts = key.split('/')
  if (parts.some(part => !part || part === '.' || part === '..')) return null
  return base + '/' + parts.map(encodeURIComponent).join('/')
}
