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
})

test('popularity is the fallback only without usable history; newest breaks ties',()=>{
  const items = [{key:'new',date:3,album:'A'},{key:'popular',date:2,views:7,album:'B'},
    {key:'old',date:1,views:7,album:'C'}]
  for(const history of [[],['removed']])
    assert.deepEqual(recommend(items,history).map(item=>item.key),['popular','old','new'])
  assert.equal(recommend(items,['popular'])[0].key,'new')
  assert.equal(items[0].key,'new')
})
