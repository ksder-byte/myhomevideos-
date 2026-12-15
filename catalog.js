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

function features(item) {
  const values = (item.tags || []).map(tag => 'tag:'+tag)
  for (const actor of item.actors || []) values.push('actor:'+actor.toLowerCase())
  if (item.category) values.push('category:'+item.category.toLowerCase())
  return values
}

export function matchesVideo(item,query) {
  const actors = item.actors || []
  const category = item.category || ''
  if (query.startsWith('@')) return actors.some(name => name.toLowerCase() === query.slice(1))
  if (query.startsWith('#')) return item.tags.includes(query.slice(1))
  if (query.startsWith('категория:')) return category.toLowerCase() === query.slice(10).trim()
  return [item.title,item.album,category,...actors,...item.tags].some(value => value.toLowerCase().includes(query))
}

export function recommend(items, history) {
  const tags = new Map()
  const weights = new Map()
  for (const item of items) {
    const index = history.indexOf(item.key)
    if (index >= 0) for (const tag of features(item))
      tags.set(tag,(tags.get(tag) || 0) + 1/(index+1))
    if (index >= 0) weights.set(item.album, (weights.get(item.album) || 0) + 1/(index+1))
  }
  if (!weights.size) return [...items].sort((a,b) =>
    (b.views || 0) - (a.views || 0) || (b.date || 0) - (a.date || 0))
  const score = (item, index) => (history.includes(item.key) ? -100 : 0)
    + 2 * Math.max(0,...features(item).map(tag => tags.get(tag) || 0))
    + (weights.get(item.album) || 0) + 1/(index+1)
  return items.map((item,i) => ({item, rank: score(item,i)}))
    .sort((a,b) => b.rank - a.rank).map(x => x.item)
}

export function categoryGroups(items) {
  const groups = new Map()
  for (const item of items) {
    const key = item.category?.toLowerCase() || '*'
    if (!groups.has(key)) groups.set(key,{key,name:item.category || 'Без категории',count:0})
    const group = groups.get(key)
    group.count++
    if (!group.cover || (item.cover && !group.cover.cover)) group.cover = item
  }
  const ordered = [...groups.values()].sort((a,b) =>
    a.key === '*' ? 1 : b.key === '*' ? -1 : a.name.localeCompare(b.name,'ru'))
  return [{key:'',name:'Все',count:items.length},...ordered]
}
