import { createWorker, isMobile } from './host.js'
import { render } from './reading.js'
import { exportAnchors } from './links.js'
import { attach, detach, complete } from './previews.js'
let worker,
  resolve,
  version = 0,
  finished = Promise.resolve()
export function clearArticle(el) {
  version++
  worker?.terminate()
  worker = null
  resolve?.()
  resolve = null
  detach(el)
  el.replaceChildren()
}
export function showArticle(el, source, restore, key) {
  clearArticle(el)
  if (source.length < 64000) {
    el.innerHTML = render(source, false, key)
    attach(el)
    return
  }
  const id = version
  finished = new Promise((done) => {
    resolve = done
  })
  el.textContent = '正在排版…'
  let first = true
  const finish = (error) => {
    if (id !== version) return
    if (error) el.textContent = '排版失败，请切换到即时或源码模式。' + error
    worker.terminate()
    worker = null
    if (!error) restore()
    resolve()
    resolve = null
  }
  worker = createWorker('read-worker.js')
  worker.onerror = () => finish('请检查文档格式。')
  worker.onmessage = ({ data }) => {
    if (id !== version) return
    if (data.done || data.error) {
      finish(data.error)
      return
    }
    if (first) {
      el.replaceChildren()
      first = false
    }
    const template = document.createElement('template')
    template.innerHTML = data.html
    attach(template.content)
    el.append(template.content)
    // Apply backpressure: only request another fragment after this slice was inserted.
    setTimeout(() => {
      if (id === version && worker) worker.postMessage(null)
    }, 0)
  }
  worker.postMessage({ source, key, batchSize: isMobile ? 672 : 168 })
}
// Section links can target a heading beyond the first worker batch.
// A tab change or fresh render cancels the pending jump.
export async function afterArticle(callback) {
  const id = version
  await finished
  if (id === version) callback()
}
export async function readyToPrint(el) {
  await finished
  await complete(el)
  for (const image of el.querySelectorAll('img')) image.loading = 'eager'
  await Promise.allSettled([...el.querySelectorAll('img')].map((image) => image.decode()))
  await document.fonts.ready
}
export async function exportArticle(text, key) {
  const root = document.createElement('article')
  root.innerHTML = render(text, true, key)
  await complete(root)
  exportAnchors(root)
  return root.innerHTML
}
