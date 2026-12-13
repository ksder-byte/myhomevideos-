import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {comments} from './comments.js'

test('one admin session for multiple edits, logout and expiry', async t => {
  const pw = 'testing-only-passphrase'
  const handle = comments(':memory:',pw,async () => ({byKey:new Map([['a',1],['b',1]])}))
  const server = createServer((req,res) => handle(req,new URL(req.url,'http://localhost'),
    (status,json) => res.writeHead(status).end(json),res))
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  const endpoint = '/api/admin/session'
  const mod = '/api/moderation'
  const call = (path, method='GET', headers={}, body) => fetch('http://127.0.0.1:'+server.address().port+path,
    {method,headers:{'X-MHV':'1','Content-Type':'application/json',...headers},body:JSON.stringify(body)})
  const credentials = {'X-Admin-Password':pw}
  assert.equal((await call(endpoint,'POST')).status,403)
  assert.equal((await call(endpoint,'POST',{...credentials,'X-MHV':'0'})).status,403)
  const login = await call(endpoint,'POST',credentials)
  assert.equal(login.status,200)
  const header = login.headers.get('set-cookie')
  assert.match(header,/HttpOnly; SameSite=Strict; Max-Age=86400/)
  assert.ok(!header.includes(pw))
  const session = {cookie:header.split(';')[0]}
  assert.equal((await call(endpoint,'GET',session)).status,200)
  assert.equal((await call(mod,'GET',session)).status,200)
  assert.equal((await call(mod)).status,403)
  for (const key of ['a','b']) {
    const data = {action:'edit',before:{actors:[],tags:[],category:null},actors:['Test'],category:'Film',tags:['tag']}
    const path = mod+'?type=tags&key='+key
    assert.equal((await call(path,'POST',{...session,'X-MHV':'0'},data)).status,415)
    assert.equal((await call(path,'POST',session,data)).status,200)
  }
  const logout = await call(endpoint,'DELETE',session)
  assert.match(logout.headers.get('set-cookie'),/Max-Age=0/)
  assert.equal((await call(mod,'GET',session)).status,403)
  const second = await call(endpoint,'POST',credentials)
  const again = {cookie:second.headers.get('set-cookie').split(';')[0]}
  assert.notEqual(again.cookie,session.cookie)
  const now = Date.now()
  t.mock.method(Date,'now',() => now + 86400001)
  assert.equal((await call(mod,'GET',again)).status,403)
})
