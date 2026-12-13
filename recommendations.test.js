import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {recommendations} from './recommendations.js'

const items = [
  {key:'new',album:'A',tags:[]},
  {key:'related',album:'B',tags:['море']},
  {key:'a & b',album:'C',tags:['море']}
]

async function setup(t) {
  const server = createServer((req,res) => {
    const params = new URL(req.url,'http://localhost').searchParams
    recommendations(req,params,(status,body,type) => res.writeHead(status,{'Content-Type':type}).end(body),
      async () => items)
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  return async (query='',body,status=200,method=body===undefined?'GET':'POST',type='application/json') => {
    const response = await fetch('http://127.0.0.1:'+server.address().port+'/api/recommendations'+query,{
      method,headers:{'Content-Type':type},body:typeof body==='string'?body:JSON.stringify(body)
    })
    assert.equal(response.status,status)
    assert.equal(response.headers.get('content-type'),'application/json')
    return response.json()
  }
}

test('general feed and pagination',async t => {
  const call = await setup(t)
  assert.deepEqual(await call('?limit=2'),{items:items.slice(0,2),total:3,nextOffset:2})
  assert.deepEqual(await call('?offset=2'),{items:[items[2]],total:3,nextOffset:null})
  assert.deepEqual((await call('?offset=100')).items,[])
})

test('related videos exclude seed and rank by tags',async t => {
  const call = await setup(t)
  assert.deepEqual((await call('?video=a%20%26%20b')).items,[items[1],items[0]])
  await call('?video=missing',undefined,404)
})

test('personalized ranking ignores duplicates and stale keys, isolated between requests',async t => {
  const call = await setup(t)
  const result = await call('',{history:['removed','a & b','a & b']})
  assert.deepEqual(result.items,[items[1],items[0],items[2]])
  assert.deepEqual((await call()).items,items)
})

test('reject invalid input and oversized payloads',async t => {
  const call = await setup(t)
  for (const q of ['?limit=101','?limit=0','?offset=-1','?offset=1.5']) await call(q,undefined,400)
  for (const body of ['{',{},null,{history:[1]},{history:Array(101).fill('a')},{history:['я'.repeat(513)]}])
    await call('',body,400)
  await call('','x'.repeat(131073),413)
  await call('',{},415,'POST','text/plain')
  await call('',undefined,405,'DELETE')
})
