import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cancelAnalysis, scheduleAnalysis, warmCounts, scan } from '../ui/scan.js'
import { builtins, fonts, tokens } from '../ui/themes.js'

test('Built-in fonts preserve the Windows defaults and generic fallbacks', () => {
  const { font, monoFont } = tokens(builtins[0])
  assert.equal(font, monoFont)
  assert.match(font, /^"SimSun", "宋体", serif$/)
  assert.match(fonts.mono, /^Consolas, .*monospace$/)
  assert.match(fonts.sans, /sans-serif$/)
  assert.match(fonts.serif, /serif$/)
})

test('without idle callbacks, delayed work stays cancellable on edit and tab switch', (t) => {
  const jobs = new Map()
  let id = 0
  t.mock.method(globalThis, 'setTimeout', (fn) => {
    jobs.set(++id, fn)
    return id
  })
  t.mock.method(globalThis, 'clearTimeout', k => jobs.delete(k))
  function tick() {
    const [key, task] = jobs.entries().next().value
    jobs.delete(key)
    task()
  }
  const old = { text: '关闭的标签' }, active = { text: '编辑中' }
  const other = { text: '页澜 '.repeat(12000) + '\n# 文件' }
  warmCounts([old, active], active)
  warmCounts([active, other], active)
  assert.equal(jobs.size, 1)
  assert.equal(other.words, undefined)
  while (jobs.size) tick()
  assert.equal(old.words, undefined)
  assert.equal(active.words, undefined)
  assert.equal(other.words, scan(other.text).words)
  assert.equal(other.plain, false)

  const doc = { lines: 1, length: 4, iterLines: () => ['# 页澜'] }
  const results = []
  scheduleAnalysis(doc, r => results.push(r))
  tick() // The debounce has finished, but the first slice is still queued.
  cancelAnalysis()
  assert.equal(jobs.size, 0)
  assert.deepEqual(results, [])
  scheduleAnalysis(doc, r => results.push(r))
  while (jobs.size) tick()
  assert.equal(results.length, 1)
  assert.equal(results[0].headings[0].title, '页澜')
  assert.equal(results[0].words, 2)
})
