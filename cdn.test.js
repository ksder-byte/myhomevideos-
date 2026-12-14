import test from 'node:test'
import assert from 'node:assert/strict'
import {cdnBase,cdnUrl} from './cdn.js'

test('CDN uses encoded object keys including nested variants, without bucket or signatures',()=>{
  const base = cdnBase('https://cdn.travokur.su/')
  assert.equal(cdnUrl(base,'videos/Я #1?+%.mp4'),base+'/videos/%D0%AF%20%231%3F%2B%25.mp4')
  assert.equal(cdnUrl(base,'.mhv-renditions/abc/720.mp4'),base+'/.mhv-renditions/abc/720.mp4')
  assert.equal(cdnUrl(cdnBase(base+'/root/'),'test.jpg'),base+'/root/test.jpg')
})
test('unconfigured CDN and ambiguous paths fall back to S3',()=>{
  assert.equal(cdnUrl(cdnBase(''),'test.mp4'),null)
  for(const key of ['../test','//other.host/foo','dir/./file','a//b']) assert.equal(cdnUrl('https://cdn.example',key),null)
  for(const base of ['http://cdn.example','https://user@cdn.example','https://cdn.example/?key=s'])
    assert.throws(()=>cdnBase(base))
})
