import test from 'node:test'
import assert from 'node:assert/strict'
import {moments} from './preview.js'

test('previews use four separate moments within the video', () => {
  for (const duration of [4,7,30,3600]) {
    const parts = moments(duration)
    assert.equal(parts.length,4)
    let previous = 0
    for (const {start,end} of parts) {
      assert.ok(start > previous && start < end && end < duration)
      assert.ok(end-start <= 1.701)
      previous = end
    }
  }
})

test('short videos play once and invalid durations are skipped', () => {
  assert.deepEqual(moments(2.5),[{start:0,end:2.5}])
  for (const invalid of [0,-1,Infinity,NaN]) assert.deepEqual(moments(invalid),[])
})
