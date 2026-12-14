import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {comments} from './comments.js'

const author = "<img src=x onerror=alert(1)>"
const body = "'); DROP TABLE comments; -- <script>alert(1)</script>"
test('moderation boundaries and literal SQL/HTML round trip', async t => {
  const pw = 'test-password-only'
  const handle = comments(':memory:',pw,async () => ({byKey:new Map([["a'b",1],['other',{title:'12345'}]])}))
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
  assert.equal(handle.metadata().size,0)
  const [tag] = await check(queue,200,undefined,pw)
  await check(queue,200,{id:tag.id,action:'approve'},pw)
  assert.deepEqual(handle.metadata().get("a'b").tags,['travel'])
  await check(queue+'&key=other',201,{action:'add',label:'Кино'},pw)
  assert.deepEqual(handle.metadata().get('other').tags,['кино'])
  await check(queue,200,{id:tag.id,action:'delete'},pw)
  assert.equal(handle.metadata().has("a'b"),false)
  const direct = queue+'&key=other'
  await check(tags,400,{kind:'actor',label:author})
  await check(tags,400,{kind:'unknown',label:'Name'})
  await check(tags,201,{kind:'actor',label:"Анна О'Нил"})
  assert.equal(handle.metadata().has("a'b"),false)
  const [actor] = await check(queue,200,undefined,pw)
  assert.equal(actor.kind,'actor')
  await check(queue,200,{id:actor.id,action:'approve'},pw)
  assert.deepEqual(handle.metadata().get("a'b").actors,["Анна О'Нил"])
  await check(direct,201,{action:'add',kind:'actor',label:'Кино'},pw)
  await check(direct,201,{action:'add',kind:'actor',label:'Иван Иванов'},pw)
  await check(direct,201,{action:'add',kind:'category',label:'Кино'},pw)
  await check(direct,201,{action:'add',kind:'category',label:'Драма'},pw)
  await check('/api/comments?type=tags&key=other',201,{kind:'category',label:'Ретро'})
  assert.equal(handle.metadata().get('other').category,'Драма')
  const [category] = await check(queue,200,undefined,pw)
  await check(queue,200,{id:category.id,action:'approve'},pw)
  assert.deepEqual(handle.metadata().get('other'),{actors:['Кино','Иван Иванов'],tags:['кино'],category:'Ретро'})
  const rows = await check(queue+'&published=1',200,undefined,pw)
  assert.equal(rows.filter(row => row.kind === 'category').length,1)
  await check(queue,200,{id:category.id,action:'delete'},pw)
  assert.equal(handle.metadata().get('other').category,null)
  const batch = {action:'add',kind:'tag',labels:['#Лето','лето','На море']}
  await check(direct,403,batch)
  await check(tags,400,batch)
  await check(direct,400,{...batch,labels:['first',author]},pw)
  await check(direct,400,{...batch,labels:Array(21).fill('a')},pw)
  assert.deepEqual(handle.metadata().get('other').tags,['кино'])
  const result = await check(direct,200,batch,pw)
  assert.deepEqual(result.tags,['кино','лето','на море'])
  assert.deepEqual(handle.metadata().get('other').tags,result.tags)
})
test('metadata editing is authorized, atomic, isolated and rejects stale updates', async t => {
  const pw = 'test-password-only'
  const handle = comments(':memory:',pw,async () => ({byKey:new Map([["a'b",1],['other',{title:'12345'}]])}))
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
  const tags = feed + '&type=tags'
  const queue = admin + '?type=tags'
  const direct = queue+'&key=other'
  await check(queue+'&key=a%27b',201,{action:'add',kind:'actor',label:"Анна О'Нил"},pw)
  await check(direct,201,{action:'add',kind:'actor',label:'Иван Иванов'},pw)
  await check(direct,200,{action:'add',labels:['лето','кино']},pw)
  const before = handle.metadata().get('other')
  const edit = {action:'edit',before,actors:['Иван Петров','Анна','анна'],category:'Драма',tags:['Лето','Новинка']}
  await check(direct,403,edit)
  await check(tags,403,edit)
  await check(direct,400,{...edit,actors:[author]},pw)
  assert.deepEqual(handle.metadata().get('other'),before)
  await check('/api/comments?type=tags&key=other',201,{label:'pending'})
  const savedEdit = await check(direct,200,edit,pw)
  assert.deepEqual(savedEdit,{actors:['Иван Петров','Анна'],category:'Драма',tags:['лето','новинка']})
  await check(direct,409,edit,pw)
  const changed = await check(direct,200,{...edit,before:savedEdit,category:'Комедия',actors:['Анна'],tags:[]},pw)
  assert.deepEqual(changed,{actors:['Анна'],category:'Комедия',tags:[]})
  await check(direct,200,{...edit,before:changed,actors:[],category:null,tags:[]},pw)
  assert.equal(handle.metadata().has('other'),false)
  assert.equal((await check(queue,200,undefined,pw))[0].label,'pending')
  assert.deepEqual(handle.metadata().get("a'b").actors,["Анна О'Нил"])
  const empty = {actors:[],tags:[],category:null}
  const rename = {action:'edit',...empty,before:{...empty,title:'12345'},title:"Лето — O'Neil & друзья"}
  await check(direct,403,rename)
  await check(direct,400,{...rename,title:'x'.repeat(181)},pw)
  const renamed = await check(direct,200,rename,pw)
  assert.equal(renamed.title,rename.title)
  assert.equal(handle.metadata().get('other').title,rename.title)
  await check(direct,409,rename,pw)
  const reset = await check(direct,200,{...rename,before:renamed,title:''},pw)
  assert.equal(reset.title,'12345')
  assert.equal(handle.metadata().has('other'),false)
})
