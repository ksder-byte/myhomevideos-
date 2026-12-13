import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

test('both moderation and viewer render untrusted values as text nodes', async () => {
  const script = await readFile(new URL('./discussion.js',import.meta.url),'utf8')
  class Element {
    children = []
    append(node) { this.children.push(node) }
    set innerHTML(value) { throw Error('HTML sink used') }
    insertAdjacentHTML() { throw Error('HTML sink used') }
  }
  for (const admin of [false,true]) {
    const document = {
      createElement: () => new Element(),
      querySelector: s => s==='#login' && !admin ? null : new Element()
    }
    const render = Function('document',script.replace('export function','function')+';return entry')(document)
    const payload = '<img src=x onerror=alert(1)><script>alert(1)</script>'
    const nodes = render({created:1,author:payload,body:payload,video:payload}).children
    assert.ok(nodes.some(node => node.textContent?.startsWith(payload+' · ')))
    assert.equal(nodes.filter(node => node.textContent === payload).length,admin ? 2 : 1)
  }
})
