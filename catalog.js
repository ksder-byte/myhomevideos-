export function catalog(objects, prefix) {
  const covers = new Map()
  const items = []
  for (const {Key: key, LastModified, Size} of objects) {
    if (!key?.startsWith(prefix) || !Size) continue
    const stem = key.replace(/\.[^.\/]+$/, '')
    if (/\.(jpe?g|webp|png)$/i.test(key)) covers.set(stem, key)
    if (!/\.(mp4|webm|m4v)$/i.test(key)) continue
    const parts = stem.slice(prefix.length).split('/')
    const title = parts.pop().replaceAll('_', ' ') || 'Без названия'
    items.push({key, stem, title, album: parts[0] || 'Общее', date: +LastModified || 0})
  }
  return items.map(({stem,...item}) => ({...item, cover: covers.get(stem)}))
    .sort((a,b) => b.date - a.date)
}

export function recommend(items, history) {
  const tags = new Map()
  const weights = new Map()
  for (const item of items) {
    const index = history.indexOf(item.key)
    if (index >= 0) for (const tag of item.tags || [])
      tags.set(tag,(tags.get(tag) || 0) + 1/(index+1))
    if (index >= 0) weights.set(item.album, (weights.get(item.album) || 0) + 1/(index+1))
  }
  const score = (item, index) => (history.includes(item.key) ? -100 : 0)
    + 2 * Math.max(0,...(item.tags || []).map(tag => tags.get(tag) || 0))
    + (weights.get(item.album) || 0) + 1/(index+1)
  return items.map((item,i) => ({item, rank: score(item,i)}))
    .sort((a,b) => b.rank - a.rank).map(x => x.item)
}
