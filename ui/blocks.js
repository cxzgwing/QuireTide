import { StateEffect, StateField } from '@codemirror/state'
import { EditorView, Decoration, WidgetType } from '@codemirror/view'
import { watch, forget } from './previews.js'
import { isMobile } from './host.js'

export class Preview extends WidgetType {
  constructor(kind, source) {
    super()
    this.kind = kind
    this.source = source
  }
  eq(other) {
    return this.kind === other.kind && this.source === other.source
  }
  get estimatedHeight() {
    return this.kind === 'inline' ? -1 : this.kind === 'flow' ? 175 : 85
  }
  toDOM(view) {
    const el = document.createElement(this.kind === 'inline' ? 'span' : 'div')
    watch(el, this.kind, this.source, view)
    const edit = (e) => {
      if (e.button > 0) return
      e.preventDefault()
      const start = view.posAtDOM(el)
      const doc = view.state.doc
      const line = doc.lineAt(start)
      const pos =
        this.kind === 'inline'
          ? Math.min(start + 1, line.to)
          : /^(?:\$\$|\\\[).+/.test(line.text.trim())
            ? Math.min(start + 2, line.to)
            : Math.min(line.to + 1, doc.length)
      view.focus()
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
    }
    if (isMobile) {
      // A scroll through a formula must not focus it or summon the keyboard.
      el.setAttribute('role', 'button')
      el.setAttribute('aria-label', this.kind === 'flow' ? '编辑流程图' : '编辑公式')
      el.tabIndex = 0
      el.addEventListener('click', edit)
      el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') edit(e)
      })
    } else el.addEventListener('mousedown', edit)
    return el
  }
  destroy(el) {
    forget(el)
  }
}
const setBlocks = StateEffect.define(),
  focus = StateEffect.define()
const widgets = StateField.define({
  create() {
    return { all: Decoration.none, display: Decoration.none, focused: false, hidden: -1 }
  },
  update(old, tr) {
    let all = old.all,
      focused = old.focused
    if (tr.docChanged && all.size) {
      // Keep mapped widgets for untouched blocks, but never obscure an edit with stale output.
      tr.changes.iterChangedRanges((a, b) => {
        all = all.update({ filterFrom: a, filterTo: b, filter: () => false })
      })
      all = all.map(tr.changes)
    }
    for (const e of tr.effects) {
      if (e.is(setBlocks)) all = e.value
      if (e.is(focus)) focused = e.value
    }
    const at = tr.newSelection.main.head
    let hidden = -1
    if (focused && all.size)
      all.between(at, at, (a, b) => {
        if (a <= at && b >= at) hidden = a
      })
    if (all === old.all && hidden === old.hidden && focused === old.focused) return old
    const display =
      hidden < 0
        ? all
        : all.update({ filterFrom: hidden, filterTo: hidden, filter: (a) => a !== hidden })
    return { all, display, focused, hidden }
  },
})
export const blockTracking = [widgets, EditorView.focusChangeEffect.of((view, on) => focus.of(on))]
export const blockDisplay = EditorView.decorations.from(widgets, (s) => s.display)
export function publishBlocks(view, blocks) {
  const { state } = view,
    prior = state.field(widgets)
  if (!blocks.length && !prior.all.size && prior.focused === view.hasFocus) return
  const next = [],
    cursor = prior.all.iter()
  let changed = false
  for (const { from, to, kind } of blocks) {
    if (to - from > 17000) continue
    while (cursor.value && cursor.from < from) cursor.next()
    if (
      cursor.value &&
      cursor.from === from &&
      cursor.to === to &&
      cursor.value.spec.widget.kind === kind
    ) {
      next.push(cursor.value.range(from, to))
      cursor.next()
      continue
    }
    changed = true
    const raw = state.doc.sliceString(from, to).trim()
    const source = raw.includes('\n')
      ? raw.slice(raw.indexOf('\n') + 1, raw.lastIndexOf('\n')).trim()
      : raw.slice(2, -2).trim()
    if (source)
      next.push(
        Decoration.replace({ block: true, widget: new Preview(kind, source), inclusive: true }).range(
          from,
          to,
        ),
      )
  }
  if (!changed && next.length === prior.all.size && prior.focused === view.hasFocus) return
  view.dispatch({ effects: [focus.of(view.hasFocus), setBlocks.of(Decoration.set(next))] })
}
