import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cell, chunks, localImage, parseImageTag, parseImageGroup, render } from '../ui/reading.js'
import { scan } from '../ui/scan.js'

const logo = '<img src="assets/quiretide.svg" width="36" alt="">'

test('local README logo survives headings, live table cells, worker chunks and export', () => {
  const input = '# ' + logo + ' 页澜'
  assert.equal(scan(input).headings[0].title, '页澜')
  const article = render(input, false, 'doc42')
  assert.match(article, /<h1[^>]*><img src="\/image\/doc42\/assets\/quiretide\.svg" alt="" width="36"[^>]*> 页澜<\/h1>/)
  assert.equal([...chunks(input, 'doc42')].join(''), article)
  assert.match(cell(logo, 'table'), /src="\/image\/table\/assets\/quiretide.svg"/)
  const output = render(input, true, 'doc42')
  assert.ok(output.includes('src="./assets/quiretide.svg"'))
  assert.doesNotMatch(output, /\/image\/|doc42/)
  assert.equal(localImage('./assets/./logo.SVG', 'a'), '/image/a/assets/logo.SVG')
  assert.match(render('![页澜](<./图标/有 空格.svg>)', false, 't'), /src="\/image\/t\/%E5%9B%BE%E6%A0%87\/%E6%9C%89%20%E7%A9%BA%E6%A0%BC\.svg"/)
})
test('images in linked documents can only climb as far as the authorized folder', () => {
  const key = { id: 'linked', revision: 2, parentDepth: 1 }
  const src = '../assets/icon%20%231.svg'
  const url = '/parent-image/linked/1/assets/icon%20%231.svg?rev=2'
  assert.equal(localImage(src, key), url)
  assert.equal(localImage('sub/../../assets/icon%20%231.svg', key), url)
  for (const source of ['![图标](' + src + ')', '<img src="' + src + '">']) {
    assert.ok(render(source, false, key).includes(url))
    assert.ok(cell(source, key).includes(url))
    assert.ok([...chunks(source, key)].join('').includes(url))
    assert.ok(render(source, true, key).includes('src="' + src + '"'))
  }
  for (const path of ['../../secret.png','../%2e%2e/img.svg','..%2Fimg.svg','../%5cshare/x.jpg','..//x.jpg'])
    assert.equal(localImage(path, key), '')
  assert.equal(localImage(src, { id: 'root', parentDepth: 0 }), '')
})
test('images accept quoted or unquoted attributes, safe dimensions and multiple screenshots', () => {
  const input = `<p align="center">
  <IMG width='40%' src="./图 A.png" title="A &amp; B" alt="截图" />
  <img
   src=./图B.webp height=72px width=36>
</p>`
  const group = parseImageGroup(input)
  assert.equal(group.align, 'center')
  assert.deepEqual(group.images.map(i => [i.width, i.height]), [['40%', ''], ['36px', '72px']])
  const html = render(input, false, { id: 'tab', revision: 2 })
  assert.match(html, /text-align:center/)
  assert.match(html, /%E5%9B%BE%20A\.png\?rev=2" alt="截图" title="A &amp; B" width="40%"/)
  assert.match(html, /width="36" height="72"/)
  assert.equal((html.match(/<img /g) || []).length, 2)
  assert.equal((render(logo + ' ' + logo).match(/<img /g) || []).length, 2)
  assert.equal(parseImageTag('<img src=assets/mark.svg/>').src, 'assets/mark.svg')
  assert.equal(parseImageGroup('<p>正文' + logo + '</p>'), null)
  assert.match(render('[启动 ' + logo + '](https://example.org)'), /<a [^>]*>启动 <img /)
})
test('image markup never passes through events, arbitrary CSS, remote sources or unsafe paths', () => {
  const html = render(`<img src="assets/safe.svg" onload="alert(1)" style="position:fixed" srcset="https://example.org/z.png" width="40%;color:red" height="-1" alt="&quot;&lt;b&gt;">`)
  assert.match(html, /<img src="\/image\/assets\/safe.svg" alt="&quot;&lt;b&gt;"/)
  assert.doesNotMatch(html, /onload|style=|srcset|https:|width=|height=|<b>/i)
  for (const src of ['../x.svg','%2E%2E/t.png','..%2fimg.svg','&#47;&#47;example.org/a.png',
    'file:///x.svg', 'C:\\x.svg', 'data:image/png,x.png', 'https://example.org/a.png',
    '//example.org/icon.svg','/icon.svg','a.svg?ref=x','a.svg#x','a.js']) {
    const input = '<img src="' + src + '" alt="图">'
    for (const exporting of [false, true]) assert.doesNotMatch(render(input, exporting), /<img /, src)
  }
  assert.equal(parseImageTag('<img src="a.png" SRC="b.png">'), null)
  assert.equal(parseImageTag('<img src="a.svg"'), null)
  assert.equal(parseImageTag('<img src="a.svg" alt="' + 'x'.repeat(8200) + '">'), null)
})
test('code examples, escaped markup and arbitrary HTML stay inert', () => {
  for (const input of ['`' + logo + '`', '```html\n' + logo + '\n```', '\\' + logo, '    ' + logo]) {
    assert.doesNotMatch(render(input), /<img /)
    assert.match(render(input), /&lt;img/)
  }
  assert.doesNotMatch(render('<script>test()</script>\n\n<svg></svg>\n\n<mark>text</mark>'), /<(?:svg|script|mark)/)
})
