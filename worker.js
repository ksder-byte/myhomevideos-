import {queue,waiting} from './queue.js'
import {S3Client,paginateListObjectsV2,GetObjectCommand,PutObjectCommand} from '@aws-sdk/client-s3'
import {createReadStream,createWriteStream} from 'node:fs'
import {statfs,stat,mkdtemp,rm,unlink} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import {videoIndex} from './renditions.js'
import {inspect,targets,encode} from './encode.js'

const {S3_BUCKET:Bucket,S3_PREFIX:Prefix='',S3_ENDPOINT,S3_FORCE_PATH_STYLE} = process.env
if (!Bucket) throw new Error('Set S3_BUCKET')
const client = new S3Client({endpoint:S3_ENDPOINT || undefined,
  forcePathStyle:S3_FORCE_PATH_STYLE === 'true',requestChecksumCalculation:'WHEN_REQUIRED'})
async function space(bytes) {
  const {bavail,bsize} = await statfs(tmpdir())
  if (bavail*bsize < bytes+1024**3) throw new Error('Not enough temporary space')
}
async function processVideo({source,item,folder}) {
  control.set(folder,'Загрузка')
  await space(source.Size)
  const dir = await mkdtemp(join(tmpdir(),'mhv-'))
  try {
    const file = join(dir,'source')
    const download = await client.send(new GetObjectCommand({Bucket,Key:item.key,IfMatch:source.ETag}))
    await pipeline(download.Body,createWriteStream(file))
    const {width,height,duration} = await inspect(file)
    const levels = targets(width,height)
    for (const level of levels) {
      if (item.qualities.includes(level)) continue
      await space(duration*({360:1,480:1.6,720:3,1080:6}[level])*125000)
      console.log('Encoding',item.key,level+'p')
      const out = join(dir,level+'.mp4')
      control.set(folder,level+'p')
      await encode(file,out,level)
      const check = await inspect(out)
      if (Math.min(check.width,check.height)!==level || Math.abs(check.duration-duration)>Math.max(2,duration*0.02))
        throw new Error('Output validation failed')
      const {size} = await stat(out)
      await client.send(new PutObjectCommand({Bucket,Key:folder+level+'.mp4',Body:createReadStream(out),
        ContentType:'video/mp4',ContentLength:size}))
      await unlink(out)
      console.log('Uploaded',item.key,level+'p')
    }
    await client.send(new PutObjectCommand({Bucket,Key:folder+'done.json',
      Body:JSON.stringify({levels}),ContentType:'application/json'}))
  } finally { await rm(dir,{recursive:true,force:true}) }
}

const control = queue(process.env.QUEUE_DB || ':memory:')
control.reset()
control.beat()
setInterval(()=>control.beat(),15000).unref()
async function scan() {
  if (control.read().paused) return
  const objects = []
  for await (const page of paginateListObjectsV2({client},{Bucket,Prefix})) objects.push(...(page.Contents || []))
  const records = videoIndex(objects,Prefix)
  while (!control.read().paused) {
    const [record] = waiting(records,control.jobs())
    if (!record) break
    try {
      await processVideo(record)
      record.done = true
      control.done(record.folder)
    } catch (e) {
      control.set(record.folder,'Ошибка',Date.now()+3600000)
      console.error('Retry in one hour',record.item.key,e.code || e.name,e.message.split('\n')[0])
    }
  }
}

console.log('Transcoder ready')
do {
  try { await scan() }
  catch (e) { console.error('S3 scan failed',e.name,e.$metadata?.httpStatusCode) }
  if (process.argv.includes('--once')) break
  await wait(control.read().paused ? 3000 : 60000)
} while (true)
