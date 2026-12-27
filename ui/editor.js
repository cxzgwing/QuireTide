import { EditorState, Compartment, Facet, Prec, StateEffect } from '@codemirror/state'
import {
  EditorView,
  ViewPlugin,
  Decoration,
  WidgetType,
  keymap,
  drawSelection,
  lineNumbers,
  placeholder,
} from '@codemirror/view'
import {
  history,
  historyKeymap,
  defaultKeymap,
  indentWithTab,
  isolateHistory,
} from '@codemirror/commands'
import { searchKeymap, search } from '@codemirror/search'
import { syntaxTree, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { markdown, markdownKeymap } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { javascriptLanguage, typescriptLanguage } from '@codemirror/lang-javascript'
import { pythonLanguage } from '@codemirror/lang-python'
import { jsonLanguage } from '@codemirror/lang-json'
import { htmlLanguage } from '@codemirror/lang-html'
import { cssLanguage } from '@codemirror/lang-css'
import { cell, localImage, parseImageGroup, parseImageTag, inlineHref } from './reading.js'
import { inlineMath, unwrapInline } from './delimiters.js'
import { Preview, blockDisplay, blockTracking } from './blocks.js'
import { attach, detach } from './previews.js'
import { isMobile } from './host.js'

const languages = {
  js: javascriptLanguage,
  javascript: javascriptLanguage,
  ts: typescriptLanguage,
  typescript: typescriptLanguage,
  py: pythonLanguage,
  python: pythonLanguage,
  css: cssLanguage,
  json: jsonLanguage,
  html: htmlLanguage,
}
const mode = new Compartment()
const documentKey = Facet.define({ combine: ([key]) => key })
const refresh = StateEffect.define()
export function refreshImages(view) {
  view.dispatch({ effects: refresh.of(null) })
}
export function editorHref(view, event) {
  const anchor = event.target.closest('.g-row a[href], .g-head a[href]')
  if (anchor) return anchor.getAttribute('href')
  if (!event.target.closest('.cm-line')) return
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
  if (pos == null) return
  const { state } = view
  for (let n = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === 'Link' || n.name === 'Autolink')
      return inlineHref(state.sliceDoc(n.from, n.to))
  }
}
const syntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.bool, tags.tagName], color: 'var(--keyword)' },
    { tag: [tags.number, tags.attributeName], color: 'var(--number)' },
    { tag: [tags.string, tags.regexp], color: 'var(--string)' },
    { tag: [tags.comment, tags.processingInstruction, tags.meta], color: 'var(--muted)' },
    { tag: [tags.url, tags.link], color: 'var(--link)' },
    { tag: [tags.heading], color: 'var(--heading)', fontWeight: 'var(--headingWeight)' },
    { tag: tags.strong, fontWeight: 'bold' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
  ]),
)
class Glyph extends WidgetType {
  constructor(kind, text, at = 0) {
    super()
    Object.assign(this, { kind, text, at })
  }
  eq(other) {
    return this.kind === other.kind && this.text === other.text && this.at === other.at
  }
  toDOM(view) {
    const el = document.createElement(this.kind === 'task' ? 'input' : 'span')
    el.className = 'g-' + this.kind
    if (this.kind === 'task') {
      el.type = 'checkbox'
      el.checked = this.text !== '[ ]'
      el.setAttribute('aria-label', '切换任务')
      el.addEventListener('mousedown', (e) => e.preventDefault())
      el.addEventListener('change', () => {
        view.dispatch({
          changes: { from: this.at + 1, to: this.at + 2, insert: el.checked ? 'x' : ' ' },
          userEvent: 'input',
        })
      })
    } else if (this.kind === 'image') {
      const { url, alt, width, height, title } = JSON.parse(this.text)
      const image = document.createElement('img')
      image.alt = alt
      if (width) image.setAttribute('width', width.replace(/px$/, ''))
      if (height) image.setAttribute('height', height.replace(/px$/, ''))
      if (title) image.title = title
      image.loading = 'lazy'
      image.onerror = () => {
        const label = alt ? ' · ' + alt : ''
        if (isMobile) image.alt = '[图片' + label + '，可在文件菜单选择所在目录]'
        else el.textContent = '[未找到图片' + label + ']'
      }
      image.onload = () => {
        image.alt = alt
        view.requestMeasure()
      }
      image.src = url
      el.append(image)
    } else if (this.kind === 'row' || this.kind === 'head') {
      for (const c of JSON.parse(this.text)) {
        const span = document.createElement('span')
        span.innerHTML = cell(c, view.state.facet(documentKey))
        el.append(span)
      }
      attach(el, view)
    } else el.textContent = this.text
    return el
  }
  destroy(el) {
    if (this.kind === 'row' || this.kind === 'head') detach(el)
  }
  ignoreEvent() {
    return this.kind === 'task'
  }
}
function cursorLine(view) {
  return view.state.doc.lineAt(view.state.selection.main.head).number
}
// Decorations only touch visible syntax nodes. The document itself always stays Markdown.
export function decorate(view) {
  const { state } = view,
    { doc } = state,
    tree = syntaxTree(state)
  const out = [],
    lineKeys = new Set()
  const current = view.hasFocus ? cursorLine(view) : 0
  function lineClass(line, cls) {
    const key = line.from + cls
    if (lineKeys.has(key)) return
    lineKeys.add(key)
    out.push(Decoration.line({ class: cls }).range(line.from))
  }
  const mark = (a, b, cls) => {
    if (b > a) out.push(Decoration.mark({ class: cls }).range(a, b))
  }
  const replace = (a, b, widget) => {
    if (b > a) out.push(Decoration.replace({ widget }).range(a, b))
  }
  function imageWidget({ src, alt, width, height, title }) {
    const url = src && localImage(src, state.facet(documentKey))
    return url
      ? new Glyph('image', JSON.stringify({ url, alt, width, height, title }))
      : new Glyph('external', alt ? '[图片 · ' + alt + ']' : '[图片]')
  }
  // View-plugin replacements cannot span line breaks. Show a multiline tag's
  // source when editing any of its lines, and render its image just once.
  function imagePart(a, b, image, align) {
    const first = doc.lineAt(a)
    if (current >= first.number && current <= doc.lineAt(b).number) return
    for (let pos = a; pos < b;) {
      const line = pos === a ? first : doc.lineAt(pos)
      const end = Math.min(line.to, b)
      if (image && pos === a) {
        if (align) lineClass(line, 'image-' + align)
        replace(pos, end, imageWidget(image))
      } else {
        if (line.text.trim() === doc.sliceString(pos, end).trim()) lineClass(line, 'image-mark')
        replace(pos, end)
      }
      pos = line.to + 1
    }
  }
  function imageBlock(a, b) {
    // Lezer treats a standalone tag and the lines after it as one HTMLBlock.
    // Only handle a validated image paragraph or a run of leading images.
    const source = doc.sliceString(a, b)
    const group = parseImageGroup(source)
    if (group) {
      imagePart(a, a + source.indexOf('>') + 1)
      for (const image of group.images)
        imagePart(a + image.start, a + image.end, image, group.align)
      imagePart(a + source.lastIndexOf('<'), b)
      return
    }
    for (let pos = 0; pos < source.length;) {
      const image = parseImageTag(source, pos)
      if (!image) break
      imagePart(a + pos, a + image.end, image)
      pos = image.end
      while (pos < source.length && /\s/.test(source[pos])) pos++
    }
  }
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(n) {
        const a = n.from,
          b = n.to,
          name = n.name
        if (name === 'FencedCode' || name === 'CodeBlock') {
          if ((a < from && b <= from) || (a >= to && b > to)) return false
          const first = doc.lineAt(a).number,
            last = doc.lineAt(b).number
          for (
            let i = Math.max(first, doc.lineAt(from).number);
            i <= Math.min(last, doc.lineAt(to).number);
            i++
          ) {
            const line = doc.line(i)
            lineClass(
              line,
              'code-line' + (i === first ? ' code-top' : '') + (i === last ? ' code-bottom' : ''),
            )
            if (
              name === 'FencedCode' &&
              current !== i &&
              line.length < 500 &&
              (i === first || i === last)
            ) {
              const match = /^(\s*)(`{3,}|\x7e{3,})/.exec(line.text)
              if (match) replace(line.from, line.from + match[0].length)
            }
          }
          return false
        }
        if (a < from || b > to || b <= a || b - a > 10000) return
        const line = doc.lineAt(a),
          active = current === line.number
        if (line.length > 10000) return false
        if (name === 'InlineMath' && b <= line.to) {
          if (!active) replace(a, b, new Preview('inline', unwrapInline(doc.sliceString(a, b))))
          return false
        } else if (/^ATXHeading/.test(name)) {
          lineClass(line, 'title-line h' + name.slice(-1))
        } else if (name === 'HeaderMark' && !active) {
          replace(a, Math.min(b + (a - line.from <= 3 ? 1 : 0), line.to))
        } else if (name === 'QuoteMark') {
          lineClass(line, 'quote-line')
          if (!active) replace(a, line.text[b - line.from] === ' ' ? b + 1 : b)
        } else if (name === 'ListMark' && !active && b - a === 1) {
          const task = /^\s\[[xX ]\](\s|$)/.test(doc.sliceString(b, Math.min(line.to, b + 5)))
          replace(a, task ? Math.min(b + 1, line.to) : b, task ? undefined : new Glyph('bullet', '•'))
        } else if (name === 'TaskMarker' && !active) {
          const text = doc.sliceString(a, b)
          replace(a, b, new Glyph('task', text, a))
          if (text !== '[ ]') mark(b, line.to, 'checked')
        } else if (['EmphasisMark', 'StrikethroughMark', 'CodeMark'].includes(name) && !active) {
          replace(a, b)
        } else if (name === 'InlineCode' && b <= line.to) {
          mark(a, b, 'inline-code')
        } else if (name === 'HTMLBlock') {
          imageBlock(a, b)
        } else if (name === 'HTMLTag' && !active) {
          const image = parseImageTag(doc.sliceString(a, b))
          if (image && image.end === b - a) imagePart(a, b, image)
        } else if (name === 'Image' && b <= line.to && !active) {
          const target = n.node.getChild('URL')
          let src = target ? doc.sliceString(target.from, target.to) : ''
          if (src.startsWith('<') && src.endsWith('>')) src = src.slice(1, -1)
          const alt = doc.sliceString(a + 2, b).split(']')[0] || '图片'
          replace(a, b, imageWidget({ src, alt }))
          return false
        } else if (name === 'Link' && b <= line.to && !active) {
          // Keep visiting the label so linked images can render too.
          const close = n.node.getChildren('LinkMark')[1]
          if (close && close.from > a + 1) {
            replace(a, a + 1)
            mark(a + 1, close.from, 'inline-link')
            replace(close.from, b)
          }
        } else if (name === 'HorizontalRule' && !active) {
          replace(a, b, new Glyph('rule', ''))
        } else if (
          (name === 'TableHeader' || name === 'TableRow') &&
          b <= line.to &&
          !active &&
          b - a < 2000
        ) {
          const values = n.node.getChildren('TableCell').map((c) => doc.sliceString(c.from, c.to))
          if (values.length)
            replace(a, b, new Glyph(name === 'TableHeader' ? 'head' : 'row', JSON.stringify(values),
              state.facet(documentKey)?.revision ?? 0))
          return false
        } else if (name === 'TableDelimiter' && b - a > 1 && !active) {
          lineClass(line, 'table-divider')
          replace(a, b)
        }
      },
    })
  }
  return Decoration.set(out, true)
}
const live = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = decorate(view)
    }
    update(u) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.focusChanged ||
        (u.selectionSet &&
          u.startState.doc.lineAt(u.startState.selection.main.head).number !== cursorLine(u.view)) ||
        syntaxTree(u.state) !== syntaxTree(u.startState) ||
        u.transactions.some(tr => tr.effects.some(effect => effect.is(refresh)))
      )
        this.decorations = decorate(u.view)
    }
  },
  { decorations: (v) => v.decorations },
)
const extensions = (source) =>
  source ? [lineNumbers(), EditorView.editorAttributes.of({ class: 'source' })] : [blockDisplay, live]
// CodeMirror's immutable extensions (including the configured Markdown
// parser) are shared. Each EditorState still has its own history and search.
const common = [
  history(),
  blockTracking,
  // Native text selection retains the phone's drag handles and editing menu.
  isMobile ? [] : drawSelection(),
  EditorView.lineWrapping,
  placeholder('从这里开始书写…'),
  EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': 'Markdown 正文' }),
  markdown({
    extensions: [GFM, inlineMath],
    addKeymap: false,
    completeHTMLTags: false,
    codeLanguages: (s) =>
      Object.hasOwn(languages, s.toLowerCase()) ? languages[s.toLowerCase()] : null,
  }),
  Prec.high(keymap.of(markdownKeymap)),
  keymap.of([...historyKeymap, ...searchKeymap, indentWithTab, ...defaultKeymap]),
  search({ top: true }),
  syntax,
  EditorState.phrases.of({
    Find: '查找',
    Replace: '替换',
    next: '下一个',
    previous: '上一个',
    all: '全部',
    'match case': '区分大小写',
    'by word': '全词',
    regexp: '正则表达式',
    replace: '替换',
    'replace all': '全部替换',
    close: '关闭',
    'Go to line': '跳转到行',
    go: '跳转',
  }),
]
export function createState(text, source, onUpdate, key, selection) {
  return EditorState.create({
    doc: text,
    selection,
    extensions: [common, documentKey.of(key), mode.of(extensions(source)), EditorView.updateListener.of(onUpdate)],
  })
}
export function switchSource(view, source) {
  view.dispatch({ effects: mode.reconfigure(extensions(source)) })
}
export function format(view, kind) {
  const { from, to } = view.state.selection.main,
    doc = view.state.doc,
    value = doc.sliceString(from, to)
  const pairs = {
    bold: ['**', '**', '加粗'],
    italic: ['*', '*', '斜体'],
    strike: ['~~', '~~', '删除线'],
    inline: ['`', '`', '代码'],
    math: ['$', '$', 'E = mc^2'],
    link: ['[', '](https://)', '链接文字'],
    image: ['![', '](images/photo.png)', '图片说明'],
  }
  let a = from,
    b = to,
    insert,
    anchor,
    head
  if (pairs[kind]) {
    const [left, right, example] = pairs[kind],
      inner = value || example
    if (
      a >= left.length &&
      doc.sliceString(a - left.length, a) === left &&
      doc.sliceString(b, b + right.length) === right
    ) {
      a -= left.length
      b += right.length
      insert = value
      anchor = a
      head = a + value.length
    } else {
      insert = left + inner + right
      anchor = a + left.length
      head = anchor + inner.length
      if ((kind === 'link' || kind === 'image') && value) {
        anchor = head + 2
        head = a + insert.length - 1
      }
    }
  } else if (kind === 'display' || kind === 'flow') {
    const before = doc.lineAt(a).from === a ? '' : '\n\n'
    const open = kind === 'flow' ? '```mermaid\n' : '$$\n'
    const close = kind === 'flow' ? '\n```' : '\n$$'
    const content =
      value ||
      (kind === 'flow'
        ? 'flowchart LR\n  A([开始]) --> B{是否通过？}\n  B -->|是| C[完成]\n  B -->|否| D[修改]\n  D --> B'
        : '\\int_0^1 x^2\\,dx = \\frac{1}{3}')
    insert = before + open + content + close + '\n\n'
    anchor = head = a + insert.length
  } else if (kind === 'table' || kind === 'fence' || kind === 'rule') {
    const pre = doc.lineAt(a).from === a ? '' : '\n\n'
    const block =
      kind === 'table'
        ? '| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |'
        : kind === 'rule'
          ? '---'
          : '```js\n' + (value || '') + '\n```'
    insert = pre + block + '\n\n'
    anchor = head = kind === 'fence' ? a + pre.length + 6 : a + insert.length
  } else {
    const prefix = {
      h1: '# ',
      h2: '## ',
      h3: '### ',
      quote: '> ',
      ul: '- ',
      ol: '1. ',
      task: '- [ ] ',
      plain: '',
    }[kind]
    if (prefix === undefined) return
    a = doc.lineAt(from).from
    b = doc.lineAt(to > from ? to - 1 : to).to
    const lines = doc.sliceString(a, b).split('\n'),
      clear = lines.every((l) => l.startsWith(prefix)) && prefix
    insert = lines
      .map((l, i) =>
        clear
          ? l.slice(prefix.length)
          : (kind === 'ol' ? String(i + 1) + '. ' : prefix) +
            l.replace(/^(?:#{1,6} |> |[-*+] (?:\[[ xX]\] )?|\d+\. )/, ''),
      )
      .join('\n')
    anchor = head = a + insert.length
  }
  view.dispatch({
    changes: { from: a, to: b, insert },
    selection: { anchor, head },
    scrollIntoView: true,
    userEvent: 'input',
    annotations: isolateHistory.of('full'),
  })
  view.focus()
}
