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

function approval(item) {
  const likes = item.likes || 0, dislikes = item.dislikes || 0
  return (likes-dislikes)/(likes+dislikes+5)
}

export function recommend(items, history) {
  const tags = new Map(), albums = new Map()
  const seen = new Map(history.map((key,i) => [key,i]))
  for (const item of items) {
    const index = seen.get(item.key)
    // An explicit dislike overrides the positive signal of watching.
    const weight = item.reaction === -1 ? -2 : item.reaction === 1 ? 2 :
      index === undefined ? 0 : 1/(index+1)
    if (!weight) continue
    for (const tag of features(item)) tags.set(tag,(tags.get(tag) || 0)+weight)
    albums.set(item.album,(albums.get(item.album) || 0)+weight)
  }
  const popular = item => (1+(item.views || 0))*(1+0.4*approval(item))
  if (!albums.size) return [...items].sort((a,b) =>
    popular(b)-popular(a) || (b.date || 0)-(a.date || 0))
  function score(item,index) {
    const matches = features(item).map(tag => tags.get(tag) || 0)
    const affinity = Math.max(0,...matches)+Math.min(0,...matches)
    return 2*affinity + (albums.get(item.album) || 0) + 1/(index+1) + approval(item)
  }
  return items.map((item,i) => ({item,rank:score(item,i),
    group:item.reaction === -1 ? 2 : seen.has(item.key) || item.reaction === 1 ? 1 : 0}))
    .sort((a,b) => a.group-b.group || b.rank-a.rank).map(x => x.item)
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
