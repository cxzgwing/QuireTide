import { createWorker } from './host.js'
// One serial queue per engine. Repeated requests share the same pending job.
// Keep only a bounded amount of markup, without retaining rendered DOM trees.
const cache = new Map(),
  active = new Map()
let chars = 0
function remember(key, result) {
  const size = key.length + (result.html || result.error || '').length
  if (size > 192000) return
  while (cache.size && (chars + size > 384000 || cache.size >= 96)) {
    const first = cache.keys().next().value
    chars -= cache.get(first).size
    cache.delete(first)
  }
  cache.set(key, { result, size })
  chars += size
}
function engine(name) {
  const queue = []
  let thread, job, watchdog, idle
  function stop() {
    clearTimeout(idle)
    thread?.terminate()
    thread = null
  }
  function finish(result, reset = false) {
    clearTimeout(watchdog)
    if (reset) stop()
    if (!job) return
    const { key, resolve } = job
    job = null
    active.delete(key)
    if (result && !reset) remember(key, result)
    resolve(result)
    pump()
  }
  function pump() {
    if (job) return
    if (!queue.length) {
      idle = setTimeout(stop, 15000)
      return
    }
    clearTimeout(idle)
    job = queue.shift()
    if (!job.users.some((needed) => needed())) {
      queueMicrotask(() => finish(null))
      return
    }
    try {
      if (!thread) {
        thread = createWorker(name + '-worker.js')
        thread.onmessage = ({ data }) => finish(data)
        thread.onerror = (e) => {
          e.preventDefault()
          finish({ error: '无法启动排版模块' }, true)
        }
      }
      watchdog = setTimeout(() => finish({ error: '排版耗时过长，请简化内容' }, true), 4000)
      thread.postMessage({ kind: job.kind, source: job.source })
    } catch (e) {
      finish({ error: e.message }, true)
    }
  }
  return {
    add(item) {
      queue.push(item)
      pump()
    },
    release() {
      if (!job) stop()
    },
  }
}
const math = engine('math'),
  flow = engine('flow')
function request(kind, source, needed) {
  const key = kind + ':' + source,
    cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    return Promise.resolve(cached.result)
  }
  const prior = active.get(key)
  if (prior) {
    prior.users.push(needed)
    return prior.promise
  }
  let resolve
  const promise = new Promise((done) => (resolve = done))
  const item = { key, kind, source, promise, resolve, users: [needed] }
  active.set(key, item)
  const renderer = kind === 'flow' ? flow : math
  renderer.add(item)
  return promise
}
export function releasePreviews() {
  math.release()
  flow.release()
  cache.clear()
  chars = 0
}
const state = new WeakMap()
const ready = new Set()
let frame = 0
function paint(el, data, result) {
  if (state.get(el) !== data) return
  if (result.error) {
    el.textContent = data.source
    el.title = result.error
    el.classList.add('preview-error')
  } else el.innerHTML = result.html
  el.removeAttribute('aria-busy')
  el.style.minHeight = ''
  el.style.width = ''
  el.style.display = ''
  data.rendered = true
  data.view?.requestMeasure()
}
function flush() {
  const until = performance.now() + 4
  for (const el of ready) {
    ready.delete(el)
    const data = state.get(el)
    if (data?.near && data.result && el.isConnected) paint(el, data, data.result)
    if (data) data.result = null
    if (performance.now() >= until) break
  }
  frame = ready.size ? requestAnimationFrame(flush) : 0
}
const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const el = entry.target,
        data = state.get(el)
      if (!data) continue
      data.near = entry.isIntersecting
      if (!data.near) {
        if (!data.view && data.rendered && !data.keep) {
          if (data.kind === 'inline') {
            el.style.display = 'inline-block'
            el.style.width = entry.boundingClientRect.width + 'px'
          }
          el.style.minHeight = entry.boundingClientRect.height + 'px'
          el.replaceChildren()
          data.rendered = false
        }
        continue
      }
      if (data.pending || data.rendered) continue
      data.pending = true
      const needed = () => data.near && state.get(el) === data && el.isConnected
      request(data.kind, data.source, needed).then((result) => {
        data.pending = false
        if (!result || !needed() || data.keep) return
        data.result = result
        ready.add(el)
        if (!frame) frame = requestAnimationFrame(flush)
      })
    }
  },
  { rootMargin: '340px 0px' },
)
export function watch(el, kind, source, view) {
  el.className = 'preview ' + kind
  el.setAttribute('aria-busy', 'true')
  el.textContent = kind === 'inline' ? source : kind === 'flow' ? '流程图…' : '公式…'
  el.title = view ? '点击编辑原文' : ''
  state.set(el, { kind, source, view })
  observer.observe(el)
}
export function forget(el) {
  observer.unobserve(el)
  ready.delete(el)
  state.delete(el)
}
export function attach(root, view) {
  for (const el of root.querySelectorAll('[data-preview]'))
    watch(el, el.dataset.preview, el.textContent, view)
}
export function detach(root) {
  for (const el of root.querySelectorAll('[data-preview]')) forget(el)
}
export async function complete(root) {
  let until = performance.now() + 6
  for (const el of root.querySelectorAll('[data-preview]')) {
    const data = state.get(el) || { kind: el.dataset.preview, source: el.textContent }
    data.keep = true
    if (data.rendered) continue
    state.set(el, data)
    const result = await request(data.kind, data.source, () => true)
    el.className = 'preview ' + data.kind
    paint(el, data, result)
    if (performance.now() >= until) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      until = performance.now() + 6
    }
  }
}
