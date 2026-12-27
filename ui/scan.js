import { mathStart, fenceKind } from './delimiters.js'
import { parseImageTag } from './reading.js'

// A CodeMirror Text leaf is immutable. Keep only counts and sparse delimiter/heading
// events, not another copy of the Markdown. Unreferenced leaves can be collected.
const summaries = new WeakMap()
const word =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{Script=Latin}\p{N}\p{Script=Cyrillic}\p{Script=Greek}]+(?:['’_-][\p{Script=Latin}\p{N}]+)*|[\p{L}]/gu
const markerStart = /^ {0,3}(`{3,}|\x7e{3,}|#{1,6}(?=[ \t])|\$\$|\\\[|\\\])/
// Do not let the source of a leading logo displace the heading in the outline.
function headingLabel(text) {
  if (text[0] !== '<') return text
  const image = parseImageTag(text)
  return image ? (text.slice(image.end).trimStart() || image.alt) : text
}
function summarize(lines) {
  let words = 0,
    at = 0
  const events = []
  for (const line of lines) {
    word.lastIndex = 0
    while (word.test(line)) words++
    const m = markerStart.exec(line)
    if (m) {
      const marker = m[1],
        rest = line.slice(m[0].length).trim()
      const event = { at, end: at + line.length, marker, empty: !rest }
      if (marker[0] === '#')
        event.title =
          headingLabel(rest)
            .slice(0, 180)
            .replace(/\s+#+\s*$/, '')
            .replace(/[*_`~]/g, '')
            .trim() || '无标题'
      else if (marker[0] === '`' || marker[0] === '~') event.kind = fenceKind(rest)
      else {
        const start = mathStart(line)
        event.close = start?.end
        event.one = start?.one
      }
      events.push(event)
    }
    at += line.length + 1
  }
  return { words, events }
}
function accumulator() {
  let fence = null,
    math = null,
    words = 0,
    total = 0
  const headings = [],
    blocks = []
  function add(summary, offset) {
    words += summary.words
    for (const e of summary.events) {
      const { marker } = e,
        at = offset + e.at,
        end = offset + e.end
      if (fence) {
        if (e.empty && marker[0] === fence.marker[0] && marker.length >= fence.marker.length) {
          if (fence.kind) blocks.push({ from: fence.at, to: end, kind: fence.kind })
          fence = null
        }
      } else if (math) {
        if (e.empty && marker === math.close) {
          blocks.push({ from: math.at, to: end, kind: 'display' })
          math = null
        }
      } else if (marker[0] === '`' || marker[0] === '~') fence = { at, marker, kind: e.kind }
      else if (e.one) blocks.push({ from: at, to: end, kind: 'display' })
      else if (e.close) math = { at, close: e.close }
      else if (e.title) {
        total++
        if (headings.length < 1500) headings.push({ at, title: e.title, level: marker.length })
      }
    }
  }
  return { add, result: () => ({ words, total, headings, blocks }) }
}
export function scan(text) {
  const a = accumulator()
  a.add(summarize(text.split('\n')), 0)
  return a.result()
}
function* leaves(doc) {
  if (doc.children) for (const child of doc.children) yield* leaves(child)
  else yield doc
}
export function* analyze(doc) {
  const a = accumulator()
  let offset = 0,
    rescanned = 0
  for (const leaf of leaves(doc)) {
    let summary = summaries.get(leaf)
    if (!summary) {
      summary = summarize(leaf.iterLines())
      summaries.set(leaf, summary)
      rescanned += leaf.lines
    }
    a.add(summary, offset)
    offset += leaf.length + 1
    yield
  }
  return { ...a.result(), rescanned }
}
// A newline can never occur inside a word. Scan the unopened string with
// exactly the editor's tokenizer, without splitting it into lines or trees.
// Each iterator has its own lastIndex, independent of foreground edits.
const markers = new RegExp(markerStart, 'm')
export function* countUnopened(text) {
  const token = new RegExp(word)
  let words = 0
  while (token.test(text)) {
    if (++words % 4096 === 0) yield
  }
  return { words, plain: !markers.test(text) }
}

// Idle callbacks may be unavailable. Yield between bounded slices and leave
// an extra frame for editing before doing work for an inactive tab.
function deferIdle(fn, timeout) {
  if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
    const id = requestIdleCallback(fn, timeout ? { timeout } : undefined)
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(fn, timeout ? 0 : 16)
  return () => clearTimeout(id)
}
// Only one idle task exists for the entire batch. No editor, DOM, or worker
// is created for an unopened tab. Large inputs stay on the lazy path.
let cancelWarm
export function warmCounts(files, active) {
  cancelWarm?.()
  files = files.slice()
  let index = 0, it
  function next() {
    while (index < files.length) {
      const file = files[index]
      if (file !== active && file.words == null && typeof file.text === 'string' &&
          file.text.length <= 2 * 1024 * 1024) {
        it = countUnopened(file.text)
        cancelWarm = deferIdle(step)
        return
      }
      index++
    }
    cancelWarm = null
  }
  function step(deadline) {
    const end = performance.now() + 3
    do {
      const r = it.next()
      if (r.done) {
        Object.assign(files[index++], r.value)
        next()
        return
      }
    } while (performance.now() < end && (!deadline || deadline.timeRemaining() > 1))
    cancelWarm = deferIdle(step)
  }
  next()
}

let timer, cancelIdle
export function cancelAnalysis() {
  clearTimeout(timer)
  cancelIdle?.()
  cancelIdle = null
}
export function scheduleAnalysis(doc, callback, immediate = false) {
  cancelAnalysis()
  const it = analyze(doc)
  const step = (deadline) => {
    cancelIdle = null
    const until = performance.now() + 4
    do {
      const r = it.next()
      if (r.done) {
        callback(r.value)
        return
      }
    } while (performance.now() < until && (!deadline || deadline.timeRemaining() > 1))
    if (immediate) timer = setTimeout(step, 0)
    else cancelIdle = deferIdle(step, 90)
  }
  timer = immediate ? setTimeout(step, 0)
    : setTimeout(() => { cancelIdle = deferIdle(step, 60) }, 100)
}
