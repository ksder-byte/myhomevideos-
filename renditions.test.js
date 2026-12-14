import test from 'node:test'
import assert from 'node:assert/strict'
import {videoIndex,mediaKey} from './renditions.js'
import {targets} from './encode.js'

test('only smaller sizes for landscape and portrait',()=>{
  assert.deepEqual(targets(3840,2160),[360,480,720,1080])
  assert.deepEqual(targets(720,1280),[360,480])
  assert.deepEqual(targets(640,360),[])
})
test('variants stay out of feeds, media keys require a ready file and the current original',()=>{
  const source = {Key:'videos/test.mp4',ETag:'a',Size:500}
  const index = objects => videoIndex(objects,'videos/')
  const [{folder}] = index([source])
  const file = {Key:folder+'360.mp4',Size:100}
  const records = index([source,file,{Key:folder+'done.json',Size:10}])
  assert.equal(records.length,1)
  const [record] = records
  assert.ok(record.done)
  assert.deepEqual(record.item.qualities,[360])
  assert.equal(mediaKey(record,new URLSearchParams()),source.Key)
  assert.equal(mediaKey(record,new URLSearchParams('quality=360')),file.Key)
  assert.equal(mediaKey(record,new URLSearchParams('quality=720')),undefined)
  assert.equal(mediaKey(record,new URLSearchParams('quality=../other')),undefined)
  assert.deepEqual(index([{...source,ETag:'b'},file])[0].item.qualities,[])
})
