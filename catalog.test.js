import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog,recommend,matchesVideo,categoryGroups} from './catalog.js'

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

test('actor and category search, case insensitive ranking and separate namespaces', () => {
  const film = {key:'x',title:'Путь',album:'A',tags:[],actors:['Анна Ли'],category:'Драма'}
  assert.ok(matchesVideo(film,'@анна ли'))
  assert.ok(matchesVideo(film,'драм'))
  assert.ok(matchesVideo(film,'категория:драма'))
  assert.ok(!matchesVideo(film,'#драма'))
  for (const match of [{category:'драма'},{actors:['Анна ЛИ']}]) {
    const list = [{key:'a',album:'B',tags:['драма']},{key:'b',album:'C',...match},film]
    assert.equal(recommend(list,['x'])[0].key,'b')
  }
})

test('category tiles group mixed case, count all videos and choose a cover', () => {
  const cover = {category:'море',key:'trip',cover:true}
  assert.deepEqual(categoryGroups([{category:'Море'},cover,{category:'Дом'},{}]),[
    {key:'',name:'Все',count:4},
    {key:'дом',name:'Дом',count:1,cover:{category:'Дом'}},
    {key:'море',name:'Море',count:2,cover},
    {key:'*',name:'Без категории',count:1,cover:{}}
  ])
})
