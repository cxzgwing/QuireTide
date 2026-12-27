import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLink, linkedHeading } from '../ui/links.js'
import { render, cell, chunks, inlineHref } from '../ui/reading.js'

test('local links stay relative in table cells, reader, worker and HTML export', () => {
  const path = 'docs/Theme-Guide.zh-CN.md'
  const link = '[主题开发手册](' + path + ')'
  const table = '| 功能 | 使用方式 |\n| --- | --- |\n| 个性化 | ' + link + ' |'
  for (const html of [render(table), cell(link), [...chunks(table)].join(''), render(table, true)]) {
    const href = html.match(/<a href="([^"]+)">主题开发手册<\/a>/)?.[1]
    assert.equal(href, path)
    assert.deepEqual(parseLink(href), { path, fragment: null })
  }
})

test('document hrefs decode once and retain the original folder and section', () => {
  assert.deepEqual(parseLink('./docs/%E5%85%A5%E9%97%A8%20A.MD?plain=1#%E7%9B%AE%E5%BD%95'),
    { path: './docs/入门 A.MD', fragment: '目录' })
  assert.equal(parseLink('../README.md').path, '../README.md')
  assert.equal(parseLink('docs/100%2520.md').path, 'docs/100%20.md')
  assert.equal(parseLink('docs/a%23b.txt').path, 'docs/a#b.txt')
  for (const ext of ['md', 'markdown', 'mdown', 'mkd', 'txt', 'mdx'])
    assert.equal(parseLink('a.' + ext).path, 'a.' + ext)
  assert.deepEqual(parseLink('#段落'), {path:'',fragment:'段落'})
  assert.deepEqual(parseLink('https://example.org/docs/guide.md#top'), {web:'https://example.org/docs/guide.md#top'})
})

test('absolute and non-document links never become local document requests', () => {
  for (const bad of [null, '', 'file:///a.md', 'https://', '//host/a.md', 'D:/test.md', 'a\\b.md',
    'javascript:bad.md', '/root.md', 'https%3A%2F%2Fexample.org/a.md', 'a.exe', 'x%00.md',
    '%2Fshare/a.md','a%5cb.md','a%3Ab.md','%FF.md','incomplete%.md','data:text/plain,foo.md'])
    assert.equal(parseLink(bad), null, bad)
})

test('section anchors handle Chinese, spaces and duplicate headings', () => {
  const h = ['简介', '第一节 介绍！', '简介', '简介-1'].map(textContent => ({textContent}))
  assert.equal(linkedHeading(h, '第一节-介绍'), h[1])
  assert.equal(linkedHeading(h, '简介-1'), h[2])
  assert.equal(linkedHeading(h, '简介-1-1'), h[3])
  assert.equal(linkedHeading(h, '找不到'), null)
})
test('editor and reader agree on titles, escapes, spaces and file names', () => {
  const href = inlineHref('[中文](<docs/新 手册%23.md> "说明")')
  assert.equal(parseLink(href).path, 'docs/新 手册#.md')
  assert.equal(parseLink(inlineHref('[示例](docs/a\\(b\\).md)')).path, 'docs/a(b).md')
  assert.equal(inlineHref('[网页](javascript:bad)'), undefined)
  assert.equal(inlineHref('<https://example.org/a>'), 'https://example.org/a')
})
test('section anchors survive emoji, punctuation and formula rendering', () => {
  const h = ['📁 目录', '安装 & 配置', '目录'].map(textContent => ({ textContent }))
  assert.equal(linkedHeading(h, '目录'), h[2])
  assert.equal(linkedHeading(h.slice(0, 1), '目录'), h[0])
  assert.equal(linkedHeading(h, '安装-配置'), h[1])
  assert.match(render('## 公式 $E=mc^2$'), /data-anchor-text="公式 E=mc\^2"/)
  const math = { textContent: '公式 ', dataset: { anchorText: '公式 E=mc^2' } }
  assert.equal(linkedHeading([math], '公式-emc2'), math)
})
