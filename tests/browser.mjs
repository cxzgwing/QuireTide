import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 830 } })
  page.setDefaultTimeout(5500)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.warn(m.text())
      errors.push(m.text())
    }
  })
  const sample = readFileSync('examples/iris.folio.json', 'utf8')
  await page.route('https://quiretide.invalid/**', async (r) => {
    const part = new URL(r.request().url()).pathname.slice(1) || 'index.html'
    if (part === 'image/logos/assets/quiretide.svg') return r.fulfill({ path: 'assets/quiretide.svg' })
    if (part === 'image/logos/docs/android-writing.png') return r.fulfill({ path: 'docs/android-writing.png' })
    if (
      ![
        'app.js',
        'app.css',
        'index.html',
        'quiretide.svg',
        'math-worker.js',
        'flow-worker.js',
        'read-worker.js',
      ].includes(part)
    )
      return r.fulfill({ status: 404 })
    await r.fulfill({ path: '.build/' + part })
  })
  await page.addInitScript(
    ({ sample }) => {
      let serial = 0
      window.saves = {}
      window.released = []
      window.localLinks = []
      window.chrome.webview = {
        postMessageWithAdditionalObjects(msg, docs) {
          msg = JSON.parse(msg)
          if (msg.op !== 'acceptDrop') throw Error('Invalid drag operation')
          window.queue = docs.map((doc, i) => ({
            name: doc.name, path: 'drag/' + doc.name, key: 'drop' + i, text: '# 文档 ' + i,
          }))
          this.notify({ data: { event: 'drop' } })
        },
        addEventListener(k, fn) {
          this.notify = fn
        },
        postMessage(raw) {
          const divider = raw.indexOf('\n')
          const msg = JSON.parse(divider < 0 ? raw : raw.slice(0, divider))
          if (msg.op === 'save') {
            msg.text = raw.slice(divider + 1)
            if (divider < 0 || msg.text.length !== msg.units) throw Error('Invalid save envelope')
          }
          if (msg.op === 'quit') window.quit = true
          if (!msg.id) return
          let result = { key: 'doc' + ++serial, name: '未命名.md', text: '', recent: [] }
          if (msg.op === 'fontNames') {
            window.fontRequests = (window.fontRequests || 0) + 1
            result = window.noFonts ? [] : [
              ['微软雅黑', 'Microsoft YaHei'], ['宋体', 'SimSun'], ['Consolas', 'Consolas'],
              ['Arial', 'Arial'], ['Consolas', 'Consolas'], ['</style>', '</style>'],
            ]
          }
          if (msg.op === 'importTheme') result = sample
          if (msg.op === 'release') window.released.push(msg.key)
          if (msg.op === 'releaseOthers') {
            window.kept = msg.key
            result = true
          }
          if (msg.op === 'save') {
            window.saved = msg.text
            window.saves[msg.key] = msg.text
            result = { name: '写作入门.md', path: '写作入门.md', recent: [] }
            if (window.cancelSave) result = null
            if (window.pauseSave) {
              window.pauseSave = false
              window.finishSave = () => this.notify({ data: { id: msg.id, result } })
              return
            }
          }
          if (['open', 'next', 'drop'].includes(msg.op))
            result = window.queue?.length
              ? { ...window.queue.shift(), remaining: window.queue.length }
              : { ...result, name: '写作计划.md', text: window.large, path: '写作计划.md' }
          if (msg.op === 'openLink') {
            if (msg.path === 'docs/missing.md') {
              setTimeout(() => this.notify({ data: { id: msg.id, error: '找不到链接的文档：' + msg.path } }), 0)
              return
            }
            const existing = window.localLinks.some(link => link.path === msg.path)
            window.localLinks.push({ key: msg.key, path: msg.path })
            const name = msg.path.split('/').at(-1)
            result = existing ? { key: name, existing: true } :
              { key: name, path: msg.path, name, text: '# 打开的文档\n\n' + name }
            if (!existing && name === '长文.md')
              result.text = '# 开头\n\n' + '分段显示的长文内容。\n\n'.repeat(6000) +
                '## 第二节 说明\n\n[回到开头](#开头)\n\n' + '尾注\n\n'.repeat(45)
          }
          if (msg.op === 'external') window.externalLink = msg.url
          if (msg.op === 'exportTheme') {
            window.exported = msg.text
            result = true
          }
          if (msg.op === 'html') {
            window.outputHTML = msg.text
            result = true
          }
          setTimeout(() => this.notify({ data: { id: msg.id, result } }), 0)
        },
      }
    },
    { sample },
  )
  await page.goto('https://quiretide.invalid/')
  const click = (s) => page.locator(s).first().click()
  const key = (k) => page.keyboard.press(k)
  const openTabMenu = async (selector = '.docTab.active [role=tab]') => {
    await page.locator(selector).first().click({ button: 'right' })
    const box = await page.locator('#popup[role=menu]').boundingBox()
    const { width, height } = page.viewportSize()
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height)
  }
  const menuItem = (label) => page.locator('#popup [role=menuitem]').filter({ has: page.getByText(label, { exact: true }) })
  const checkTop = async () => {
    const sizes = await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      return [
        rect('header').height, rect('#tabbar').height, rect('#tools').height, rect('#paper').top,
        new Set([...document.querySelectorAll('.docTab')].map((t) => t.getBoundingClientRect().top)).size,
      ]
    })
    assert.deepEqual(sizes, [57, 39, 44, 140, 1])
  }
  async function background() {
    await click('[data-menu=themes]')
    await page.getByText('背景图片…', { exact: true }).click()
    await page.waitForSelector('#backgroundDialog[open]')
  }
  const fonts = async () => {
    await click('[data-menu=themes]')
    await page.getByText('字体设置…', { exact: true }).click()
    await page.waitForSelector('#fontDialog[open] #fontBody:enabled')
    assert.deepEqual(await page.locator('#fontDialog select:visible').evaluateAll(
      (inputs) => inputs.map((input) => input.id)), ['fontBody', 'fontBodySize'])
    assert.equal(await page.locator('#fontReset').innerText(), '恢复字体默认值')
    assert.ok(await page.locator('#fontPreview code').isHidden())
  }
  const fontStyle = async (selector, prop = 'fontSize') =>
    page.locator(selector).first().evaluate((el, key) => getComputedStyle(el)[key], prop)
  const customType = async () => {
    assert.equal(await fontStyle('.cm-scroller'), '20px')
    assert.match(await fontStyle('.cm-scroller', 'fontFamily'), /Microsoft YaHei/)
    assert.equal(await fontStyle('.cm-scroller', 'lineHeight'), '32px')
  }
  const paper = page.locator('#wallpaper')
  const imageURL = () => paper.evaluate((el) => getComputedStyle(el).backgroundImage)
  await page.waitForSelector('nav button')
  await page.waitForSelector('.g-task')
  const usesSong = async (selector) => assert.match(await fontStyle(selector, 'fontFamily'), /^"?SimSun"?,/)
  await page.waitForSelector('.cm-line .inline-code')
  await usesSong('.cm-line')
  await usesSong('.cm-line .inline-code')
  // Only require a specific installed font on machines provisioned with SimSun.
  if (process.env.QUIRETIDE_TEST_SIMSUN) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const { root } = await cdp.send('DOM.getDocument')
    for (const selector of ['.cm-line.title-line', '.cm-line .inline-code']) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
      assert.ok(fonts.some(f => !f.isCustomFont && f.glyphCount && /SimSun|宋体/i.test(f.familyName)), JSON.stringify(fonts))
    }
    await cdp.detach()
    console.log('Verified installed SimSun glyphs for Chinese headings and inline code.')
  }
  await click('[data-action="source"]')
  await page.waitForSelector('.source .cm-content')
  await usesSong('.source .cm-content')
  await click('[data-action="read"]')
  await page.waitForSelector('article pre code')
  await usesSong('article p')
  await usesSong('article pre code')
  await click('[data-action="live"]')
  await page.waitForSelector('.g-task')
  assert.equal(await page.title(), '页澜 QuireTide v1.0.0')
  assert.equal(await page.locator('.brand strong').innerText(), '页澜')
  assert.equal(await page.locator('.brand span').innerText(), 'QuireTide')
  assert.equal(await page.locator('.docTab.active [role=tab] span').innerText(), '欢迎使用页澜.md')
  assert.equal(await page.locator('#file, [data-menu=file], #fileLabel').count(), 0)
  await checkTop()
  await openTabMenu()
  assert.deepEqual(await page.locator('#popup button span').allTextContents(), [
    '新建文档', '打开文档…', '保存', '另存为…', '导出 HTML…', '打印 / 另存为 PDF', '关闭当前标签页', '关闭其他标签页',
  ])
  assert.equal(await menuItem('关闭其他标签页').isDisabled(), true)
  await key('Escape')
  assert.ok(await page.locator('#popup').isHidden())
  await page.locator('.docTab [role=tab]').focus()
  await key('Shift+F10')
  await page.waitForSelector('#popup[role=menu]')
  await key('End')
  assert.ok(await menuItem('关闭当前标签页').evaluate((b) => b === document.activeElement))
  await key('Escape')
  await page.locator('.docTab [role=tab]').blur()
  await page.locator('.brand img').evaluate((img) => img.decode())
  const checkActions = async () => {
    const actions = page.locator('#sidebar #documentActions button')
    assert.deepEqual(await actions.allInnerTexts(), ['打开文档', '新建文档'])
    const [open, create] = await actions.evaluateAll((buttons) =>
      buttons.map((b) => ({
        ...b.getBoundingClientRect().toJSON(),
        fits: b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight,
      })),
    )
    const tabs = await page.locator('.tabs').boundingBox()
    const sidebar = await page.locator('#sidebar').boundingBox()
    assert.ok(open.fits && create.fits && open.height >= 30 && create.height === open.height)
    assert.equal(open.top, create.top)
    assert.ok(open.left >= 0 && open.right < create.left && create.right <= sidebar.width)
    assert.ok(open.top >= 0 && open.bottom < tabs.y && tabs.y < 140)
  }
  await checkActions()
  await page.screenshot({ path: '.build/welcome.png' })
  await click('[data-menu="more"]')
  await page.getByText('关于与快捷键', { exact: true }).click()
  assert.equal(await page.locator('dialog.about h2').innerText(), await page.title())
  assert.match(await page.locator('dialog .message').innerText(), /cxzgwing/)
  await page.screenshot({ path: '.build/about.png' })
  await click('dialog .primary')
  for (const width of [1050, 901, 900, 750, 730]) {
    await page.setViewportSize({ width, height: 530 })
    await checkActions()
    await checkTop()
  }
  assert.ok(await page.locator('.brand').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: '.build/compact.png' })
  await page.evaluate(() => { window.large = '# 按钮测试' })
  await click('#documentActions [data-action=open]')
  await page.waitForSelector('.cm-line:has-text("按钮测试")')
  await checkTop()
  await click('#documentActions [data-action=new]')
  await page.waitForSelector('.cm-placeholder')
  await checkTop()
  assert.equal(await page.locator('.docTab.active [role=tab] span').innerText(), '未命名.md')
  await key('Control+w')
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 2)
  await page.setViewportSize({ width: 1240, height: 830 })
  assert.equal(page.workers().length, 0)
  await click('[data-menu="more"]')
  await page.getByText('公式与流程图示例', { exact: true }).click()
  await page.waitForSelector('.cm-content .preview.flow svg')
  await page.waitForSelector('.cm-content .preview.display math')
  await page.waitForSelector('.cm-content .preview.inline math')
  await page.setViewportSize({ width: 1240, height: 1540 })
  await page.waitForTimeout(200)
  await page.screenshot({ path: '.build/formulas.png' })
  await page.setViewportSize({ width: 1240, height: 830 })
  await click('.cm-content .preview.flow svg')
  await page.waitForSelector('.cm-line:has-text("flowchart LR")')
  await click('nav button')
  await page.waitForSelector('.cm-content .preview.flow svg')
  await click('[data-action="read"]')
  await page.waitForSelector('article .preview.flow svg')
  await checkTop()
  await page.waitForSelector('article .preview.inline math')
  await openTabMenu()
  await page.getByText('导出 HTML…').click()
  await page.waitForFunction(() => window.outputHTML?.includes('<math'))
  const exported = await page.evaluate(() => window.outputHTML)
  assert.match(exported, /--font:"SimSun"/)
  assert.match(exported, /--monoFont:"SimSun"/)
  assert.doesNotMatch(exported, /@font-face|data:font|\.ttf|\.ttc|\.woff/i)
  assert.equal((exported.match(/<svg /g) || []).length, 2)
  assert.equal((exported.match(/<math /g) || []).length, 5)
  assert.ok(!exported.includes('<script'))
  await page.evaluate(() => {
    window.outputHTML = null
  })
  await click('[data-menu="more"]')
  await page.getByText('打开入门文档').click()
  await page.waitForSelector('.g-task')
  await page.waitForSelector('nav button:has-text("试试即时编辑")')
  await page.screenshot({ path: '.build/tabs.png' })
  await openTabMenu('.docTab:nth-child(2) [role=tab]')
  assert.equal(await page.locator('.docTab.active [role=tab] span').innerText(), '欢迎使用页澜.md')
  await page.screenshot({ path: '.build/tab-menu.png' })
  await page.locator('header').click({ position: { x: 80, y: 12 } })
  assert.ok(await page.locator('#popup').isHidden())
  assert.equal(await paper.isVisible(), false)
  assert.equal(await page.evaluate(() => window.fontRequests), undefined)
  const originalType = await fontStyle('.cm-scroller')
  await fonts()
  assert.equal(await page.locator('#fontBody option').count(), 5)
  for (const selector of ['#fontBody', '#fontCode'])
    assert.equal(await page.locator(selector + ' option:checked').textContent(), '跟随主题 · 宋体')
  await click('#fontMore summary')
  await usesSong('#fontPreview')
  await usesSong('#fontPreview code')
  await page.screenshot({path: '.build/fonts-default.png'})
  await click('#fontMore summary')
  await page.selectOption('#fontBodySize', '24')
  assert.equal(await fontStyle('#fontPreview'), '24px')
  await key('Escape')
  await page.waitForSelector('#fontDialog', {state: 'hidden'})
  assert.equal(await fontStyle('.cm-scroller'), originalType)
  await fonts()
  await page.selectOption('#fontBody', 'Microsoft YaHei')
  await page.selectOption('#fontBodySize', '20')
  await page.locator('#fontBodySize').blur()
  await page.screenshot({ path: '.build/fonts.png' })
  await page.locator('#fontMore summary').focus()
  await key('Enter')
  await page.waitForSelector('#fontCode')
  assert.equal(await page.locator('#fontDialog select:visible').count(), 5)
  assert.ok(await page.locator('#fontPreview code').isVisible())
  await page.selectOption('#fontCode', 'Consolas')
  await page.selectOption('#fontCodeSize', '16')
  await page.selectOption('#fontLeading', '1.6')
  assert.equal(await fontStyle('#fontPreview code'), '16px')
  await page.locator('#fontLeading').blur()
  await page.screenshot({ path: '.build/fonts-more.png' })
  await click('#fontMore summary')
  assert.ok(await page.locator('#fontPreview code').isHidden())
  await click('#fontApply')
  await page.waitForFunction(() => !!localStorage.documentFonts)
  await customType()
  await checkTop()
  assert.equal(await page.locator('.docTab.modified').count(), 0)
  await key('Control+Tab')
  await page.waitForSelector('.cm-line:has-text("按钮测试")')
  await customType()
  await key('Control+Shift+Tab')
  await page.waitForSelector('.g-task')
  await fonts()
  await page.selectOption('#fontBodySize', '19')
  await click('#fontApply')
  await page.waitForFunction(() => JSON.parse(localStorage.documentFonts).fontSize === 19)
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.documentFonts)), {
    font: 'Microsoft YaHei', monoFont: 'Consolas', fontSize: 19, monoSize: 16, lineHeight: 1.6,
  })
  await fonts()
  await page.selectOption('#fontBodySize', '20')
  await click('#fontApply')
  await page.waitForFunction(() => JSON.parse(localStorage.documentFonts).fontSize === 20)
  await fonts()
  await click('#fontReset')
  assert.equal(await fontStyle('#fontPreview'), originalType)
  assert.ok(await page.locator('#fontDialog select').evaluateAll(inputs => inputs.every(s => !s.value)))
  await click('#fontCancel')
  await customType()
  await page.setViewportSize({width: 730, height: 510})
  await fonts()
  await click('#fontMore summary')
  await page.selectOption('#fontBodySize', '26')
  await page.selectOption('#fontCodeSize', '26')
  await page.selectOption('#fontLeading', '2.4')
  assert.ok(await page.locator('#fontDialog').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight))
  await page.screenshot({ path: '.build/fonts-compact.png' })
  await page.evaluate(() => window.chrome.webview.notify({data: {event: 'close'}}))
  await page.waitForSelector('#fontDialog', {state: 'hidden'})
  assert.ok(!(await page.evaluate(() => window.quit)))
  await customType()
  await page.setViewportSize({width: 1240, height: 830})
  await background()
  await page.locator('#bgFile').setInputFiles({
    name: 'invalid.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('<svg/>'),
  })
  await page.waitForSelector('#bgError')
  assert.equal(await paper.isVisible(), false)
  const chooser = page.waitForEvent('filechooser')
  await click('#bgChoose')
  await (await chooser).setFiles(process.env.QUIRETIDE_TEST_BACKGROUND || 'docs/windows-writing.png')
  await page.waitForFunction(() => !document.querySelector('#bgApply').disabled)
  await page.locator('#bgPreview').evaluate((img) => img.decode())
  assert.equal(await paper.isVisible(), true)
  assert.match(await imageURL(), /blob:/)
  await click('[data-fit=contain]')
  await page.locator('#bgOpacity').focus()
  await key('ArrowRight')
  assert.equal(await paper.evaluate((el) => getComputedStyle(el).opacity), '0.16')
  await page.locator('#bgOpacity').blur()
  await page.screenshot({ path: '.build/background.png' })
  await click('#bgApply')
  await page.waitForSelector('#backgroundDialog', { state: 'hidden' })
  const savedBackground = await imageURL()
  const imageName = await page.locator('#bgName').textContent()
  await background()
  await click('[data-fit=tile]')
  assert.equal(await paper.evaluate((el) => getComputedStyle(el).backgroundRepeat), 'repeat')
  await click('#bgRemove')
  assert.equal(await paper.isVisible(), false)
  await key('Escape')
  await page.waitForSelector('#wallpaper[data-fit=contain]')
  assert.equal(await imageURL(), savedBackground)
  await key('Control+Tab')
  await key('Control+Shift+Tab')
  assert.equal(await imageURL(), savedBackground)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await paper.isVisible(), false)
  await page.emulateMedia({ media: 'screen' })
  await click('.g-task')
  await key('Control+s')
  await page.waitForFunction(() => window.saved)
  assert.match(await page.evaluate(() => window.saved), /- \[ \] 点一下/)
  await click('[data-action="source"]')
  await page.waitForSelector('.source')
  assert.equal(await fontStyle('.source .cm-content'), '16px')
  assert.match(await fontStyle('.source .cm-content', 'fontFamily'), /Consolas/)
  await click('#zoom')
  await page.locator('#popup button').filter({ hasText: '120%' }).click()
  assert.equal(await fontStyle('.source .cm-content'), '19.2px')
  await click('#zoom')
  await page.locator('#popup button').filter({ hasText: '100%' }).click()
  await checkTop()
  assert.equal(await imageURL(), savedBackground)
  await click('[data-action="read"]')
  await page.waitForSelector('article h1')
  assert.equal(await fontStyle('article'), '20px')
  assert.equal(await fontStyle('article pre code'), '16px')
  await page.emulateMedia({ media: 'print' })
  assert.equal(await fontStyle('article'), '20px')
  assert.equal(await fontStyle('article pre code'), '16px')
  await page.emulateMedia({ media: 'screen' })
  assert.equal(await imageURL(), savedBackground)
  assert.equal(await page.locator('article table').count(), 1)
  await click('[data-action="live"]')
  await openTabMenu()
  await page.getByText('导出 HTML…').click()
  await page.waitForFunction(() => window.outputHTML?.includes('<table>'))
  assert.match(await page.evaluate(() => window.outputHTML), /--background:#ffffff/)
  assert.match(await page.evaluate(() => window.outputHTML), /--font:"Microsoft YaHei"/)
  assert.doesNotMatch(await page.evaluate(() => window.outputHTML), /@font-face|data:font|\.woff|\.ttf|\.otf/i)
  assert.doesNotMatch(await page.evaluate(() => window.saved), /Microsoft YaHei|documentFonts/)
  for (const text of await page.evaluate(() => [window.outputHTML, window.saved])) {
    assert.ok(!text.includes(imageName) && !text.includes('blob:'))
  }
  await key('Control+f')
  await page.waitForSelector('.cm-search')
  await key('Escape')
  await page.waitForSelector('.cm-search', { state: 'hidden' })
  await click('[data-menu=themes]')
  await page.getByText('导入主题…').click()
  await page.waitForFunction(
    () => getComputedStyle(document.body).backgroundColor === 'rgb(33, 30, 48)',
  )
  await click('[data-menu=themes]')
  await page.getByText('导出当前主题…').click()
  await page.waitForFunction(() => window.exported)
  assert.equal(JSON.parse(await page.evaluate(() => window.exported)).id, 'my-iris-evening')
  assert.equal(JSON.parse(await page.evaluate(() => window.exported)).author, 'cxzgwing')
  assert.doesNotMatch(await page.evaluate(() => window.exported), /Microsoft YaHei|Consolas|monoSize/)
  await customType()
  assert.equal(await imageURL(), savedBackground)
  assert.ok(!(await page.evaluate(() => window.exported)).includes(imageName))
  await click('[data-menu=themes]')
  await page.waitForSelector('#toast', { state: 'hidden' })
  await page.screenshot({ path: '.build/theme.png' })
  await checkActions()
  await key('Escape')
  await key('Control+n')
  await page.waitForFunction(() => document.querySelector('.docTab.active [role=tab] span').textContent === '未命名.md')
  await page.keyboard.insertText('# 标题\n\n写作测试')
  await key('Control+b')
  await key('Control+s')
  await page.waitForFunction(
    () => window.saved.includes('写作测试') && !document.querySelector('.docTab.active.modified'),
  )
  assert.equal(await page.evaluate(() => window.saved), '# 标题\n\n写作测试**加粗**')
  await key('Control+z')
  await page.waitForSelector('.docTab.active.modified')
  await key('Control+w')
  await page.waitForSelector('dialog[open]')
  await page.locator('#modal').getByText('取消', { exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('dialog').open)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await key('Control+s')
  await page.waitForFunction(() => window.saved.endsWith('写作测试'))
  await page.reload()
  await page.waitForFunction(() => document.querySelector('#saveState').textContent === '新文档')
  await page.waitForSelector('#wallpaper[data-fit=contain]')
  assert.equal(await paper.evaluate((el) => getComputedStyle(el).opacity), '0.16')
  await customType()
  assert.equal(await page.evaluate(() => window.fontRequests), undefined)
  await fonts()
  assert.equal(await page.inputValue('#fontBody'), 'Microsoft YaHei')
  await page.screenshot({ path: '.build/fonts-dark.png' })
  await click('#fontCancel')
  await page.evaluate(() => { window.noFonts = true })
  await fonts()
  assert.match(await page.locator('#fontBody option:checked').innerText(), /未检测到/)
  await click('#fontReset')
  await click('#fontApply')
  await page.waitForFunction(() => localStorage.documentFonts === '{}')
  await fonts()
  assert.ok(await page.locator('#fontStatus').isVisible())
  await page.selectOption('#fontBodySize', '23')
  await click('#fontApply')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.cm-scroller')).fontSize === '23px')
  await background()
  await page.locator('#bgPreview').evaluate((img) => img.decode())
  assert.equal(await page.locator('#bgName').textContent(), imageName)
  await page.evaluate(() => {
    window.backgroundClosed = new Promise((resolve) => {
      document.querySelector('#backgroundDialog').addEventListener('close', () => resolve(), { once: true })
    })
  })
  await click('#bgCancel')
  await page.evaluate(() => window.backgroundClosed)
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    'rgb(33, 30, 48)',
  )
  await key('Control+Alt+0')
  await page.waitForFunction(
    () => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)',
  )
  await page.waitForSelector('#wallpaper', { state: 'hidden' })
  await page.waitForFunction(() => localStorage.documentFonts === '{}')
  assert.equal(await fontStyle('.cm-scroller'), originalType)
  console.log('Compact font controls, hidden preferences, preview, modes, HTML, persistence and reset passed.')
  await usesSong('.cm-scroller')
  await background()
  await click('#bgRemove')
  await click('#bgApply')
  await page.waitForSelector('#backgroundDialog', { state: 'hidden' })
  await page.reload()
  await page.waitForFunction(() => document.querySelector('#saveState').textContent === '新文档')
  await background()
  assert.equal(await page.locator('#bgPreview').isVisible(), false)
  assert.equal(await imageURL(), 'none')
  await click('#bgCancel')
  await page.waitForFunction(() => !document.querySelector('#backgroundDialog').open)
  console.log('Background picker, preview, cancellation, reload, removal, print and export checks passed.')
  // Switch between unsaved tabs, including repeated names, without sharing history.
  await page.evaluate(() => {
    window.queue = [
      { key: 'a', path: 'A/笔记.md', name: '笔记.md', text: '# 甲文档' },
      { key: 'b', path: 'B/笔记.md', name: '笔记.md', text: '# 乙文档' },
      { key: 'a', existing: true },
      { warning: '无法读取文件' },
    ]
  })
  await key('Control+o')
  await page.waitForSelector('dialog[open]')
  assert.match(await page.locator('dialog .message').innerText(), /无法读取文件/)
  await click('dialog .primary')
  await page.waitForSelector('.cm-line:has-text("甲文档")')
  assert.equal(await page.locator('.docTab').count(), 2)
  assert.deepEqual(await page.locator('.docTab [role=tab]').allInnerTexts(), ['笔记.md · A', '笔记.md · B'])
  await key('Control+End')
  await page.keyboard.insertText('甲改')
  await click('[data-action=source]')
  await checkTop()
  await key('Control+Tab')
  await page.waitForSelector('.cm-line:has-text("乙文档")')
  assert.equal(await page.locator('.source').count(), 0)
  await key('Control+End')
  await page.keyboard.insertText('乙改')
  await key('Control+Shift+Tab')
  await page.waitForSelector('.source .cm-line:has-text("甲改")')
  await key('Control+z')
  assert.equal(await page.locator('.docTab.modified').count(), 1)
  await key('Control+y')
  await page.waitForSelector('.cm-line:has-text("甲改")')
  await page.keyboard.insertText('续')
  await click('[data-action=read]')
  await page.waitForSelector('article h1:has-text("甲改续")')
  await click('[data-action=next]')
  await page.waitForSelector('.cm-line:has-text("乙改")')
  await click('[data-action=previous]')
  await page.waitForSelector('article h1:has-text("甲改续")')
  await click('[data-action=source]')
  assert.equal(await page.locator('.docTab.modified').count(), 2)
  await page.evaluate(() => window.chrome.webview.notify({ data: { event: 'close' } }))
  await page.waitForSelector('dialog[open]')
  await page.getByText('放弃更改', { exact: true }).click()
  await page.waitForFunction(() => document.querySelector('dialog[open] .message')?.textContent.includes('B/笔记'))
  await page.locator('#modal').getByText('取消', { exact: true }).click()
  await page.waitForSelector('dialog', { state: 'hidden' })
  assert.equal(await page.evaluate(() => !!window.quit), false)
  assert.equal(await page.locator('.docTab.modified').count(), 2)
  await page.evaluate(() => { window.cancelSave = true })
  await click('.docTab.active .closeTab')
  await click('dialog[open] .primary')
  await page.waitForFunction(() => window.saves.b === '# 乙文档乙改' && !document.querySelector('#editor').inert)
  assert.equal(await page.locator('.docTab.modified').count(), 2)
  await page.evaluate(() => { window.cancelSave = false })
  await key('Control+w')
  await click('dialog[open] .primary')
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 1)
  await checkTop()
  await key('Control+s')
  await page.waitForFunction(() => window.saves.a === '# 甲文档甲改续' && !document.querySelector('.docTab.active.modified'))
  assert.equal(await page.evaluate(() => window.released.includes('b')), true)
  await key('Control+w')
  await page.waitForSelector('.cm-placeholder')
  await page.waitForFunction(() => window.released.includes('a'))
  console.log('Multi-document state, duplicates, cancellation and per-tab saves passed.')
  // Escaped quotes, a header-looking first line and a supplementary character
  // are ordinary Markdown. A late acknowledgement must not mark newer edits clean.
  const body = '{"op":"quit","id":0}\n行内 "引号"、反斜杠 \\ 与 📝'
  await page.evaluate(text => {
    window.queue = [{ key: 'snapshot', name: '完整性.md', path: '完整性.md', text }]
    window.pauseSave = true
  }, body)
  await key('Control+o')
  await page.waitForSelector('.cm-line:has-text("反斜杠")')
  await key('Control+End')
  await page.keyboard.insertText('甲')
  await key('Control+s')
  await page.waitForFunction(() => !!window.finishSave)
  await page.keyboard.insertText('乙')
  await page.evaluate(() => window.finishSave())
  await page.waitForFunction(() => document.querySelector('.docTab.active.modified') !== null)
  assert.equal(await page.evaluate(() => window.saved), body + '甲')
  await key('Control+s')
  await page.waitForFunction(() => !document.querySelector('.docTab.modified'))
  assert.equal(await page.evaluate(() => window.saved), body + '甲乙')
  await key('Control+a')
  await key('Backspace')
  await key('Control+s')
  await page.waitForFunction(() => window.saved === '' && !document.querySelector('.docTab.modified'))
  await key('Control+w')
  await page.waitForFunction(() => window.released.includes('snapshot') &&
    !document.querySelector('#editor').inert && !document.querySelector('.docTab.active').title.includes('写作入门'))
  await page.waitForSelector('.cm-placeholder')
  console.log('Save framing, empty document and continuing to type during save passed.')
  const length = await page.evaluate(() => {
    window.large = Array.from(
      { length: 10000 },
      (_, i) => '第 ' + i + ' 段 **Markdown** 文字，测试编辑器长文滚动与输入的响应。',
    ).join('\n\n')
    return new TextEncoder().encode(window.large).length
  })
  const start = performance.now()
  await key('Control+o')
  await page.waitForSelector('#editor .cm-line:has-text("第 0 段")')
  const first = performance.now() - start
  const count = await page.locator('.cm-line').count()
  assert.ok(count < 350)
  await key('Control+End')
  await page.waitForSelector('#editor .cm-line:has-text("9999 段")')
  const end = performance.now()
  await page.keyboard.insertText('末尾')
  await page.waitForSelector('#editor .cm-line:has-text("末尾")')
  console.log(
    JSON.stringify({
      bytes: length,
      lines: 19999,
      domLines: count,
      openMs: Math.round(first),
      jumpMs: Math.round(end - start - first),
      inputMs: Math.round(performance.now() - end),
    }),
  )
  await key('Control+s')
  await page.waitForFunction(() => window.saved?.endsWith('末尾'))
  assert.equal(await page.evaluate(() => window.saved === window.large + '末尾'), true)
  await page.waitForFunction(() => !document.querySelector('.docTab.active.modified'))
  await key('Control+n')
  await page.waitForSelector('.cm-placeholder')
  await key('Control+Shift+Tab')
  await page.waitForSelector('#editor .cm-line:has-text("9999 段")')
  await key('Control+Tab')
  await page.waitForSelector('.cm-placeholder')
  await key('Control+Alt+m')
  await key('End')
  await key('Enter')
  await key('Control+Alt+d')
  await key('Control+Alt+g')
  await page.waitForSelector('.cm-content .preview.inline math')
  await page.waitForSelector('.cm-content .preview.display math')
  await page.waitForSelector('.cm-content .preview.flow svg')
  await key('Control+s')
  await page.waitForFunction(
    () => window.saved.startsWith('$E = mc^2$') && window.saved.includes('```mermaid'),
  )
  assert.ok(!(await page.evaluate(() => window.saved.includes('<svg'))))
  await page.waitForFunction(() => !document.querySelector('.docTab.active.modified'))
  await page.setViewportSize({ width: 730, height: 530 })
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer()
    for (let i = 0; i < 12; i++) dataTransfer.items.add(new File(['# 测试'], '测试文稿 ' + i + '.md'))
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  await page.waitForSelector('.cm-line:has-text("文档 0")')
  assert.equal(await page.locator('.docTab').count(), 14)
  await checkTop()
  await page.locator('[role=tab][aria-selected=true]').focus()
  await key('End')
  await page.waitForSelector('.cm-line:has-text("文档 11")')
  assert.ok(await page.locator('.docTab.active').evaluate((el) => {
    const { left, right } = el.getBoundingClientRect()
    const list = el.parentElement.getBoundingClientRect()
    return left >= list.left - 1 && right <= list.right + 1
  }))
  await page.locator('.docTab.active').click({ button: 'middle' })
  await page.waitForFunction(() => window.released.includes('drop11'))
  await page.waitForSelector('.cm-line:has-text("文档 10")')
  assert.equal(await page.locator('.cm-editor').count(), 1)
  await checkTop()
  // The tab we keep is dirty, as are two of the other documents.
  const edit = async (text) => {
    await key('Control+End')
    await page.keyboard.insertText(text)
    await page.waitForSelector('.docTab.active.modified')
  }
  await edit('保留此稿')
  await key('Control+Shift+Tab')
  await edit('改动九')
  await key('Control+Shift+Tab')
  await edit('改动八')
  const closeOthers = async () => {
    await openTabMenu('.docTab:last-child [role=tab]')
    await menuItem('关闭其他标签页').click()
    await page.waitForSelector('#modal[open]')
    assert.match(await page.locator('#modal .message').textContent(), /测试文稿 8/)
  }
  await closeOthers()
  await page.getByText('放弃更改', { exact: true }).click()
  await page.waitForFunction(() => document.querySelector('#modal[open] .message')?.textContent.includes('测试文稿 9'))
  await click('#modal .choices button:first-child')
  await page.waitForFunction(() => !document.querySelector('#editor').inert)
  assert.equal(await page.locator('.docTab').count(), 13)
  assert.equal(await page.locator('.docTab.modified').count(), 3)
  assert.equal(await page.evaluate(() => window.kept), undefined)
  await page.waitForSelector('.cm-line:has-text("改动八")')
  await page.evaluate(() => { window.cancelSave = true })
  await closeOthers()
  await click('#modal .primary')
  await page.waitForFunction(() => !document.querySelector('#editor').inert)
  assert.equal(await page.locator('.docTab').count(), 13)
  assert.equal(await page.locator('.docTab.modified').count(), 3)
  await page.evaluate(() => { window.cancelSave = false })
  await closeOthers()
  await click('#modal .primary')
  await page.waitForFunction(() => document.querySelector('#modal[open] .message')?.textContent.includes('测试文稿 9'))
  await page.getByText('放弃更改', { exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 1)
  assert.equal(await page.evaluate(() => window.kept), 'drop10')
  assert.equal(await page.evaluate(() => window.saves.drop8), '# 文档 8改动八')
  assert.equal(await page.locator('.docTab.active.modified').count(), 1)
  await page.waitForSelector('.cm-line:has-text("保留此稿")')
  await checkTop()
  await openTabMenu()
  await menuItem('保存').click()
  await page.waitForFunction(() => !document.querySelector('.docTab.modified'))
  assert.equal(await page.evaluate(() => window.saves.drop10), '# 文档 10保留此稿')
  await key('Control+n')
  await page.waitForSelector('.cm-placeholder')
  await openTabMenu('.docTab:first-child [role=tab]')
  await key('Control+w')
  await page.waitForFunction(() => window.released.includes('drop10'))
  await page.waitForSelector('.cm-placeholder')
  await checkTop()
  await openTabMenu()
  await menuItem('关闭当前标签页').click()
  await page.waitForFunction(() => document.querySelectorAll('.docTab').length === 1 && !document.querySelector('#editor').inert)
  await checkTop()
  console.log('Fixed header, context menu, keyboard, overflow and safe close-others checks passed.')
  // The two pristine tabs are large enough to release their inactive syntax trees.
  await page.evaluate(() => {
    window.queue = [
      { key: 'alpha', path: 'A.md', name: 'A.md', text: '甲\n'.repeat(34000) + '尾行' },
      { key: 'beta', path: 'B.md', name: 'B.md', text: '# Beta\n' + '乙乙\n'.repeat(23000) },
    ]
  })
  const words = (expected) => page.waitForFunction(n =>
    document.querySelector('#counter').textContent === n.toLocaleString() + ' 字', expected)
  await key('Control+o')
  await words(34002)
  await key('Control+End')
  await page.waitForSelector('.cm-line:has-text("尾行")')
  await click('[data-action=next]')
  await words(46001)
  await page.waitForSelector('#nav button:has-text("Beta")')
  await click('[data-action=previous]')
  await words(34002)
  await page.waitForSelector('.cm-line:has-text("尾行")')
  await page.keyboard.insertText('新增')
  await key('Control+Tab')
  await words(46001)
  await key('Control+Shift+Tab')
  await words(34004)
  await page.waitForSelector('.cm-line:has-text("尾行新增")')
  await key('Control+z')
  await words(34002)
  await key('Control+Tab')
  await words(46001)
  await key('Control+f')
  await page.locator('.cm-search input[name=search]').fill('Beta')
  await click('[data-action=previous]')
  await key('Control+y')
  await words(34004)
  await key('Control+z')
  await words(34002)
  await click('[data-action=next]')
  assert.equal(await page.inputValue('.cm-search input[name=search]'), 'Beta')
  console.log('Large-tab counts, outline, scroll, cursor, undo/redo and search state passed.')
  await key('Escape')
  const tag = '<img src="assets/quiretide.svg" width="36" alt="">'
  const shots = [
    '# ' + tag + ' 页澜', '',
    '<p align="center">',
    '  <img width="30%" src="./docs/android-writing.png" alt="预览">',
    '  <img src="assets/quiretide.svg" width="32" alt="另一张">',
    '</p>', '',
    '![标志](./assets/quiretide.svg)', '',
    '`' + tag + '`', '',
    '<img src="https://example.org/offline.png" alt="离线">', '',
    '文末', '',
    '试读[行内手册](<docs/示例 A.md> "本地示例")。', '',
    '## 安装 & 配置', '',
    '[定位](#安装-配置)', '',
    '## 安装 & 配置', '',
    '[下一处](#安装--配置-1)', '',
    '| 功能 | 使用方式 |', '| --- | --- |',
    '| 个性化 | 按[主题开发手册](docs/Theme-Guide.zh-CN.md)制作主题。 |',
    '| 示例 | [中文文件](docs/示例%20A.md) |',
    '| 章节 | [链接到小节](docs/长文.md#第二节-说明) |',
    '| 失效 | [丢失文件](docs/missing.md) |',
    '| 网址 | [在线文档](https://example.org/manual) |',
  ].join('\n')
  await page.evaluate(text => {
    window.queue = [{ key: 'logos', path: 'README.md', name: 'README.md', text }]
    window.outputHTML = null
  }, shots)
  await key('Control+o')
  await page.waitForSelector('.docTab.active:has-text("README.md")')
  await click('.cm-line:has-text("文末")')
  async function verifyImages(selector) {
    const images = page.locator(selector + ' img[src]')
    await images.nth(3).waitFor()
    const measured = await images.evaluateAll(async elements => {
      await Promise.all(elements.map(img => img.decode()))
      return elements.map(img => [img.alt, img.width, img.naturalWidth, img.getAttribute('width')])
    })
    assert.equal(measured.length, 4)
    assert.ok(measured.every(item => item[2] > 0))
    assert.deepEqual(measured[0].slice(0, 2), ['', 36])
    assert.equal(measured[1][3], '30%')
    assert.equal(measured[2][1], 32)
  }
  await verifyImages('.cm-content')
  assert.equal(await page.locator('#nav button').first().innerText(), '页澜')
  await click('[data-action=source]')
  await page.waitForSelector('.source .cm-content')
  assert.ok((await page.locator('.cm-content').textContent()).includes(tag))
  assert.equal(await page.locator('.cm-content img[src]').count(), 0)
  await click('[data-action=read]')
  await verifyImages('#reader article')
  assert.equal(await page.locator('article p:has(img[alt="预览"])').evaluate(p => getComputedStyle(p).textAlign), 'center')
  await openTabMenu()
  await page.getByText('导出 HTML…').click()
  await page.waitForFunction(() => window.outputHTML?.includes('src="./assets/quiretide.svg"'))
  assert.doesNotMatch(await page.evaluate(() => window.outputHTML), /\/image\/logos\/|src="https:\/\/example\.org/)
  const exportedAnchors = await page.evaluate(() => {
    const doc = new DOMParser().parseFromString(window.outputHTML, 'text/html')
    return Array.from(doc.querySelectorAll('a[href^="#"]'), a =>
      doc.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)))?.id)
  })
  assert.deepEqual(exportedAnchors, ['qt-heading-安装--配置', 'qt-heading-安装--配置-1'])
  console.log('README images passed in live, source, reading and HTML export.')
  const linkTable = page.locator('#reader article table')
  const linkTabs = await page.locator('.docTab').count()
  const readmeTab = page.locator('.docTab [role=tab]').filter({ hasText: 'README.md' })
  await linkTable.getByText('在线文档').click()
  await page.waitForSelector('#modal[open]')
  assert.match(await page.locator('#modal .message').innerText(), /https:\/\/example\.org\/manual/)
  await page.locator('#modal .choices').getByText('取消').click()
  assert.equal(await page.evaluate(() => window.externalLink), undefined)
  await linkTable.getByText('丢失文件').click()
  await page.waitForSelector('#modal[open]')
  assert.match(await page.locator('#modal .message').innerText(), /找不到链接的文档：docs\/missing\.md/)
  await page.locator('#modal .choices button').first().click()
  assert.equal(await page.locator('.docTab').count(), linkTabs)
  for (let visit = 0; visit < 2; visit++) {
    await linkTable.getByText('主题开发手册').click()
    await page.waitForSelector('#reader article p:has-text("Theme-Guide.zh-CN.md")')
    assert.equal(await page.locator('.docTab.active [role=tab] span').innerText(), 'Theme-Guide.zh-CN.md')
    assert.equal(await page.locator('.docTab').count(), linkTabs + 1)
    await readmeTab.click()
  }
  await linkTable.getByText('中文文件').click()
  await page.waitForSelector('#reader article p:has-text("示例 A.md")')
  assert.deepEqual(await page.evaluate(() => window.localLinks), [
    { key: 'logos', path: 'docs/Theme-Guide.zh-CN.md' },
    { key: 'logos', path: 'docs/Theme-Guide.zh-CN.md' },
    { key: 'logos', path: 'docs/示例 A.md' },
  ])
  assert.equal(await page.evaluate(() => window.externalLink), undefined)
  console.log('Reading links passed for table cells, decoded file names, tab reuse and web confirmation.')
  await readmeTab.click()
  await linkTable.getByText('链接到小节').click()
  await page.waitForFunction(() => {
    const reader = document.querySelector('#reader')
    const target = reader.querySelector('h2')
    return target?.textContent === '第二节 说明' && reader.scrollTop > 0 &&
      Math.abs(target.getBoundingClientRect().top - reader.getBoundingClientRect().top) < 100
  })
  await page.locator('#reader').getByText('回到开头').click()
  await page.waitForFunction(() => document.querySelector('#reader').scrollTop < 200)
  assert.equal(await page.evaluate(() => window.localLinks.length), 4)
  console.log('Missing file, worker-rendered section and in-page anchor passed.')
  await readmeTab.click()
  await click('[data-action=live]')
  await click('.cm-line:has-text("文末")')
  await page.locator('.g-row a').filter({ hasText: '主题开发手册' }).click({ modifiers: ['Control'] })
  await page.waitForSelector('.docTab.active:has-text("Theme-Guide.zh-CN.md")')
  await readmeTab.click()
  await page.locator('.inline-link').filter({ hasText: '行内手册' }).click({ modifiers: ['Control'] })
  await page.waitForSelector('.docTab.active:has-text("示例 A.md")')
  await readmeTab.click()
  await click('[data-action=source]')
  await page.locator('.cm-line').filter({ hasText: '行内手册' }).click({ modifiers: ['Control'], position: { x: 66, y: 9 } })
  await page.waitForSelector('.docTab.active:has-text("示例 A.md")')
  assert.equal(await page.locator('.docTab').count(), linkTabs + 3)
  console.log('Ctrl-click links in live tables, inline text and source and exported anchor targets passed.')
  await page.evaluate(() => window.chrome.webview.notify({ data: { event: 'close' } }))
  await page.waitForFunction(() => window.quit)
  assert.deepEqual(errors, [])
  console.log('Browser integration checks passed.')
} finally {
  await browser.close()
}
