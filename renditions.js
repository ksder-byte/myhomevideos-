import {createHash} from 'node:crypto'
import {catalog} from './catalog.js'

export const heights = [360,480,720,1080]
export function directory(prefix) {
  return prefix + (prefix && !prefix.endsWith('/') ? '/' : '') + '.mhv-renditions/'
}

// Replacing an original invalidates its previous renditions, even at the same key.
export function videoIndex(objects,prefix) {
  const root = directory(prefix)
  const originals = objects.filter(o => o.Key && !o.Key.startsWith(root))
  const sources = new Map(originals.map(o => [o.Key,o]))
  const ready = new Set(objects.filter(o => o.Size && o.Key?.startsWith(root)).map(o => o.Key))
  return catalog(originals,prefix).map(item => {
    const source = sources.get(item.key)
    const id = createHash('sha256').update(JSON.stringify([item.key,source.ETag,source.Size,item.date])).digest('hex')
    const folder = root + id + '/'
    const qualities = heights.filter(h => ready.has(folder+h+'.mp4'))
    return {item:{...item,qualities},folder,source,done:ready.has(folder+'done.json')}
  })
}

export function mediaKey(record,params) {
  if (!record) return
  if (params.has('cover')) return record.item.cover
  if (!params.has('quality')) return record.item.key
  const quality = params.get('quality')
  if (record.item.qualities.some(h => String(h) === quality)) return record.folder+quality+'.mp4'
}
