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

export function interest(signal) {
  if (!signal) return 1
  return Math.max(-1.5, Math.min(3,2*signal.fraction +
    0.45*Math.min(signal.replays,3) - 0.85*Math.min(signal.skips,2)))
}

export function mixFresh(ranked,seen,impressions=new Map()) {
  // Reserve three evenly spaced slots per 20, without repeating a key.
  if (ranked.length < 7) return ranked
  const pool = ranked.filter(item => !seen.has(item.key) && !item.reaction)
    .sort((a,b) => (b.date||0)-(a.date||0))
  const quota = Math.round(pool.length*0.15)
  if (!quota) return ranked
  const fresh = pool.slice(0,Math.ceil(pool.length*0.3))
    .sort((a,b) => (impressions.get(a.key)||0)-(impressions.get(b.key)||0))
    .slice(0,quota)
  const reserved = new Set(fresh.map(item=>item.key))
  const rest = ranked.filter(item=>!reserved.has(item.key))
  const result = []
  let i = 0, j = 0
  while (result.length < ranked.length) {
    const slot = Math.min(pool.length-1,Math.floor((j+0.5)/0.15))
    result.push(j<fresh.length && (result.length>=slot || i===rest.length) ? fresh[j++] : rest[i++])
  }
  return result
}

export function recommend(items, history, options={}) {
  const {signals=new Map(),ignored=new Set(),impressions=new Map(),remoteOrder} = options
  const tags = new Map(), albums = new Map()
  const seen = new Map(history.map((key,i) => [key,i]))
  for (const item of items) {
    const index = seen.get(item.key)
    const weight = ignored.has(item.key) ? -1.5 : item.reaction === -1 ? -2 :
      item.reaction === 1 ? 2 : index === undefined ? 0 :
      interest(signals.get(item.key))/Math.sqrt(index+1)
    if (!weight) continue
    for (const tag of features(item)) tags.set(tag,(tags.get(tag) || 0)+weight)
    albums.set(item.album,(albums.get(item.album) || 0)+weight)
  }
  const eligible = items.filter(item=>!ignored.has(item.key))
  const fatigue = item => Math.min(6,impressions.get(item.key)||0)
  const popular = item => (1+(item.views || 0))*(1+0.4*approval(item))/(1+fatigue(item))
  if (!albums.size && !items.some(i=>seen.has(i.key)))
    return mixFresh(eligible.sort((a,b) =>
      popular(b)-popular(a) || (b.date || 0)-(a.date || 0)),seen,impressions)
  function score(item,index) {
    const matches = features(item).map(tag => tags.get(tag) || 0)
    const affinity = Math.max(0,...matches)+Math.min(0,...matches)
    const remote = remoteOrder?.get(item.key)
    const boost = (item.peerBoost||0) + (remote===undefined ? 0 : 0.5/(remote+1))
    return boost - 1.4*fatigue(item) + 2*affinity + (albums.get(item.album) || 0) + 1/(index+1) + approval(item)
  }
  const ranked = eligible.map((item,i) => ({item,rank:score(item,i),
    group:item.reaction === -1 ? 2 : seen.has(item.key) || item.reaction === 1 ? 1 : 0}))
    .sort((a,b) => a.group-b.group || b.rank-a.rank).map(x => x.item)
  return mixFresh(ranked,seen,impressions)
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

// Merge played ranges, including overlaps across quality switches.
export function mergePlayed(previous,played) {
  const ranges = previous.slice()
  for (let i=0;i<played.length;i++) ranges.push([played.start(i),played.end(i)])
  ranges.sort((a,b)=>a[0]-b[0])
  const result = []
  for (const [from,to] of ranges) {
    const last = result.at(-1)
    if (last && last[1]>=from) last[1] = Math.max(last[1],to)
    else result.push([from,to])
  }
  return result
}

export function outcome(previous,ranges,duration,finished) {
  const seconds = ranges.reduce((sum,[a,b])=>sum+b-a,0)
  if (!Number.isFinite(duration) || duration<=0 || seconds<=0) return previous
  const fraction = Math.min(1,seconds/duration)
  const skip = finished && seconds<8 && fraction<0.15
  const meaningful = fraction>=0.5 || seconds>=30
  const plays = (previous?.plays || 0) + Number(meaningful)
  return {
    fraction:Math.max(previous?.fraction || 0,fraction),
    plays, replays:Math.max(0,plays-1),
    skips:Math.max(0,Math.min(2,(previous?.skips||0)+Number(skip)-Number(meaningful)))
  }
}
