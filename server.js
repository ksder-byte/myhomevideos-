import {recommendations} from './recommendations.js'
import {comments} from './comments.js'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {createHash, timingSafeEqual} from 'node:crypto'
import {S3Client, paginateListObjectsV2, GetObjectCommand} from '@aws-sdk/client-s3'
import {getSignedUrl} from '@aws-sdk/s3-request-presigner'
import {catalog} from './catalog.js'

const {HOST='127.0.0.1', PORT=3000, SITE_PASSWORD, S3_BUCKET:Bucket,
  S3_ENDPOINT, S3_FORCE_PATH_STYLE, S3_PREFIX:Prefix=''} = process.env
if (!['localhost','127.0.0.1','::1'].includes(HOST) && !SITE_PASSWORD)
  throw new Error('Для внешнего доступа задайте SITE_PASSWORD')
const client = new S3Client({endpoint:S3_ENDPOINT || undefined,
  forcePathStyle:S3_FORCE_PATH_STYLE === 'true'})
const files = new Map([['/', 'index.html'], ['/catalog.js','catalog.js'], ['/app.js','app.js']])
files.set('/covers.js','covers.js')
files.set('/preview.js','preview.js')
files.set('/theme.css','theme.css')
files.set('/admin','admin.html')
files.set('/discussion.js','discussion.js')
const digest = value => createHash('sha256').update(value).digest()
const auth = digest('Basic ' + Buffer.from('home:' + SITE_PASSWORD).toString('base64'))

let pending, expires = 0
async function list() {
  const objects = []
  for await (const page of paginateListObjectsV2({client}, {Bucket, Prefix}))
    objects.push(...(page.Contents || []))
  const items = catalog(objects, Prefix)
  return {items, byKey:new Map(items.map(item => [item.key,item]))}
}
function library() {
  if (!pending || Date.now() >= expires) {
    expires = Infinity
    pending = list().finally(() => { expires = Date.now()+60000 })
      .catch(error => { pending = null; throw error })
  }
  return pending
}

const handleComments = comments(process.env.COMMENTS_DB || 'comments.sqlite',process.env.ADMIN_PASSWORD,library)
async function feed() {
  const {items} = await library()
  const metadata = handleComments.metadata?.() || new Map()
  return items.map(item => ({...item,tags:[],actors:[],category:null,...metadata.get(item.key),cover:!!item.cover}))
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
    if (SITE_PASSWORD && !timingSafeEqual(auth,digest(req.headers.authorization || ''))) {
      res.setHeader('WWW-Authenticate','Basic realm="MyHomeVideo"')
      return send(401,'Требуется вход')
    }
    const urlObject = new URL(req.url,'http://localhost')
    const {pathname,searchParams} = urlObject
    if (pathname === '/api/admin/session' || pathname === '/api/comments' || pathname === '/api/moderation')
      return await handleComments(req,urlObject,send,res)
    if (files.has(pathname)) return send(200,await readFile(new URL(files.get(pathname),import.meta.url)),
      pathname === '/theme.css' ? 'text/css' : files.get(pathname).endsWith('.html') ? 'text/html' : 'text/javascript')
    if (!Bucket && pathname === '/api/recommendations')
      return send(503,JSON.stringify({error:'Укажите S3_BUCKET в .env и перезапустите сервер.'}),'application/json')
    if (!Bucket) return send(503,'Укажите S3_BUCKET в .env и перезапустите сервер.')
    if (pathname === '/api/recommendations')
      return await recommendations(req,searchParams,send,feed)
    if (pathname === '/api/feed')
      return send(200,JSON.stringify(await feed()),'application/json')
    if (pathname === '/media') {
      const item = (await library()).byKey.get(searchParams.get('key'))
      const Key = searchParams.has('cover') ? item?.cover : item?.key
      if (Key) {
        const url = await getSignedUrl(client,new GetObjectCommand({Bucket,Key}),{expiresIn:14400})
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
