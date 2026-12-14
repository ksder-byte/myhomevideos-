import {S3Client,paginateListObjectsV2} from '@aws-sdk/client-s3'
import {videoIndex} from './renditions.js'
import {cdnBase,cdnUrl} from './cdn.js'

async function check() {
  const {S3_BUCKET:Bucket,S3_PREFIX:Prefix='',S3_ENDPOINT,S3_FORCE_PATH_STYLE} = process.env
  const base = cdnBase(process.env.CDN_BASE_URL)
  if (!base || !Bucket) throw new Error('Set CDN_BASE_URL and S3_BUCKET')
  const client = new S3Client({endpoint:S3_ENDPOINT || undefined,forcePathStyle:S3_FORCE_PATH_STYLE==='true'})
  const objects = []
  for await (const page of paginateListObjectsV2({client},{Bucket,Prefix})) objects.push(...(page.Contents || []))
  const records = videoIndex(objects,Prefix)
  if (!records.length) throw new Error('No videos found')
  const tests = [['original',records[0].item.key]]
  const variant = records.find(r=>r.item.qualities.length)
  if (variant) tests.push(['rendition',variant.folder+variant.item.qualities[0]+'.mp4'])
  const cover = records.find(r=>r.item.cover)
  if (cover) tests.push(['cover',cover.item.cover])
  for (const [type,key] of tests) {
    const url = cdnUrl(base,key)
    if (!url) throw new Error('Unsupported key path')
    const response = await fetch(url,{headers:{Range:'bytes=0-1'},signal:AbortSignal.timeout(20000),redirect:'manual'})
    const range = response.headers.get('content-range')
    const mime = response.headers.get('content-type') || ''
    const size = objects.find(o=>o.Key===key).Size
    await response.body?.cancel()
    const ok = response.status===206 && range==='bytes 0-1/'+size && !/text\/html|application\/json/i.test(mime)
    console.log(type,response.status,range,mime,ok?'OK':'CHECK CDN')
    if (!ok) process.exitCode = 1
  }
}
check().catch(error=>{ console.error(error.name,error.message); process.exitCode=1 })
