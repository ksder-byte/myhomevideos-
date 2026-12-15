import {metrics} from './metrics.js'
import {queue} from './queue.js'
import {reactions} from './reactions.js'
import {viewCounter} from './views.js'
import {cdnBase,cdnUrl} from './cdn.js'
import {recommendations} from './recommendations.js'
import {comments} from './comments.js'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {S3Client, paginateListObjectsV2, GetObjectCommand} from '@aws-sdk/client-s3'
import {getSignedUrl} from '@aws-sdk/s3-request-presigner'
import {videoIndex,mediaKey,directory} from './renditions.js'

const cdn = cdnBase(process.env.CDN_BASE_URL)
const {HOST='127.0.0.1', PORT=3000, S3_BUCKET:Bucket,
  S3_ENDPOINT, S3_FORCE_PATH_STYLE, S3_PREFIX:Prefix=''} = process.env
const client = new S3Client({endpoint:S3_ENDPOINT || undefined,
  forcePathStyle:S3_FORCE_PATH_STYLE === 'true'})
const files = new Map([['/', 'index.html'], ['/catalog.js','catalog.js'], ['/app.js','app.js']])
files.set('/watch','index.html')
files.set('/covers.js','covers.js')
files.set('/timeline.js','timeline.js')
files.set('/preview.js','preview.js')
files.set('/theme.css','theme.css')
files.set('/dashboard.js','dashboard.js')
files.set('/admin','admin.html')
files.set('/discussion.js','discussion.js')

let pending, expires = 0
async function list() {
  const objects = []
  for await (const page of paginateListObjectsV2({client}, {Bucket, Prefix}))
    objects.push(...(page.Contents || []))
  const records = videoIndex(objects,Prefix)
  const items = records.map(record => record.item)
  const storage = {objects:objects.length,bytes:0,originals:0,copies:0}
  const root = directory(Prefix)
  for (const obj of objects) {
    storage.bytes += obj.Size || 0
    if (obj.Key?.startsWith(root)) storage.copies += obj.Size || 0
  }
  for (const row of records) storage.originals += row.source.Size || 0
  return {items,storage, byKey:new Map(items.map(item => [item.key,item])),
    records:new Map(records.map(record => [record.item.key,record]))}
}
function library() {
  if (!pending || Date.now() >= expires) {
    expires = Infinity
    pending = list().finally(() => { expires = Date.now()+60000 })
      .catch(error => { pending = null; throw error })
  }
  return pending
}

const views = viewCounter(process.env.COMMENTS_DB || 'comments.sqlite',library)
const handleComments = comments(process.env.COMMENTS_DB || 'comments.sqlite',process.env.ADMIN_PASSWORD,library,dashboard)
const votes = reactions(process.env.COMMENTS_DB || 'comments.sqlite',library)
const stats = metrics(process.env.COMMENTS_DB || 'comments.sqlite')
const control = queue(process.env.QUEUE_DB)
async function dashboard(data,reply) {
  const {records,storage} = await library()
  if (data) {
    if (!control) return reply(409,'Не подключена общая очередь')
    const record = records.get(data.key)
    if (!control.command(data.command,record && !record.done ? record.folder : null))
      return reply(400,'Недоступное действие')
    return reply(200,'Команда принята')
  }
  const jobs = control?.jobs()
  const pending = []
  for (const [key,r] of records) if (!r.done) {
    const job = jobs?.get(r.folder)
    pending.push({key,qualities:r.item.qualities,stage:job?.stage,skip:job?.skip,
      priority:job?.priority||0,retry:job?.retry||0})
  }
  pending.sort((a,b)=>Number(!!a.skip)-Number(!!b.skip) || b.priority-a.priority)
  return reply(200,{...stats.report(),storage,cdn:!!cdn,queue:control?.read(),pending})
}
async function feed(req) {
  const ratings = votes.ratings(req)
  const {items} = await library()
  const counts = views.counts()
  const metadata = handleComments.metadata?.() || new Map()
  return items.map(item => ({...item,likes:0,dislikes:0,reaction:0,...ratings.get(item.key),views:counts.get(item.key) || 0,tags:[],actors:[],category:null,...metadata.get(item.key),cover:!!item.cover}))
}

createServer(async (req,res) => {
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src https: http:; img-src https: http:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'; script-src 'self'")
  const send = (status,body,type='text/plain') => {
    res.writeHead(status, {'Content-Type':type+'; charset=utf-8'})
    res.end(body)
  }
  try {
    const urlObject = new URL(req.url,'http://localhost')
    const {pathname,searchParams} = urlObject
    if (pathname === '/api/admin/session' || pathname === '/api/comments' || pathname === '/api/moderation')
      return await handleComments(req,urlObject,send,res)
    if (files.has(pathname)) return send(200,await readFile(new URL(files.get(pathname),import.meta.url)),
      pathname === '/theme.css' ? 'text/css' : files.get(pathname).endsWith('.html') ? 'text/html' : 'text/javascript')
    if (!Bucket && pathname === '/api/recommendations')
      return send(503,JSON.stringify({error:'Укажите S3_BUCKET в .env и перезапустите сервер.'}),'application/json')
    if (!Bucket) return send(503,'Укажите S3_BUCKET в .env и перезапустите сервер.')
    if (pathname === '/api/pulse') return stats.pulse(req,res,send)
    if (pathname === '/api/reactions') return await votes.vote(req,res,searchParams,send)
    if (pathname === '/api/trends') {
      const days = Number(searchParams.get('days') ?? 7)
      if (![1,7,30].includes(days)) return send(400,'Допустимые периоды 1, 7 и 30 дней')
      const {byKey} = await library()
      return send(200,JSON.stringify(views.trends(days).filter(row => byKey.has(row.key))),'application/json')
    }
    if (pathname === '/api/views/moments') return await views.moments(req,searchParams,send)
    if (pathname === '/api/views') return await views.record(req,res,searchParams,send)
    if (pathname === '/api/recommendations')
      return await recommendations(req,searchParams,send,() => feed(req))
    if (pathname === '/api/feed')
      return send(200,JSON.stringify(await feed(req)),'application/json')
    if (pathname === '/api/qualities') {
      const item = (await library()).byKey.get(searchParams.get('key'))
      return item ? send(200,JSON.stringify(item.qualities),'application/json') : send(404,'Видео не найдено')
    }
    if (pathname === '/media') {
      const record = (await library()).records.get(searchParams.get('key'))
      const Key = mediaKey(record,searchParams)
      if (Key) {
        const url = cdnUrl(cdn,Key) || await getSignedUrl(client,new GetObjectCommand({Bucket,Key}),{expiresIn:14400})
        stats.redirect(cdn)
        res.writeHead(307,{Location:url})
        return res.end()
      }
    }
    send(404,'Не найдено')
  } catch (error) {
    console.error(error.name, error.$metadata?.httpStatusCode)
    send(502,'Ошибка сервера. Проверьте доступ к S3 и базе комментариев.')
  }
}).listen(Number(PORT),HOST,() => console.log('MyHomeVideo',HOST,PORT))
