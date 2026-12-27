// Run after node scripts/bundle.mjs --android.
// Real touch-enabled browser engines with a simulated native document provider.
// No device keyboard, OS permissions, native storage provider or print UI here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright-core'

const platform = 'android'
const folderAction = '选择文档和图片目录…'
const base = 'https://quiretide.invalid'
const dir = '.build/' + platform + '-web/'
const theme = readFileSync('examples/iris.folio.json', 'utf8')
const assets = new Set(['index.html', 'app.js', 'app.css', 'quiretide.svg',
  'flow-worker.js', 'read-worker.js', 'math-worker.js', 'licenses.txt'])
const errors = [], workers = new Set()
const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome' })
console.log(platform, browser.version(), process.platform, 'touch browser with simulated host')
const page = await browser.newPage({
  userAgent: devices['Pixel 7'].userAgent,
  isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
})
page.setDefaultTimeout(8000)
page.on('pageerror', e => errors.push(e.message))
page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })

function simulateHost({ theme }) {
  let sequence = 0
  const host = window.testHost = { queue: [], saves: [], saveCalls: 0, minimized: 0 }
  window.addEventListener('pointerdown', e => {
    if (e.isTrusted && e.pointerType === 'touch') host.touched = true
  })
  async function request(msg) {
    switch (msg.op) {
      case 'ready': return { key: 'first', name: '未命名.md', text: '', recent: [] }
      case 'loaded': host.loaded = true; return true
      case 'status': host.dirty = msg.dirty; return true
      case 'new': return { name: '未命名.md', text: '', key: 'n' + (++sequence) }
      case 'open':
      case 'drop':
      case 'next': {
        const next = host.queue.shift()
        return next ? { ...next, remaining: host.queue.length } : null
      }
      case 'save': {
        host.saveCalls++
        if (!msg.key || msg.units !== msg.text.length) throw Error('Incomplete save')
        const behavior = host.saveAction
        host.saveAction = null
        if (behavior === 'cancel') return null
        if (behavior === 'reject') throw Error('磁盘写入失败')
        if (behavior === 'pause') await new Promise(resolve => { host.resume = resolve })
        host.saves.push(msg)
        return { name: '草稿.md', path: '/A/草稿.md', recent: [], encoding: 'UTF-8' }
      }
      case 'folderAccess':
        await window.grantImages(msg.key)
        host.folderKey = msg.key
        return true
      case 'openLink': {
        if (msg.key !== 'readme' || msg.path !== 'docs/Theme-Guide.zh-CN.md')
          throw Error('Unexpected document link')
        if (host.folderKey !== msg.key) return { needsFolder: true }
        if (host.guideOpen) return { key: 'guide', existing: true }
        host.guideOpen = true
        return { key: 'guide', name: 'Theme-Guide.zh-CN.md', path: '/A/' + msg.path,
          parentDepth: 1, text: '# 本地主题手册\n\n![标志](../assets/quiretide.svg)\n\n![拒绝](../../secret.svg)' }
      }
      case 'release': return true
      case 'releaseOthers': host.kept = msg.key; return true
      case 'importTheme': return theme
      case 'fontNames': return [['宋体', 'SimSun'], ['monospace', 'monospace']]
      case 'share': host.shared = msg; return true
      case 'html': host.html = msg.text; return true
      case 'print': host.printed = true; return true
      case 'minimize': host.minimized++; return true
      default: await window.unexpectedOperation(msg.op); throw Error('Unknown operation')
    }
  }
  window.addEventListener('load', () => {
    const { port1, port2 } = new MessageChannel()
    const send = obj => port1.postMessage(JSON.stringify(obj))
    host.send = event => send({ event })
    port1.onmessage = async e => {
      const msg = JSON.parse(e.data)
      try {
        const result = await request(msg)
        if (msg.id) send({ id: msg.id, result })
      } catch (error) {
        if (msg.id) send({ id: msg.id, error: error.message })
      }
    }
    window.postMessage('quiretide-port', location.origin, [port2])
  }, { once: true })
}

const tap = selector => page.locator(selector).first().tap()
const wait = selector => page.locator(selector).first().waitFor()
const command = event => page.evaluate(e => window.testHost.send(e), event)
const loaded = () => page.waitForFunction(() => window.testHost.loaded)
const active = () => page.locator('.docTab.active [role=tab] span').innerText()
async function fits(selector) {
  await wait(selector)
  const { x, y, width, height } = await page.locator(selector).first().boundingBox()
  const screen = page.viewportSize()
  assert.ok(x >= -1 && x + width <= screen.width + 1 && y >= -1 && y + height <= screen.height + 1,
    selector + ' extends beyond the viewport ' + JSON.stringify({ screen, x, y, width, height }))
}
async function resize(width, height) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(w => Math.abs(window.innerWidth - w) <= 1, width)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  for (const s of ['header', '#tools', '#paper', 'header [data-menu=more]'])
    await fits(s)
  if (height > 300) {
    await fits('#tabbar')
    await fits('#tabbar [data-menu=file]')
  }
  assert.ok((await page.locator('#paper').boundingBox()).height >= 90)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
}
async function menu(name, label) {
  await tap('[data-menu=' + name + ']')
  await fits('#popup')
  await page.locator('#popup').getByText(label, { exact: true }).tap()
}
async function choice(label) {
  await page.locator('#modal .choices').getByText(label, { exact: true }).tap()
  await page.locator('#modal').waitFor({ state: 'hidden' })
}
function draftCount() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('QuireTideRecovery')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const count = db.transaction('drafts').objectStore('drafts').count()
      count.onsuccess = () => resolve(count.result)
      count.onerror = () => reject(count.error)
      db.close()
    }
  })
}
async function waitDrafts(expected) {
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    if (await page.evaluate(draftCount) === expected) return
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  assert.equal(await page.evaluate(draftCount), expected)
}

try {
  let granted, blocked = 0
  await page.exposeFunction('unexpectedOperation', op => errors.push('Unknown operation ' + op))
  await page.exposeFunction('grantImages', key => { granted = key })
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice(1)
    if (url.origin === base && assets.has(path)) {
      if (path.endsWith('-worker.js')) workers.add(path)
      return route.fulfill({ path: dir + path })
    }
    if (url.origin === base && path === 'parent-image/guide/1/assets/quiretide.svg') {
      assert.equal(granted, 'readme')
      assert.equal(route.request().resourceType(), 'image')
      return route.fulfill({ path: 'assets/quiretide.svg', contentType: 'image/svg+xml' })
    }
    if (url.origin === base && path === 'image/alpha/assets/photo.png') {
      if (granted === 'alpha') return route.fulfill({ path: 'docs/windows-writing.png' })
      blocked++
      return route.fulfill({ contentType: 'image/png', body: Buffer.alloc(0) })
    }
    if (url.origin === base && /^image\/(svgdemo|long)\/assets\/quiretide\.svg$/.test(path)) {
      assert.equal(route.request().resourceType(), 'image')
      if (granted === path.split('/')[1]) return route.fulfill({
        path: 'assets/quiretide.svg', contentType: 'image/svg+xml',
        headers: {
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox",
        },
      })
      return route.fulfill({ contentType: 'image/svg+xml', body: Buffer.alloc(0) })
    }
    errors.push('Unexpected request ' + url.href)
    return route.abort()
  })
  await page.addInitScript(simulateHost, { theme })
  await page.goto(base + '/index.html')
  await loaded()
  assert.equal(await page.locator('html').getAttribute('data-platform'), platform)
  assert.equal(await active(), '欢迎使用页澜.md')
  await page.evaluate(() => {
    window.testHost.queue = [{
      key: 'svgdemo', name: '本地图片.md', path: '/A/本地图片.md',
      text: [
        '# <img src="assets/quiretide.svg" width="36" alt=""> 页澜',
        '标题中的图标和下方的插图使用同一份本地 SVG 文件。',
        '## 月下落笔',
        '![月下落笔](./assets/quiretide.svg)',
        '<img src="https://example.org/blocked.svg" alt="远程图片">',
      ].join('\n\n'),
    }]
  })
  await command('drop')
  const live = '.cm-content .g-image img'
  await page.waitForFunction(selector => {
    const images = [...document.querySelectorAll(selector)]
    return images.length === 2 && images.every(i => i.complete && !i.naturalWidth)
  }, live)
  await menu('file', folderAction)
  async function checkSvg(selector) {
    await page.waitForFunction(s => {
      const images = [...document.querySelectorAll(s)]
      return images.length === 2 && images.every(i => i.complete && i.naturalWidth > 0)
    }, selector)
    const [logo, art] = await page.locator(selector).evaluateAll(images =>
      images.map(i => ({ width: i.width, alt: i.alt, path: i.getAttribute('src') })))
    assert.equal(logo.width, 36)
    assert.equal(logo.alt, '')
    assert.equal(art.alt, '月下落笔')
    assert.match(logo.path, /^\/image\/svgdemo\/assets\/quiretide\.svg\?rev=\d+$/)
    assert.equal(art.path, logo.path)
  }
  await checkSvg(live)
  assert.equal(granted, 'svgdemo')
  await tap('#modes [data-action=read]')
  await checkSvg('article img')
  await page.locator('#toast').waitFor({ state: 'hidden' })
  await page.screenshot({ path: '.build/android-svg.png', animations: 'disabled', caret: 'hide' })
  await menu('file', '导出 HTML…')
  await page.waitForFunction(() => !!window.testHost.html)
  const output = await page.evaluate(() => window.testHost.html)
  assert.equal((output.match(/src="\.\/assets\/quiretide\.svg"/g) || []).length, 2)
  assert.doesNotMatch(output, /\/image\/svgdemo\/|blocked\.svg/)
  await page.evaluate(() => { window.testHost.html = null })
  await menu('file', '关闭当前标签页')
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 1)
  granted = undefined
  console.log('Android SVG image grant, HTML and Markdown previews, reading and export passed.')

  await page.evaluate(() => {
    window.testHost.queue = [{
      key: 'readme', name: 'README.md', path: '/A/README.md',
      text: '| 功能 | 使用方式 |\n| --- | --- |\n| 个性化 | 按[主题开发手册](docs/Theme-Guide.zh-CN.md)制作主题。 |',
    }]
  })
  await command('drop')
  await wait('.docTab.active:has-text("README.md")')
  await tap('#modes [data-action=read]')
  const guideLink = page.locator('#reader article table').getByText('主题开发手册')
  await guideLink.tap()
  await choice('取消')
  assert.equal(granted, undefined)
  assert.equal(await active(), 'README.md')
  await guideLink.tap()
  await choice('选择目录')
  await wait('#reader article h1:has-text("本地主题手册")')
  assert.equal(granted, 'readme')
  assert.equal(await active(), 'Theme-Guide.zh-CN.md')
  await page.waitForFunction(() => document.querySelector('#reader img[alt="标志"]')?.naturalWidth > 0)
  assert.equal(await page.locator('#reader img').count(), 1)
  await menu('file', '导出 HTML…')
  await page.waitForFunction(() => window.testHost.html?.includes('src="../assets/quiretide.svg"'))
  const linkedHTML = await page.evaluate(() => window.testHost.html)
  assert.doesNotMatch(linkedHTML, /parent-image\/guide|secret\.svg/)
  await page.evaluate(() => { window.testHost.html = null })
  console.log('Android linked document parent images in reading and export passed.')
  await tap('.docTab [role=tab]:has-text("README.md")')
  await guideLink.tap()
  await wait('#reader article h1:has-text("本地主题手册")')
  assert.equal(await page.locator('.docTab').count(), 3)
  assert.equal(await active(), 'Theme-Guide.zh-CN.md')
  await menu('file', '关闭当前标签页')
  await wait('.docTab.active:has-text("README.md")')
  await menu('file', '关闭当前标签页')
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 1)
  granted = undefined
  console.log('Android document link cancellation, folder access, retry and tab reuse passed.')
  await resize(320, 568)
  await tap('header [data-action=side]')
  await wait('body.drawer')
  assert.equal(await page.evaluate(() => window.testHost.touched), true)
  await fits('#documentActions [data-action=open]')
  await fits('#documentActions [data-action=new]')
  await command('back')
  await wait('body:not(.drawer)')
  await tap('header [data-action=side]')
  await tap('#documentActions [data-action=new]')
  await wait('.cm-placeholder')
  await wait('body:not(.drawer)')
  await resize(844, 390)
  await resize(844, 220)
  await tap('#modes [data-action=source]')
  await wait('.source .cm-content')
  await tap('.cm-content')
  await tap('#tools [data-action=bold]')
  await wait('.cm-line:has-text("**加粗**")')
  await tap('#tools [data-action=undo]')
  await wait('.cm-placeholder')
  await tap('#modes [data-action=live]')
  await resize(390, 420)
  assert.ok(await page.locator('#tools').evaluate(el => el.scrollWidth > el.clientWidth))
  await tap('.cm-content')
  // A composition keydown must not trigger save; insertText exercises the committed Unicode text.
  await page.locator('.cm-content').evaluate(el => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, metaKey: true,
      bubbles: true, cancelable: true, isComposing: true }))
  })
  const text = '月下落笔 🌙 {"op":"quit"}'
  await page.keyboard.insertText(text)
  await wait('.docTab.active.modified')
  assert.equal(await page.evaluate(() => window.testHost.saveCalls), 0)
  await tap('#dismissKeyboard')
  await page.waitForFunction(() => !document.querySelector('.cm-content').matches(':focus'))
  await resize(390, 844)
  await page.evaluate(() => { window.testHost.saveAction = 'pause' })
  await tap('header [data-action=save]')
  await page.waitForFunction(() => !!window.testHost.resume)
  await page.locator('.cm-content').focus()
  await page.keyboard.insertText('续')
  await page.evaluate(() => window.testHost.resume())
  await page.waitForFunction(() => document.querySelector('.docTab.active.modified')?.title.includes('草稿.md'))
  assert.equal(await page.evaluate(() => window.testHost.saves[0].text), text)
  await page.evaluate(() => { window.testHost.saveAction = 'reject' })
  await tap('header [data-action=save]')
  await fits('#modal')
  assert.match(await page.locator('#modal .message').innerText(), /磁盘写入失败/)
  await choice('知道了')
  await page.evaluate(() => { window.testHost.saveAction = 'cancel' })
  await menu('file', '关闭当前标签页')
  await choice('保存')
  await page.waitForFunction(() => !document.querySelector('#editor').inert)
  assert.equal(await page.locator('.docTab.modified').count(), 1)
  await menu('file', '分享副本')
  await page.waitForFunction(() => !!window.testHost.shared)
  const shared = await page.evaluate(() => window.testHost.shared)
  assert.equal(shared.name, '草稿.md')
  assert.equal(shared.text, text + '续')
  assert.equal(await page.locator('.docTab.modified').count(), 1)
  await menu('file', '另存为…')
  await page.waitForFunction(() => window.testHost.saves.length === 2 && !window.testHost.dirty)
  assert.equal(await page.evaluate(() => window.testHost.saves[1].as), true)
  await waitDrafts(0)
  console.log('Portrait, landscape, reduced viewport, IME key guard, save snapshots, failures and sharing passed.')

  await menu('themes', '导入主题…')
  await page.waitForFunction(() => JSON.parse(localStorage.active) === 'iris-evening')
  await menu('themes', '字体设置…')
  await fits('#fontDialog')
  await tap('#fontApply')
  await menu('themes', '背景图片…')
  await fits('#backgroundDialog')
  await page.setInputFiles('#bgFile', 'docs/windows-writing.png')
  await wait('#bgApply:enabled')
  await tap('#bgApply')
  await page.locator('#backgroundDialog').waitFor({ state: 'hidden' })
  await menu('more', '公式与流程图示例')
  await wait('.cm-content .preview.inline math')
  await wait('.cm-content .preview.display math')
  await tap('.cm-content .preview.display')
  await wait('.cm-line:has-text("frac")')
  await tap('#modes [data-action=read]')
  await wait('article .preview.flow svg')
  await wait('article .preview.display math')
  await menu('file', '打印 / 另存为 PDF')
  await page.waitForFunction(() => window.testHost.printed)
  await menu('file', '导出 HTML…')
  await page.waitForFunction(() => !!window.testHost.html)
  const html = await page.evaluate(() => window.testHost.html)
  assert.equal((html.match(/<math\b/g) || []).length, 5)
  assert.equal((html.match(/<svg\b/g) || []).length, 2)
  assert.doesNotMatch(html, /<script\b|blob:/i)
  console.log('Theme, font dialog, background, touch math editing, offline flowchart and HTML export passed.')

  await page.evaluate(() => {
    window.testHost.queue = [
      { key: 'alpha', name: '笔记.md', path: '/A/笔记.md',
        text: '# 甲\n\n![本地图片](assets/photo.png)\n\n![远程图片](https://example.org/invisible.png)' },
      { key: 'beta', name: '笔记.md', path: '/B/笔记.md', text: '# 乙' },
      { key: 'alpha', existing: true },
    ]
  })
  await tap('header [data-action=side]')
  await tap('#documentActions [data-action=open]')
  await wait('.g-image img')
  const duplicateNames = await page.locator('.docTab [role=tab] span').filter({ hasText: '笔记.md' }).allInnerTexts()
  assert.equal(new Set(duplicateNames).size, 2)
  assert.equal(await active(), duplicateNames[0])
  assert.equal(await page.locator('.docTab').count(), 5)
  await page.waitForFunction(() => document.querySelector('.g-image img').complete)
  assert.ok(blocked > 0)
  await menu('file', folderAction)
  await page.waitForFunction(() => document.querySelector('.g-image img')?.naturalWidth > 0)
  assert.equal(granted, 'alpha')
  await tap('#modes [data-action=read]')
  await page.locator('article img').evaluate(img => img.decode())
  assert.equal(await page.locator('article img').count(), 1)
  assert.match(await page.locator('article img').getAttribute('src'), /\?rev=\d+$/)
  await page.locator('.docTab [role=tab]').filter({ hasText: duplicateNames[1] }).tap()
  await wait('.cm-line:has-text("乙")')
  // Playwright provides tap, but not a cross-engine touch-and-hold command.
  const current = page.locator('.docTab.active [role=tab]')
  const pointer = { pointerType: 'touch', isPrimary: true, pointerId: 8, button: 0, clientX: 95, clientY: 65 }
  await current.dispatchEvent('pointerdown', pointer)
  await wait('#popup[role=menu]')
  await current.dispatchEvent('pointerup', pointer)
  await fits('#popup')
  await page.locator('#popup').getByText('关闭其他标签页', { exact: true }).tap()
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 1)
  assert.equal(await page.evaluate(() => window.testHost.kept), 'beta')
  console.log('Batch open, duplicate paths, scoped image reload, remote image block and long press passed.')

  await page.evaluate(() => {
    window.testHost.queue = [{ key: 'incoming', name: '分享.md', imported: true, text: '分享副本' }]
  })
  await command('drop')
  await wait('.docTab.active.modified')
  await menu('file', '关闭当前标签页')
  await choice('取消')
  assert.equal(await active(), '分享.md')
  await menu('file', '关闭当前标签页')
  await choice('放弃更改')
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 1)
  await waitDrafts(0)
  await tap('#tabbar [data-action=new]')
  await wait('.cm-placeholder')
  await tap('.cm-content')
  await page.keyboard.insertText('后台恢复 📝')
  await wait('.docTab.active.modified')
  await command('flush')
  await waitDrafts(1)
  await page.reload()
  await loaded()
  await wait('.docTab.active.modified')
  await wait('.cm-line:has-text("后台恢复")')
  assert.match(await active(), /恢复/)
  await wait('#wallpaper:not([hidden])')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.active)), 'iris-evening')
  await tap('header [data-action=save]')
  await page.waitForFunction(() => !window.testHost.dirty)
  assert.equal(await page.evaluate(() => window.testHost.saves[0].text), '后台恢复 📝')
  await waitDrafts(0)
  console.log('Background flush, restored independent copy, draft cleanup and preferences reload passed.')

  await page.evaluate(() => {
    const lines = Array.from({ length: 10000 }, (_, i) => '正文第 ' + i + ' 段 **Markdown**。')
    lines[0] += ' <img src="assets/quiretide.svg" width="36" alt="页澜">'
    const text = lines.join('\n\n')
    window.testHost.queue = [{ key: 'long', path: '/A/测试.md', name: '测试.md', text }]
  })
  await command('drop')
  await wait('.cm-line:has-text("正文第 0 段")')
  await page.waitForFunction(() => document.querySelector('#counter').title.startsWith('19999 行'))
  const lines = await page.locator('.cm-line').count()
  assert.ok(lines < 350, 'Editor must only materialize visible lines and a small margin')
  const start = performance.now()
  await tap('#modes [data-action=read]')
  await wait('article p')
  const first = performance.now()
  await page.waitForFunction(
    () => document.querySelector('article').lastElementChild?.textContent.includes('正文第 9999 段'),
    undefined, { timeout: 25000 },
  )
  const end = performance.now()
  assert.equal(await page.locator('article p').count(), 10000)
  console.log('19,999 lines; elapsed times include test driver', {
    editorLines: lines, firstParagraphMs: Math.round(first - start), allParagraphsMs: Math.round(end - start),
  })
  await page.waitForFunction(() => {
    const image = document.querySelector('article img[alt="页澜"]')
    return image?.complete && !image.naturalWidth
  })
  await menu('file', folderAction)
  await page.waitForFunction(() => {
    const image = document.querySelector('article img[alt="页澜"]')
    return image?.naturalWidth > 0 && image.width === 36 && image.src.endsWith('?rev=1')
  })
  assert.equal(granted, 'long')
  console.log('Android reading worker refreshed the SVG after folder selection.')
  await command('back')
  await wait('#editor:not([hidden])')
  await command('back')
  await page.waitForFunction(() => window.testHost.minimized === 1)
  assert.deepEqual([...workers].sort(), ['flow-worker.js', 'math-worker.js', 'read-worker.js'])
  assert.deepEqual(errors, [])
  console.log(platform, 'browser checks passed.')
} catch (error) {
  console.error(errors, await page.evaluate(() => ({
    viewport: [innerWidth, innerHeight], title: document.querySelector('.docTab.active')?.title,
    dialog: document.querySelector('dialog[open]')?.innerText.slice(0, 150),
    popup: document.querySelector('#popup:not([hidden])')?.innerText,
    toast: document.querySelector('#toast:not([hidden])')?.innerText,
    document: document.querySelector('.cm-content')?.textContent.slice(0, 120),
  })))
  throw error
} finally {
  await browser.close()
}
