import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validate, light, dark, rules, tokens, builtins, fontPreferences } from '../ui/themes.js'
import { scan } from '../ui/scan.js'
import { localImage, render, chunks, cell } from '../ui/reading.js'
const example = JSON.parse(readFileSync('examples/iris.folio.json', 'utf8'))
test('Android generic font families retain their CSS meaning', () => {
  const user = tokens(example, { font: 'serif', monoFont: 'monospace' })
  assert.match(user.font, /^serif, /)
  assert.match(user.monoFont, /^monospace, /)
  assert.match(tokens(example, { font: 'sans-serif' }).font, /^sans-serif, /)
  assert.match(tokens(example, { font: 'sans-serif-light' }).font, /^"sans-serif-light", /)
})
test('manual example, schema settings and both palettes match the documented values', () => {
  const guide = readFileSync('docs/Theme-Guide.zh-CN.md', 'utf8')
  assert.ok(guide.includes('cxzgwing'))
  assert.doesNotMatch(guide, /\b0\.[1-9]\b|版本历史|更新日志/)
  const snippets = [...guide.matchAll(/\x60{3}json\r?\n([\s\S]*?)\r?\n\x60{3}/g)].map((m) =>
    JSON.parse(m[1]),
  )
  assert.equal(validate(snippets[0]).id, 'pine-letter')
  assert.equal(snippets[0].author, 'cxzgwing')
  assert.equal(snippets[1]['json.schemas'][0].url, './docs/folio-theme.schema.json')
  for (const key of Object.keys(light)) {
    const line = guide.split('\n').find((value) => value.startsWith('| `' + key + '` |'))
    assert.ok(line?.includes(light[key]) && line?.includes(dark[key]), key)
  }
})
test('SimSun is the built-in default for text and code while explicit theme settings win', () => {
  for (const theme of builtins) {
    const style = tokens(theme)
    assert.match(style.font, /^"SimSun", "宋体",/)
    assert.equal(style.monoFont, style.font)
    assert.equal(tokens(theme, { font: 'SimSun' }).font, style.font)
  }
  const typography = { font: 'simsun', monoFont: 'simsun' }
  const song = tokens(validate({ ...example, typography }))
  assert.equal(song.font, song.monoFont)
  assert.equal(tokens({ ...example, typography: {} }).font, song.font)
  assert.match(tokens(example).font, /Segoe UI/)
  assert.match(tokens(example).monoFont, /Consolas/)
})
test('local font settings preserve theme defaults, fallbacks and independent code size', () => {
  const t = builtins[2], base = tokens(t)
  const p = { font: '本机字体', monoFont: 'Example Mono', fontSize: 20, monoSize: 16, lineHeight: 1.5 }
  const custom = tokens(t, p)
  assert.equal(custom.font, '"本机字体", ' + base.font)
  assert.equal(custom.monoFont, '"Example Mono", ' + base.monoFont)
  assert.equal(custom.fontSize, '20px')
  assert.equal(custom.monoSize, '0.8em')
  assert.equal(custom.lineHeight, 1.5)
  assert.deepEqual(tokens(t), base)
  assert.throws(() => validate({ ...example, typography: p }))
})
test('invalid local font names and metrics cannot change CSS or HTML', () => {
  for (const name of ['@Vertical', '', ' ', 'a" b', 'x;y', 'x\n', 'x\\', 'url(https://test)', '</style>', '字'.repeat(130)]) {
    assert.deepEqual(fontPreferences({ font: name, monoFont: name }), {})
  }
  for (const bad of [null, 0, [], {font: 1, fontSize: '17', monoSize: 1, lineHeight: Infinity},
    {fontSize: 27, monoSize: 12.5, lineHeight: 2.5, other: true}]) {
    assert.deepEqual(tokens(example, bad), tokens(example))
  }
})
test('theme defaults, builtins and example', () => {
  assert.equal(validate(example), example)
  for (const t of [...builtins, example]) {
    assert.equal(t.author, 'cxzgwing')
    assert.match(tokens(t).background, /^#[a-f0-9]{6}$/i)
    assert.match(tokens(t).width, /px$/)
  }
  assert.deepEqual(Object.keys(light), Object.keys(dark))
  assert.equal(tokens(validate({ ...example, colors: {} })).text, dark.text)
})
test('theme validation rejects unrecognized keys, script strings, ranges and reserved identifiers', () => {
  for (const override of [
    { version: 2 },
    { id: '../bad' },
    { id: 'ink' },
    { author: '\n' },
    { style: 'hack' },
    { base: 'none' },
    { colors: { text: 'url(a)' } },
    { colors: { other: '#abcdef' } },
    { colors: [] },
    { colors: null },
    { typography: { width: 99 } },
    { typography: { font: 'any font' } },
    { typography: { radius: '22' } },
    { colors: JSON.parse('{"__proto__":"#000000"}') },
  ]) {
    assert.throws(() => validate({ ...example, ...override }))
  }
})
test('schema matches editor options', () => {
  const schema = JSON.parse(readFileSync('docs/folio-theme.schema.json', 'utf8'))
  assert.deepEqual(Object.keys(schema.properties.colors.properties), Object.keys(light))
  assert.deepEqual(Object.keys(schema.properties.typography.properties), Object.keys(rules))
  for (const key of ['font', 'monoFont'])
    assert.deepEqual(schema.properties.typography.properties[key].enum, rules[key])
})
test('outline ignores headings inside fenced code and preserves UTF-16 positions', () => {
  const text = '# 起点 🚀\n\n~~~js\n## 隐藏\n~~~\n## **第二节**\n\n```\n# no\n```'
  const { headings } = scan(text)
  assert.deepEqual(headings, [
    { title: '起点 🚀', level: 1, at: 0 },
    { title: '第二节', level: 2, at: text.indexOf('## **') },
  ])
})
test('raw HTML is escaped, scripts and remote image requests are disabled', () => {
  const html = render(
    '<script>alert(1)</script>\n\n![img](https://example.org/p.png)\n\n[bad](javascript:alert(1))',
  )
  assert.doesNotMatch(html, /<script|<img|href="javascript:/i)
  assert.match(html, /&lt;script&gt;/)
})
test('relative image paths stay local and exports preserve relative references', () => {
  for (const bad of [
    '../a.jpg',
    '%2e%2e/a.png',
    'file:///a.jpg',
    '../a/b.svg',
    'https://example.org/a.svg',
    'data:image/svg+xml,icon.svg',
    '/a.gif',
    'C:\\a.png',
    '//host/a.jpg',
    'x%00.png',
  ])
    assert.equal(localImage(bad), '')
  assert.match(render('![猫](pic/cat.png)'), /src="\/image\/pic\/cat.png"/)
  assert.match(render('![猫](pic/cat.png)', true), /src="\.\/pic\/cat.png"/)
})
test('reading shows lists, GFM tables, tasks and fenced code', () => {
  const html = render(readFileSync('ui/start.md', 'utf8'))
  for (const token of ['<h1', '<table>', '<pre>', 'type="checkbox"', '<strong>'])
    assert.ok(html.includes(token))
})
test('relative images stay scoped to the tab in live tables, reading and large documents', () => {
  const md = '![图](a/pic.png)'
  assert.ok(render(md, false, 'a1').includes('/image/a1/a/pic.png'))
  assert.ok(cell(md, 'b2').includes('/image/b2/a/pic.png'))
  assert.ok([...chunks(md, 'c3')].join('').includes('/image/c3/a/pic.png'))
  assert.ok(render(md, true, 'a1').includes('src="./a/pic.png"'))
  assert.equal(localImage('../a.png', 'a1'), '')
})
