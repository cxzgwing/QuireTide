import MarkdownIt from 'markdown-it'
import { inlineEnd, unwrapInline, mathStart, fenceKind } from './delimiters.js'
const md = new MarkdownIt({ html: false, linkify: false, typographer: false })
const escape = md.utils.escapeHtml
function slot(kind, source) {
  const tag = kind === 'inline' ? 'span' : 'div'
  return `<${tag} data-preview="${kind}" class="preview ${kind}">${escape(source)}</${tag}>`
}
md.inline.ruler.before('escape', 'inline_math', (s, silent) => {
  const end = inlineEnd(s.src, s.pos)
  if (end < 0 || end > s.posMax) return false
  if (!silent) s.push('inline_math', '', 0).content = unwrapInline(s.src.slice(s.pos, end))
  s.pos = end
  return true
})
md.renderer.rules.inline_math = (ts, i) => slot('inline', ts[i].content)
md.block.ruler.before(
  'fence',
  'display_math',
  (s, start, end, silent) => {
    if (s.sCount[start] - s.blkIndent >= 4) return false
    const line = (i) => s.src.slice(s.bMarks[i] + s.tShift[i], s.eMarks[i])
    const opening = mathStart(line(start))
    if (!opening) return false
    let last = start,
      body = opening.body
    if (!opening.one) {
      last++
      while (last < end && line(last).trim() !== opening.end) {
        if (s.eMarks[last] - s.bMarks[start] > 17000) return false
        last++
      }
      if (last >= end) return false
      body = s.getLines(start + 1, last, s.blkIndent, false).trim()
    }
    if (!body) return false
    if (silent) return true
    s.line = last + 1
    const token = s.push('display_math', '', 0)
    token.map = [start, s.line]
    token.content = body
    return true
  },
  { alt: ['paragraph', 'reference', 'blockquote', 'list'] },
)
md.renderer.rules.display_math = (ts, i) => slot('display', ts[i].content)
const codeFence = md.renderer.rules.fence
md.renderer.rules.fence = (ts, i, ...args) => {
  const kind = fenceKind(ts[i].info)
  return kind ? slot(kind, ts[i].content.trim()) : codeFence(ts, i, ...args)
}

// Parse images without enabling raw HTML. Only the known fields below can
// reach the renderer, with text escaped and dimensions checked separately.
const imageAttr = /\s+([a-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/iy
function size(value) {
  const parts = /^(\d{1,5}(?:\.\d{1,3})?)(%|px)?$/i.exec(value?.trim())
  if (!parts) return ''
  const n = Number(parts[1]), percent = parts[2] === '%'
  return n > 0 && n <= (percent ? 100 : 16384) ? n + (percent ? '%' : 'px') : ''
}
export function parseImageTag(source, offset = 0) {
  if (source[offset] !== '<' || !/^<img\s/i.test(source.slice(offset, offset + 5))) return null
  const tag = source.slice(offset, offset + 8192)
  const attrs = Object.create(null)
  let pos = 4
  for (;;) {
    imageAttr.lastIndex = pos
    const m = imageAttr.exec(tag)
    if (!m) break
    pos = imageAttr.lastIndex
    const name = m[1].toLowerCase()
    if (!['src', 'alt', 'title', 'width', 'height'].includes(name)) continue
    if (name in attrs) return null
    const value = (m[4] && tag[pos] === '>' && m[4].endsWith('/'))
      ? m[4].slice(0, -1) : (m[2] ?? m[3] ?? m[4] ?? '')
    attrs[name] = value.replace(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, md.utils.unescapeAll)
  }
  const end = /^\s*\/?>/.exec(tag.slice(pos))
  if (!end || !attrs.src) return null
  return {
    end: offset + pos + end[0].length, src: attrs.src.trim(),
    alt: attrs.alt ?? '', title: attrs.title ?? '',
    width: size(attrs.width), height: size(attrs.height),
  }
}

// GitHub READMEs often put screenshots in a centered paragraph. Recognize
// only a complete wrapper whose content consists exclusively of image tags.
export function parseImageGroup(source) {
  const open = /^\s*<p(?:\s+align\s*=\s*(["']?)(left|center|right)\1)?\s*>/i.exec(source)
  if (!open) return null
  const images = []
  let pos = open[0].length
  for (;;) {
    while (pos < source.length && /\s/.test(source[pos])) pos++
    if (source[pos] !== '<') return null
    if (source[pos + 1] === '/') break
    const image = parseImageTag(source, pos)
    if (!image) return null
    images.push({ start: pos, ...image })
    pos = image.end
  }
  if (!images.length || !/^<\/p\s*>\s*$/i.test(source.slice(pos))) return null
  return { align: open[2]?.toLowerCase() || 'left', images }
}

// Only native hosts resolve paths, under an authorized document or image root.
export function localImage(path, key, exporting = false) {
  try {
    if (/[?#]|%2f|%5c/i.test(path)) return ''
    const value = decodeURIComponent(path)
    if (
      !value ||
      /[:\\?\x00-\x1f\x7f]/.test(value) ||
      !/\.(png|webp|jpe?g|gif|bmp|svg)$/i.test(value)
    )
      return ''
    const parts = []
    let up = 0
    for (const segment of value.split('/')) {
      if (!segment) return ''
      if (segment === '.') continue
      if (segment === '..') {
        if (parts.length) parts.pop()
        else if (++up > 31 || !key?.id || !(key.parentDepth >= up)) return ''
      } else parts.push(encodeURIComponent(segment))
    }
    const relative = parts.join('/')
    if (exporting) return (up ? '../'.repeat(up) : './') + relative
    const id = key?.id ?? key
    const revision = key?.revision ? '?rev=' + encodeURIComponent(key.revision) : ''
    // Never put ".." in a WebView route. The browser would resolve it
    // before the host gets to check the owner and its directory grant.
    const prefix = up ? '/parent-image/' + encodeURIComponent(id) + '/' + up + '/'
      : '/image/' + (id ? encodeURIComponent(id) + '/' : '')
    return prefix + relative + revision
  } catch {
    return ''
  }
}
function renderImage({ src, alt, width, height, title }, env) {
  const url = localImage(src, env.key, env.export)
  if (!url) return `<span class="image-alt">[图片 · ${escape(alt || '未加载')}]</span>`
  let attrs = title ? ` title="${escape(title)}"` : ''
  if (width) attrs += ` width="${width.replace(/px$/, '')}"`
  if (height) attrs += ` height="${height.replace(/px$/, '')}"`
  return `<img src="${escape(url)}" alt="${escape(alt)}"${attrs} loading="lazy">`
}
md.renderer.rules.image = (tokens, i, opts, env) => {
  const token = tokens[i], src = token.attrGet('src')
  return renderImage({ src, alt: token.content || src || '图片', title: token.attrGet('title') }, env)
}
md.inline.ruler.before('html_inline', 'local_image', (s, silent) => {
  const image = parseImageTag(s.src, s.pos)
  if (!image || image.end > s.posMax) return false
  if (!silent) s.push('local_image', '', 0).meta = image
  s.pos = image.end
  return true
})
md.renderer.rules.local_image = (tokens, i, opts, env) => renderImage(tokens[i].meta, env)
const base = md.renderer.rules.text
md.renderer.rules.text = (tokens, i, opts, env, slf) => {
  if (i === 0 && env.task && /^\[[ xX]\] /.test(tokens[i].content)) {
    const text = tokens[i].content
    return (
      '<input type="checkbox" disabled ' +
      (text[1] === ' ' ? '' : 'checked') +
      '> ' +
      escape(text.slice(4))
    )
  }
  return base(tokens, i, opts, env, slf)
}
md.core.ruler.after('inline', 'note-lines', (state) => {
  for (let i = 0; i < state.tokens.length; i++) {
    const t = state.tokens[i]
    if (t.type === 'heading_open') {
      t.attrSet('data-line', String(t.map[0] + 1))
      // Math preview text changes when typeset or scrolled out of view.
      const children = state.tokens[i + 1]?.children
      if (children?.some(c => c.type === 'inline_math'))
        t.attrSet('data-anchor-text', children.filter(c => c.type !== 'image').map(c => c.content).join(''))
    }
    if (t.type === 'inline' && state.tokens[i - 1]?.type === 'paragraph_open' && /^<p[\s>]/i.test(t.content)) {
      const group = parseImageGroup(t.content)
      if (group) {
        state.tokens[i - 1].attrSet('style', 'text-align:' + group.align)
        t.children = t.children.filter(c => c.type === 'local_image' || c.type === 'softbreak')
      }
    }
    if (
      t.type === 'inline' &&
      state.tokens[i - 2]?.type === 'list_item_open' &&
      /^\[[ xX]\] /.test(t.content)
    ) {
      state.tokens[i - 2].attrSet('class', 'task')
      t.children[0].type = 'checktext'
    }
  }
})
md.renderer.rules.checktext = (tokens, i, opts, env, slf) =>
  md.renderer.rules.text(tokens, i, opts, { ...env, task: true }, slf)
export function render(text, exporting = false, key) {
  return md.render(text, { export: exporting, key })
}
export function* chunks(text, key, batchSize = 168) {
  const env = { key },
    tokens = md.parse(text, env)
  let start = 0
  for (let i = 0; i < tokens.length; i++) {
    // Keep the first paint small, then batch work to reduce relayouts.
    if (i - start >= (start ? batchSize : 168) && tokens[i].level === 0 && tokens[i].nesting !== 1) {
      yield md.renderer.render(tokens.slice(start, i + 1), md.options, env)
      start = i + 1
    }
  }
  if (start < tokens.length) yield md.renderer.render(tokens.slice(start), md.options, env)
}
export function cell(text, key) {
  return md.renderInline(text, { key })
}
// Parse only the clicked span. Link titles, escapes and angle brackets
// then follow exactly the same rules as in the reading view.
export function inlineHref(source) {
  const tokens = md.parseInline(source, {})[0]?.children
  return tokens?.find(token => token.type === 'link_open')?.attrGet('href')
}
