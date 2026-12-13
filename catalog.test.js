import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog,recommend} from './catalog.js'

const items = catalog([
  'v/Море/За_городом.MP4','v/Море/За_городом.webp','v/Море/Закат.webm',
  'v/Дом/Утро.mp4','outside.mp4','v/text.txt','v/empty.mp4'
].map((Key,i) => ({Key,Size:i===6?0:10,LastModified:new Date(i)})), 'v/')

test('prefix, formats, cover and date order', () => {
  assert.equal(items.length,3)
  assert.equal(items[0].title,'Утро')
  assert.equal(items[2].title,'За городом')
  assert.equal(items[2].cover,'v/Море/За_городом.webp')
})
test('newest first on first visit', () => {
  assert.deepEqual(recommend(items,[]),items)
})
test('prefer unwatched videos from recently watched albums', () => {
  assert.deepEqual(recommend(items,[items[2].key]),[items[1],items[0],items[2]])
})

test('shared tags can outrank a newer video', () => {
  const tagged = items.map((item,i) => ({...item,album:String(i),tags:i?['travel']:[]}))
  assert.deepEqual(recommend(tagged,[tagged[2].key]),[tagged[1],tagged[0],tagged[2]])
})
