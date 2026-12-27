import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Text } from '@codemirror/state'
import { scan, analyze, countUnopened, warmCounts } from '../ui/scan.js'
import { render, chunks } from '../ui/reading.js'
import { readFileSync } from 'node:fs'
const demo = readFileSync('examples/formulas-and-flow.md', 'utf8')
test('idle and foreground tokenizers agree across slices, scripts and block markers', () => {
  const input = "页澜𠀀、カナひらがな Δοκιμή русский it's-a_42 ४२ 📝\n".repeat(1300)
  for (const [text, plain] of [
    ['', true], [input, true], [input + demo, false], ['   # 标题', false],
    ['  \\[\nx\n\\]', false], ['$$x$$', false], ['~~~tex\nx\n~~~', false],
    ['    # 缩进文本', true], ['```mermaid\ngraph LR\nA-->B\n```', false],
  ]) {
    const it = countUnopened(text)
    let r
    do {
      r = it.next()
      scan('中途切换 42')
    } while (!r.done)
    assert.equal(r.value.words, scan(text).words)
    assert.equal(r.value.plain, plain)
  }
})
test('cancelled idle work cannot update an activated, edited or closed tab', () => {
  const jobs = new Map()
  let id = 0
  globalThis.requestIdleCallback = fn => { jobs.set(++id, fn); return id }
  globalThis.cancelIdleCallback = k => jobs.delete(k)
  const tick = () => {
    const [k, fn] = jobs.entries().next().value
    jobs.delete(k)
    fn({ timeRemaining: () => 0 })
  }
  try {
    const a = { text: '甲'.repeat(9500) }, b = { text: '乙' }, c = { text: '丙' }
    const d = { text: '丁'.repeat(2 * 1024 * 1024 + 1) }
    warmCounts([a, b, c, d], b)
    tick()
    assert.equal(a.words, undefined)
    warmCounts([a, b, d], a)
    delete a.text
    tick()
    assert.equal(a.words, undefined)
    assert.equal(c.words, undefined)
    assert.equal(d.words, undefined)
    assert.equal(b.words, 1)
    assert.equal(jobs.size, 0)
  } finally {
    delete globalThis.requestIdleCallback
    delete globalThis.cancelIdleCallback
  }
})
const exhaust = (doc) => {
  let it = analyze(doc),
    r
  do {
    r = it.next()
  } while (!r.done)
  return r.value
}
test('markup inside code and escaped dollars stay literal', () => {
  const html = render('`$a$` and \\$10 and $20 and $30\n\n```js\nconst t="$a$"\n```')
  assert.doesNotMatch(html, /data-preview/)
})
test('math and diagram syntax is identical between display and export', () => {
  const body =
    '$E=mc^2$ 或 \\(a_b\\)\n\n$$z$$\n\n\\[\n\\sqrt{2}\n\\]\n\n```tex\n\\sum x_i\n```\n\n```mermaid\ngraph LR\nA-->B\n```'
  const html = render(body)
  assert.equal((html.match(/data-preview="inline"/g) || []).length, 2)
  assert.equal((html.match(/data-preview="display"/g) || []).length, 3)
  assert.equal((html.match(/data-preview="flow"/g) || []).length, 1)
  assert.equal(scan(body).blocks.length, 4)
  assert.equal(html, render(body, true))
})
test('code fences and unfinished markup stay editable', () => {
  assert.equal(scan('````txt\n$$\nx\n$$\n```mermaid\ngraph LR\n```\n````\n$$').blocks.length, 0)
  assert.equal(scan('```mermaid\ngraph LR\nA-->B').blocks.length, 0)
  assert.doesNotMatch(render('$$\nno end'), /data-preview/)
})
test('chunked reading preserves top-level Markdown elements and nested tables', () => {
  const text = (demo + '\n\n- nested\n  - example\n\n| A | B |\n|---|---|\n| C | D |\n\n').repeat(45)
  assert.equal([...chunks(text)].join(''), render(text))
})
test('incremental counts, headings and boundaries survive edits across leaves', () => {
  let doc = Text.of((demo + '\n\n').repeat(120).split('\n'))
  exhaust(doc)
  for (let i = 0; i < 60; i++) {
    const at = (i * 4001) % doc.length
    doc = doc.replace(
      at,
      Math.min(at + (i % 5), doc.length),
      Text.of((i % 3 === 0 ? '\n# 记录\n' : '改').split('\n')),
    )
    const { rescanned, ...result } = exhaust(doc)
    assert.ok(rescanned <= 128)
    assert.deepEqual(result, scan(doc.toString()))
  }
})
