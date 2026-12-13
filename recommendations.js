import {recommend} from './catalog.js'

export async function recommendations(req, params, send, feed) {
  const reply = (code, data) => send(code, JSON.stringify(data), 'application/json')
  const error = (code, message) => reply(code, {error:message})
  if (!['GET','POST'].includes(req.method)) return error(405,'Используйте GET или POST')
  const limit = Number(params.get('limit') ?? 24)
  const offset = Number(params.get('offset') ?? 0)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isSafeInteger(offset) || offset < 0)
    return error(400,'limit от 1 до 100, offset от 0')
  const video = params.get('video')
  let history = []
  if (req.method === 'POST') {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return error(415,'Требуется application/json')
    const chunks = []
    let size = 0
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size += chunk.length
      if (size > 131072) {
        req.resume()
        return error(413,'Тело запроса превышает 128 КиБ')
      }
      chunks.push(chunk)
    }
    try {
      history = JSON.parse(Buffer.concat(chunks).toString())?.history
    } catch { return error(400,'Некорректный JSON') }
    if (!Array.isArray(history) || history.length > 100 ||
        history.some(key => typeof key !== 'string' || !key || Buffer.byteLength(key) > 1024))
      return error(400,'history должен содержать до 100 ключей видео')
  }
  let items
  try { items = await feed() }
  catch { return error(502,'Каталог временно недоступен') }
  const known = new Set(items.map(item => item.key))
  if (video !== null && !known.has(video)) return error(404,'Видео не найдено')
  const seeds = [...new Set([video,...history].filter(key => known.has(key)))]
  const ranked = seeds.length ? recommend(items,seeds).filter(item => item.key !== video) : items
  const page = ranked.slice(offset,offset+limit)
  const end = offset + page.length
  return reply(200,{items:page,total:ranked.length,nextOffset:end < ranked.length ? end : null})
}
