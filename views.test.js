import test from 'node:test'
import assert from 'node:assert/strict'
import {viewCounter} from './views.js'
import {recommend} from './catalog.js'

test('views are scoped to a browser and video with a 30 minute cooldown',async t=>{
  const counter = viewCounter(':memory:',async()=>({byKey:new Map([['a',1],['b',1]])}))
  const now = Date.now()
  t.mock.method(Date,'now',()=>now)
  let cookie
  async function visit(key,expected,headers={}) {
    const req = {method:'POST',headers:{host:'example.org',cookie,'x-mhv':'1',...headers}}
    const res = {setHeader(name,value){ cookie=value.split(';')[0] }}
    const result = await counter.record(req,res,new URLSearchParams({key}),(status,json)=>({status,...JSON.parse(json)}))
    assert.equal(result.status,expected)
    return result.views
  }
  await visit('missing',404)
  await visit('a',403,{'sec-fetch-site':'cross-site'})
  assert.equal(await visit('a',200),1)
  const first = cookie
  assert.equal(await visit('a',200),1)
  assert.equal(await visit('b',200),1)
  cookie = undefined
  assert.equal(await visit('a',200),2)
  cookie = first
  assert.equal(await visit('a',200),2)
  t.mock.method(Date,'now',()=>now+1800001)
  assert.equal(await visit('a',200),3)
  assert.equal(counter.counts().get('b'),1)
  assert.deepEqual(counter.trends(1).map(row=>[row.key,row.views]),[['a',3],['b',1]])
  for (const days of [1,7,30]) {
    t.mock.method(Date,'now',()=>now+days*86400000)
    assert.equal(counter.trends(days)[0].views,1)
    t.mock.method(Date,'now',()=>now+days*86400000+3600000)
    assert.equal(counter.trends(days).length,0)
    if (days<30) assert.equal(counter.trends(30)[0].views,3)
  }
  assert.equal(counter.counts().get('a'),3)
})

test('popularity is the fallback only without usable history; newest breaks ties',()=>{
  const items = [{key:'new',date:3,album:'A'},{key:'popular',date:2,views:7,album:'B'},
    {key:'old',date:1,views:7,album:'C'}]
  for(const history of [[],['removed']])
    assert.deepEqual(recommend(items,history).map(item=>item.key),['popular','old','new'])
  assert.equal(recommend(items,['popular'])[0].key,'new')
  assert.equal(items[0].key,'new')
})

import {playedMask} from './timeline.js'

test('only covered segments are tracked and gaps are not views',()=>{
  assert.equal(playedMask([[0,1],[58,60]],60),'1'+'0'.repeat(57)+'11')
  assert.equal(playedMask([[0,0.2],[0.8,1]],60),'0'.repeat(60))
  assert.equal(playedMask([],Infinity),'')
})

test('moments require a valid playback, deduplicate reports and hide sparse data',async t=>{
  const counter=viewCounter(':memory:',async()=>({byKey:new Map([['a',1],['b',1]])}))
  const params=new URLSearchParams({key:'a'})
  const read=()=>counter.moments({method:'GET'},params,(_,json)=>JSON.parse(json))
  const send=(token,mask,key='a')=>counter.moments({method:'POST',headers:{
    'x-mhv':'1','x-playback':token,'x-segments':mask
  }},new URLSearchParams({key}),status=>status)
  const mask='1'+'0'.repeat(59)
  assert.equal(await send('a'.repeat(64),mask),403)
  let playback
  for(let i=0;i<3;i++) {
    const req={method:'POST',headers:{'x-mhv':'1'}}
    const res={setHeader:(_,v)=>req.headers.cookie=v.split(';')[0]}
    const getToken=()=>counter.record(req,res,params,(_,json)=>JSON.parse(json).playback)
    playback=await getToken()
    assert.equal(await getToken(),playback)
    assert.equal(await send(playback,mask,'b'),403)
    assert.equal(await send(playback,'x'),400)
    assert.equal(await send(playback,mask),204)
    assert.equal(await send(playback,mask),204)
    assert.equal((await read())[0],i===2?100:0)
  }
  const now=Date.now()
  t.mock.method(Date,'now',()=>now+3600000)
  assert.equal(await send(playback,'1'.repeat(60)),204)
  assert.equal((await read())[1],0)
  t.mock.method(Date,'now',()=>now+7*3600000)
  assert.equal(await send(playback,mask),403)
})
