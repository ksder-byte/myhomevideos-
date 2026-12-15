import test from 'node:test'
import assert from 'node:assert/strict'
import {mergePlayed,outcome,recommend,interest} from './catalog.js'

test('seeks leave gaps, quality switches and overlaps count once',()=>{
  const ranges = mergePlayed([[0,3]],{length:2,start:i=>[1,99][i],end:i=>[4,100][i]})
  assert.deepEqual(ranges,[[0,4],[99,100]])
  assert.equal(outcome(null,ranges,100,false).skips,0)
  const skipped = outcome(null,ranges,100,true)
  assert.equal(skipped.fraction,0.05)
  assert.ok(interest(skipped)<0)
  const first = outcome(skipped,[[0,85]],100,true)
  assert.equal(first.skips,0)
  assert.equal(first.replays,0)
  assert.ok(interest(outcome(first,[[0,65]],100,true))>interest(first))
})

test('reserve three fresh picks per twenty and hide dismissed videos',()=>{
  const items = Array.from({length:20},(_,key)=>({key,date:key,views:100-key}))
  const order = recommend(items,[]).map(i=>i.key)
  assert.equal(new Set(order).size,20)
  assert.deepEqual([order[3],order[10],order[16]],[19,18,17])
  const next = recommend(items,[],{impressions:new Map([[0,2]])})
  assert.equal(next[0].key,1)
  assert.ok(!recommend(items,[],{ignored:new Set([19])}).some(i=>i.key===19))
})

test('quick exits reduce related results and sustained plays raise them',()=>{
  const items = ['other','similar','played'].map(key=>({key,album:key,tags:key==='other'?[]:['same']}))
  const top = seconds=>recommend(items,['played'],{signals:new Map([['played',outcome(null,[[0,seconds]],100,true)]])})[0].key
  assert.equal(top(90),'similar')
  assert.equal(top(2),'other')
})
