import test from 'node:test'
import assert from 'node:assert/strict'
import {reactions} from './reactions.js'
import {recommend} from './catalog.js'

test('one vote per browser and video, replace and remove, isolate personal choices',async()=>{
  const api = reactions(':memory:',async()=>({byKey:new Map([['film',1]])}))
  const a = {method:'POST',headers:{host:'example.org','x-mhv':'1'}}
  const b = {method:'POST',headers:{...a.headers}}
  async function send(req,value,status=200,key='film') {
    const res = {setHeader(name,value){
      assert.match(value,/HttpOnly.*Secure/)
      req.headers.cookie = value.split(';')[0]
    }}
    return api.vote(req,res,new URLSearchParams({key,value}),(code,json)=>{
      assert.equal(code,status)
      return JSON.parse(json)
    })
  }
  await send(a,2,400)
  await send(a,1,404,'missing')
  await send({...a,headers:{...a.headers,'sec-fetch-site':'cross-site'}},1,403)
  await send(a,1)
  assert.deepEqual(await send(a,1),{likes:1,dislikes:0,reaction:1})
  assert.deepEqual(await send(b,-1),{likes:1,dislikes:1,reaction:-1})
  assert.equal(api.ratings(a).get('film').reaction,1)
  assert.equal(api.ratings(b).get('film').reaction,-1)
  assert.equal(api.ratings({headers:{}}).get('film').reaction,0)
  assert.deepEqual(await send(a,-1),{likes:0,dislikes:2,reaction:-1})
  assert.deepEqual(await send(b,0),{likes:0,dislikes:1,reaction:0})
  assert.deepEqual(await send(a,0),{likes:0,dislikes:0,reaction:0})
})

test('personal votes influence similar videos and general votes adjust popularity',()=>{
  const items = ['neutral','related','rated'].map(key=>({key,album:key,views:10,tags:key==='neutral'?[]:['travel']}))
  items[1].likes = 2
  items[0].dislikes = 2
  assert.deepEqual(recommend(items,[]).map(i=>i.key),['related','rated','neutral'])
  items[2].reaction = 1
  assert.equal(recommend(items,[])[0].key,'related')
  items[2].reaction = -1
  assert.deepEqual(recommend(items,['rated']).map(i=>i.key),['neutral','related','rated'])
})

test('peer support requires two shared likes with each of two viewers',async()=>{
  const api = reactions(':memory:',async()=>({byKey:new Map(['x','y','z'].map(k=>[k,1]))}))
  async function like(keys) {
    const req = {method:'POST',headers:{host:'example.org','x-mhv':'1'}}
    const res = {setHeader(name,value){req.headers.cookie=value.split(';')[0]}}
    for (const key of keys) await api.vote(req,res,new URLSearchParams({key,value:1}),code=>assert.equal(code,200))
    return req
  }
  const me = await like('xy')
  await like('xyz')
  await like('xz')
  assert.equal(api.ratings(me).get('z').peerBoost,undefined)
  await like('xyz')
  assert.ok(api.ratings(me).get('z').peerBoost>0)
  assert.equal(api.ratings(me).get('x').peerBoost,undefined)
  assert.equal(api.ratings({headers:{}}).get('z').peerBoost,undefined)
})
