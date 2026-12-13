import test from 'node:test'
import assert from 'node:assert/strict'
import {frameTime} from './covers.js'

test('choose a frame from the middle 80% of short and long videos', () => {
  for (const seconds of [0.2,10,3600]) {
    assert.equal(frameTime(seconds,()=>0),seconds*0.1)
    assert.equal(frameTime(seconds,()=>0.5),seconds*0.5)
    assert.ok(frameTime(seconds,()=>0.999)<seconds*0.9)
  }
})
test('unavailable durations leave the placeholder intact', () => {
  for (const invalid of [0,-5,Infinity,NaN]) assert.equal(frameTime(invalid),null)
})
