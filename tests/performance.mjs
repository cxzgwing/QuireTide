// Reproduce the two workloads without a profiler. Use installed Chrome/Edge.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { Text } from '@codemirror/state'
import { analyze } from '../ui/scan.js'
import { performance } from 'node:perf_hooks'
import { readFileSync } from 'node:fs'
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)]
const source = Array.from(
  { length: 10000 },
  (_, i) => '第 ' + i + ' 段 **Markdown** 文字，测试编辑器长文滚动与输入的响应。',
).join('\n\n')
const done = (doc) => {
  const it = analyze(doc)
  let r
  do {
    r = it.next()
  } while (!r.done)
  return r.value
}
let doc = Text.of(source.split('\n'))
assert.equal(done(doc).rescanned, 19999)
const times = [],
  lines = []
for (let i = 0; i < 35; i++) {
  const at = doc.line(1 + 2 * ((i * 997) % 10000)).to
  doc = doc.replace(at, at, Text.of(['新']))
  const t = performance.now(),
    r = done(doc)
  if (i >= 5) {
    times.push(performance.now() - t)
    lines.push(r.rescanned)
  }
}
assert.ok(Math.max(...lines) <= 128)
const metrics = {
  bytes: Buffer.byteLength(source),
  lines: 19999,
  medianRescanned: median(lines),
  maxRescanned: Math.max(...lines),
  medianScanMs: +median(times).toFixed(3),
}
if (process.argv[2]) {
  const old = await import(
    new URL(process.argv[2], 'file:///' + process.cwd().replace(/\\/g, '/').replace(/^\//, '') + '/')
  )
  const oldTimes = []
  let original = Text.of(source.split('\n'))
  for (let i = 0; i < 35; i++) {
    const at = original.line(1 + 2 * ((i * 997) % 10000)).to
    original = original.replace(at, at, Text.of(['新']))
    const text = original.toString(),
      t = performance.now()
    const out = old.scan(text)
    if (i >= 5) oldTimes.push(performance.now() - t)
    if (i === 34) assert.equal(out.words, done(doc).words)
  }
  metrics.previousMedianScanMs = +median(oldTimes).toFixed(3)
}
console.log('Analysis', JSON.stringify(metrics))
const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 830 } })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  const requests = []
  await page.route('https://quiretide.invalid/**', (r) => {
    const part = new URL(r.request().url()).pathname.slice(1) || 'index.html'
    requests.push(part)
    if (!/^(?:app.js|app.css|index.html|quiretide\.svg|(?:math|read|flow)-worker.js)$/.test(part))
      return r.fulfill({ status: 404 })
    return r.fulfill({ path: '.build/' + part })
  })
  await page.addInitScript((customFonts) => {
    if (customFonts) localStorage.documentFonts = JSON.stringify({
      font: 'Microsoft YaHei', monoFont: 'Consolas', fontSize: 20, monoSize: 16, lineHeight: 1.6,
    })
    window.jobs = {}
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (data, ...rest) {
      if (data?.kind) window.jobs[data.kind] = (window.jobs[data.kind] || 0) + 1
      return send.call(this, data, ...rest)
    }
    window.chrome.webview = {
      addEventListener(k, fn) {
        this.notify = fn
      },
      postMessage(msg) {
        msg = JSON.parse(msg)
        if (msg.op === 'fontNames') throw new Error('Unexpected font enumeration during editing')
        if (!msg.id) return
        const result = {
          path: 'local.md',
          name: 'local.md',
          recent: [],
          text: msg.op === 'open' ? window.next : '# 一般文档\n\n测试普通输入',
        }
        setTimeout(() => this.notify({ data: { id: msg.id, result } }), 0)
      },
    }
  }, !!process.env.QUIRETIDE_TEST_FONTS)
  await page.goto('https://quiretide.invalid/')
  await page.waitForSelector('nav button')
  if (process.env.QUIRETIDE_TEST_FONTS) {
    assert.equal(await page.locator('.cm-scroller').evaluate((e) => getComputedStyle(e).fontSize), '20px')
    console.log('Local font preferences enabled')
  }
  if (process.env.QUIRETIDE_TEST_BACKGROUND) {
    await page.locator('[data-menu=themes]').click()
    await page.getByText('背景图片…', { exact: true }).click()
    await page.locator('#bgFile').setInputFiles(process.env.QUIRETIDE_TEST_BACKGROUND)
    await page.locator('#bgApply').click()
    await page.waitForSelector('#backgroundDialog', { state: 'hidden' })
    await page.waitForSelector('#wallpaper')
    console.log('Document background enabled')
  }
  assert.equal(page.workers().length, 0)
  assert.ok(!requests.some((r) => r.includes('worker')))
  const open = async (text) => {
    await page.evaluate((text) => (window.next = text), text)
    await page.keyboard.press('Control+o')
  }
  await open(source)
  await page.waitForSelector('.cm-line:has-text("第 0 段")')
  await page.waitForFunction(() => !document.querySelector('#counter').textContent.includes('统计'))
  const plainLines = await page.locator('.cm-line').count()
  assert.equal(page.workers().length, 0)
  const section =
    '段落 $a^2+b^2=c^2$\n\n$$\n\\frac{1}{2}\n$$\n\n```mermaid\nflowchart LR\nA[开始] --> B{审核}\nB -->|通过| C[结束]\n```\n\n'
  await open('# 图表压力测试\n\n' + section.repeat(1000) + '文档末尾')
  await page.waitForSelector('.cm-content .flow svg')
  await page.waitForSelector('.cm-content .display math')
  await page.waitForSelector('.cm-content .inline math')
  const sample = await page.evaluate(async () => {
    const scroller = document.querySelector('.cm-scroller')
    const peaks = []
    for (let i = 0; i < 20; i++) {
      scroller.scrollTop = (i / 19) * (scroller.scrollHeight - scroller.clientHeight)
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      peaks.push(document.querySelectorAll('.cm-content .preview').length)
    }
    return { peakPreviews: Math.max(...peaks), jobs: window.jobs }
  })
  assert.ok(sample.peakPreviews < 100)
  await page.keyboard.press('Control+End')
  await page.waitForSelector('.cm-line:has-text("文档末尾")')
  await page.keyboard.insertText('仍可输入')
  await page.waitForSelector('.cm-line:has-text("仍可输入")')
  assert.deepEqual(sample.jobs, { inline: 1, display: 1, flow: 1 })
  // Measure the synchronous edit and its microtasks inside the browser, without the
  // cross-process automation round trip or frame-presentation delay.
  const keyTimes = await page.evaluate(async () => {
    const durations = []
    for (let i = 0; i < 65; i++) {
      await new Promise((done) => requestAnimationFrame(done))
      const before = performance.now()
      if (!document.execCommand('insertText', false, '字')) throw Error('Insertion failed')
      await Promise.resolve()
      await Promise.resolve()
      if (i >= 5) durations.push(performance.now() - before)
    }
    return durations.sort((a, b) => a - b)
  })
  assert.ok(
    await page.evaluate(() =>
      document.querySelector('.cm-content').textContent.includes('字'.repeat(65)),
    ),
  )
  console.log(
    'Input processing ms',
    JSON.stringify({ median: median(keyTimes), p95: keyTimes[56], max: keyTimes[59] }),
  )
  await page.keyboard.press('Control+Shift+p')
  await page.waitForSelector('article .preview.flow svg')
  await page
    .waitForFunction(() => document.querySelector('article')?.textContent.includes('仍可输入'))
    .catch(async (e) => {
      console.log(
        await page.evaluate(() => [
          document.querySelector('article')?.textContent.slice(-300),
          document.querySelectorAll('article .flow').length,
        ]),
      )
      throw e
    })
  await page.waitForTimeout(600)
  const inReading = await page.locator('article .preview.flow svg').count()
  assert.ok(inReading < 30)
  await page.keyboard.press('Control+Shift+p')
  await page.waitForSelector('.cm-content')
  const until = Date.now() + 21000
  while (page.workers().length && Date.now() < until) await page.waitForTimeout(400)
  assert.equal(page.workers().length, 0)
  assert.deepEqual(errors, [])
  if (process.env.QUIRETIDE_TEST_BACKGROUND)
    assert.ok(await page.locator('#wallpaper').isVisible())
  console.log(
    'Viewport',
    JSON.stringify({
      plainLines,
      ...sample,
      readingSvgs: inReading,
      workersAfterIdle: page.workers().length,
    }),
  )
} finally {
  await browser.close()
}
