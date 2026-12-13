import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {comments} from './comments.js'

const author = "<img src=x onerror=alert(1)>"
const body = "'); DROP TABLE comments; -- <script>alert(1)</script>"
test('moderation boundaries and literal SQL/HTML round trip', async t => {
  const pw = 'test-password-only'
  const handle = comments(':memory:',pw,async () => ({byKey:new Map([["a'b",1],['other',1]])}))
  const server = createServer((req,res) => handle(req,new URL(req.url,'http://localhost'),
    (status,json) => res.writeHead(status).end(json)))
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  const feed = '/api/comments?key=a%27b', admin = '/api/moderation'
  async function check(path,status,data,pass='',extra={}) {
    const res = await fetch('http://127.0.0.1:'+server.address().port+path,{
      method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{'content-type':'application/json','x-mhv':'1','x-admin-password':pass,...extra}
    })
    assert.equal(res.status,status)
    return res.json()
  }
  await check(feed,403,{author,body},'',{'sec-fetch-site':'cross-site'})
  await check(feed,415,{author,body},'',{'x-mhv':''})
  await check(feed,400,{author,body:' '})
  await check(feed,413,{author,body:'x'.repeat(17000)})
  await check(feed,201,{author,body,approved:1})
  assert.deepEqual(await check(feed,200),[])
  await check(admin,403)
  await check(admin,403,{id:1,action:'approve'},'wrong')
  const [row] = await check(admin,200,undefined,pw)
  assert.equal(row.body,body)
  await check(admin,400,{id:'1 OR 1=1',action:'approve'},pw)
  await check(admin,200,{id:row.id,action:'approve'},pw)
  const [saved] = await check(feed,200)
  assert.equal(saved.author,author)
  assert.equal(saved.body,body)
  assert.deepEqual(await check('/api/comments?key=other',200),[])
  await check(admin,200,{id:row.id,action:'delete'},pw)
  assert.deepEqual(await check(feed,200),[])
  const tags = feed + '&type=tags'
  const queue = admin + '?type=tags'
  await check(tags,400,{label:author})
  await check(tags,201,{label:'Travel',action:'add',approved:1})
  assert.equal(handle.tags().size,0)
  const [tag] = await check(queue,200,undefined,pw)
  await check(queue,200,{id:tag.id,action:'approve'},pw)
  assert.deepEqual(handle.tags().get("a'b"),['travel'])
  await check(queue+'&key=other',201,{action:'add',label:'Кино'},pw)
  assert.deepEqual(handle.tags().get('other'),['кино'])
  await check(queue,200,{id:tag.id,action:'delete'},pw)
  assert.equal(handle.tags().has("a'b"),false)
})
