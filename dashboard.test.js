import test from 'node:test'
import assert from 'node:assert/strict'
import {comments} from './comments.js'
import {queue,waiting} from './queue.js'
import {metrics} from './metrics.js'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('bulk and cover edits require admin and do not partially apply',async()=>{
  const pw='testing-only-passphrase'
  const handle=comments(':memory:',pw,async()=>({byKey:new Map([['a',1],['b',1]])}),
    (data,reply)=>reply(200,'ok'))
  async function send(data,secret=pw) {
    const req={method:data?'POST':'GET',headers:{'x-admin-password':secret,'x-mhv':'1','content-type':'application/json'},
      socket:{},iterator:()=>[Buffer.from(JSON.stringify(data || {}))]}
    return handle(req,new URL('http://localhost/api/moderation?type=tags&key=a&dashboard=1'),status=>status)
  }
  const bulk={action:'bulk',keys:['a','b'],add:['Trip','city'],category:'Travel'}
  for(const payload of [bulk,{action:'frame',seconds:0},{action:'queue'},null])
    assert.equal(await send(payload,'wrong'),403)
  assert.equal(await send(null),200)
  assert.equal(await send({...bulk,keys:['a','missing']}),404)
  assert.equal(await send({...bulk,add:['<script>']}),400)
  assert.equal(handle.metadata().size,0)
  assert.equal(await send(bulk),200)
  assert.equal(await send({...bulk,keys:['a'],category:null,add:[],remove:['city']}),200)
  assert.equal(await send({action:'frame',seconds:-1}),400)
  assert.equal(await send({action:'frame',seconds:0}),200)
  assert.deepEqual(handle.metadata().get('a'),{category:null,actors:[],tags:['trip'],frame:0})
  assert.equal(handle.metadata().get('b').category,'Travel')
  assert.equal(await send({action:'frame',seconds:null}),200)
  assert.equal(handle.metadata().get('a').frame,undefined)
})

test('queued jobs respect priority, pause, skip, retry and completion',()=>{
  const q=queue(':memory:')
  const rows=['a','b'].map(folder=>({folder}))
  const next=()=>waiting(rows,q.jobs())[0]?.folder
  q.command('first','b')
  assert.equal(next(),'b')
  q.command('skip','b')
  assert.equal(next(),'a')
  q.command('pause')
  assert.equal(q.read().paused,1)
  q.command('resume')
  assert.equal(q.read().paused,0)
  q.set('a','failure',Date.now()+10000)
  assert.equal(next(),undefined)
  q.command('retry','a')
  assert.equal(next(),'a')
  assert.equal(q.jobs().get('a').stage,'')
  rows[0].done=true
  assert.equal(next(),undefined)
  assert.equal(q.command('other','b'),false)
})

test('traffic groups visits by session, expires online status and separates redirects',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mhv-stats-'))
  const path=join(dir,'test.sqlite')
  const db=new DatabaseSync(path)
  db.exec('CREATE TABLE view_minutes(minute,hits);INSERT INTO view_minutes VALUES(1,3)')
  db.close()
  const m=metrics(path)
  t.after(()=>{m.close();rmSync(dir,{recursive:true})})
  const req={headers:{'x-mhv':'1','x-playing':'1'},method:'POST',socket:{}}
  const res={setHeader:(name,value)=>req.headers.cookie=value.split(';')[0]}
  m.pulse(req,res,()=>{},0)
  m.pulse(req,res,()=>{},30000)
  m.redirect(true,40000)
  m.redirect(false,50000)
  const report=m.report(60000)
  assert.equal(report.playing,1)
  assert.deepEqual(report.series.at(-1),{date:'1970-01-01',hits:3,visits:1,cdn:1,direct:1})
  assert.equal(m.report(101000).online,0)
  m.pulse(req,res,()=>{},1900000)
  assert.equal(m.report(1900000).series.at(-1).visits,2)
})
