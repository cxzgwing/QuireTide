import { isMobile, connect, buffers, post, acceptDrop, resource } from './host.js'
import { recover, scheduleDraft, flushDrafts, discard } from './recovery.js'
import './app.css'
import './preview.css'
import { chooseBackground, closeBackground, hideBackground, restoreBackground } from './background.js'
import { chooseFonts, closeFonts } from './font-settings.js'
import guide from './start.md'
import sample from '../examples/formulas-and-flow.md'
import { EditorView } from '@codemirror/view'
import { openSearchPanel, closeSearchPanel, searchPanelOpen, getSearchQuery } from '@codemirror/search'
import { undo, redo } from '@codemirror/commands'
import { createState, format, switchSource, editorHref, refreshImages } from './editor.js'
import { showArticle, clearArticle, readyToPrint, exportArticle, afterArticle } from './article.js'
import { parseLink, linkedHeading } from './links.js'
import { publishBlocks } from './blocks.js'
import { cancelAnalysis, scheduleAnalysis, warmCounts } from './scan.js'
import { releasePreviews } from './previews.js'
import { builtins, validate, tokens, apply, fontPreferences } from './themes.js'
import { renderTabs } from './tabbar.js'
import { icon } from './icons.js'
import { installPhone, drawer, drawerShown } from './mobile.js'
import mobileGuide from './start-mobile.md'

const start = isMobile ? mobileGuide : guide
const $ = (s) => document.querySelector(s),
  all = (s) => document.querySelectorAll(s)
const popup = $('#popup'),
  dialog = $('#modal')
const pending = new Map()
let serial = 0,
  busy = true,
  toastTimer,
  mode = 'live',
  lastEdit = 'live',
  tab = 'outline'
let clean,
  dirty = false,
  current = null,
  custom = [],
  theme,
  zoom = 100,
  items = [],
  outline = [],
  selected = -1
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releasePreviews()
    if (isMobile) flushDrafts()
  }
})
const store = {
  get(k, fallback) {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? fallback
    } catch {
      return fallback
    }
  },
  set(k, value) {
    try {
      localStorage.setItem(k, JSON.stringify(value))
    } catch {
      toast('无法写入本机偏好，设置仅在本次打开时生效。')
    }
  },
}
function call(op, data = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial
    pending.set(id, { resolve, reject })
    try {
      post({ op, id, ...(current ? { key: current.key } : {}), ...data })
    } catch (error) {
      pending.delete(id)
      reject(error)
    }
  })
}
let pendingDrop = false
function receive(data) {
  if (data.event) {
    if (isMobile && data.event === 'flush') return flushDrafts()
    if (isMobile && data.event === 'back') {
      if (closeFonts() || closeBackground()) return
      if (dialog.open) return dialog.close('-1')
      if (!popup.hidden) return closeMenu()
      if (drawerShown()) return drawer(false)
      if (busy) return
      if (searchPanelOpen(view.state)) return closeSearchPanel(view)
      if (document.body.classList.contains('focus')) return run('focus')
      if (mode === 'read') return run(lastEdit)
      flushDrafts()
      return post({ op: 'minimize' })
    }
    if (data.event === 'close' && (closeFonts() || closeBackground())) return
    if (data.event === 'close' && dialog.open) {
      dialog.close()
      return
    }
    if (isMobile && data.event === 'drop' && (busy || dialog.open)) {
      pendingDrop = true
      return
    }
    if (isMobile && data.event !== 'close' && ($('#fontDialog').open || $('#backgroundDialog').open)) return
    run(data.event, data.arg, menuFile)
    return
  }
  const p = pending.get(data.id)
  if (!p) return
  pending.delete(data.id)
  if (data.error) p.reject(new Error(data.error))
  else p.resolve(data.result)
}
connect(receive)
function toast(text) {
  clearTimeout(toastTimer)
  $('#toast').textContent = text
  $('#toast').hidden = false
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 2200)
}
function button(label, fn, key = '', shortcut = '') {
  const b = document.createElement('button')
  if (key) b.innerHTML = icon(key)
  const span = document.createElement('span')
  span.textContent = label
  b.append(span)
  if (shortcut && !isMobile) {
    const k = document.createElement('kbd')
    k.textContent = shortcut
    b.append(k)
  }
  b.onclick = fn
  return b
}
function ask(title, message, actions = ['知道了'], style = '') {
  return new Promise((resolve) => {
    dialog.className = style
    dialog.querySelector('h2').textContent = title
    dialog.querySelector('.message').textContent = message
    const choices = dialog.querySelector('.choices')
    choices.replaceChildren()
    for (const [i, label] of actions.entries()) {
      const b = button(label, () => dialog.close(String(i)))
      if (i === actions.length - 1) b.className = 'primary'
      choices.append(b)
    }
    dialog.onclose = () => resolve(Number(dialog.returnValue))
    dialog.returnValue = '-1'
    dialog.showModal()
  })
}

for (const i of all('i[data-i]')) i.outerHTML = icon(i.dataset.i)
const tools = [
  ['undo', '撤销  Ctrl + Z'],
  ['redo', '重做  Ctrl + Y'],
  '|',
  ['headings', '段落样式', 'down'],
  '|',
  ['bold', '加粗  Ctrl + B'],
  ['italic', '斜体  Ctrl + I'],
  ['strike', '删除线  Alt + Shift + 5'],
  ['inline', '行内代码  Ctrl + E', 'code'],
  '|',
  ['ul', '列表', 'list'],
  ['ol', '有序列表', 'ordered'],
  ['task', '任务列表'],
  ['quote', '引用'],
  '|',
  ['link', '链接  Ctrl + K'],
  ['image', '图片'],
  ['table', '表格'],
  ['math', '插入公式', 'math'],
  ['flow', '插入 Mermaid 流程图  Ctrl + Alt + G'],
  '|',
  ['search', '查找与替换  Ctrl + F'],
]
for (const t of tools) {
  if (t === '|') {
    $('#tools').insertAdjacentHTML('beforeend', '<div class="divider"></div>')
    continue
  }
  const [id, label, key] = t,
    b = document.createElement('button')
  b.title = label
  b.setAttribute('aria-label', b.title)
  if (id === 'math') {
    b.dataset.menu = id
    b.innerHTML = icon(key)
  } else if (id === 'headings') {
    b.dataset.menu = id
    b.innerHTML = '正文' + icon(key)
  } else {
    b.dataset.action = id
    b.innerHTML = icon(key || id)
  }
  if (['strike', 'ol', 'image', 'redo'].includes(id)) b.className = 'optional'
  $('#tools').append(b)
}
function setZoom(value) {
  zoom = Math.max(70, Math.min(180, value))
  document.body.style.setProperty('--zoom', zoom / 100)
  $('#zoom').textContent = zoom + '%'
  store.set('zoom', zoom)
  view.requestMeasure()
}
let localFonts = fontPreferences(store.get('documentFonts', {}))
function setFonts(prefs, active = theme) {
  store.set('documentFonts', prefs)
  localFonts = prefs
  setTheme(active)
}
function setTheme(t) {
  apply(t, localFonts)
  theme = t
  store.set('active', t.id)
  if (view) view.requestMeasure()
}
// CodeMirror's Android EditContext can retain a previous document's selection
// across setState(). Use its contenteditable IME path for our shared view.
if (isMobile) EditorView.EDIT_CONTEXT = false
const view = new EditorView({ state: createState('', false, onChange), parent: $('#editor') })
if (isMobile) installPhone(view)
// Only the active tab owns a view. Untouched large documents can rebuild
// their syntax trees from the original text without retaining a second copy.
const files = []
function register(file) {
  if (file.recent) items = file.recent
  delete file.recent
  if (file.existing) {
    const existing = files.find((f) => f.key === file.key)
    if (!existing) throw Error('无法定位已打开的文档。')
    if (file.locationChanged || (file.parentDepth != null && file.parentDepth !== existing.images.parentDepth)) {
      existing.images.parentDepth = file.parentDepth ?? 0
      existing.images.revision++
      if (current === existing) refreshLocation()
    }
    return existing
  }
  if (!file.path && !file.welcome) {
    const names = new Set(files.map((f) => f.name))
    for (let i = 2; names.has(file.name); i++) file.name = '未命名 ' + i + '.md'
  }
  file.mode = 'live'
  file.images = { id: file.key, revision: 0, parentDepth: file.parentDepth ?? 0 }
  file.dirty = isMobile && !!file.imported
  if (file.dirty) {
    file.recovered = true
    // A failed Android write already has a private snapshot. Back up that
    // independent copy to IndexedDB only once the user actually edits it.
    if (!file.beforeSave) scheduleDraft(file, file.text)
  }
  files.push(file)
  return file
}
function activate(file) {
  if (!file || !files.includes(file)) return
  if (file === current) {
    warmCounts(files, current)
    if (!isMobile && mode !== 'read') view.focus()
    renderTabs(files, current, run)
    return
  }
  clearTimeout(toastTimer)
  $('#toast').hidden = true
  const atOrigin = !view.scrollDOM.scrollTop && !view.scrollDOM.scrollLeft
  if (current) {
    const state = view.state
    if (current.text != null && !searchPanelOpen(state) && !getSearchQuery(state).search) {
      // Keep the immutable line tree only, not the parser, decorations or
      // another flat copy. Very high line counts stay in compact string form.
      if (state.doc.lines <= 50000) current.text = state.doc
      // Reuse an intact state on rapid back-and-forth switches, but never
      // keep its parse tree alive solely for this cache.
      if (typeof WeakRef === 'function') current.resume = new WeakRef(state)
      current.selection = state.selection
    } else {
      current.state = state
      current.clean = clean
      delete current.text
    }
    current.mode = mode
    current.lastEdit = lastEdit
    if (mode === 'read') {
      const reader = $('#reader')
      current.ratio = reader.scrollTop / Math.max(1, reader.scrollHeight - reader.clientHeight)
      clearArticle(reader.querySelector('article'))
    } else current.scroll = atOrigin ? null : view.scrollSnapshot()
  }
  current = file
  mode = file.mode === 'read' ? file.lastEdit : file.mode
  lastEdit = mode
  const state = file.state || file.resume?.deref() ||
    createState(file.text, mode === 'source', onChange, file.images, file.selection)
  clean = file.clean || state.doc
  delete file.state
  delete file.resume
  delete file.clean
  delete file.selection
  if (state.doc.length < 65536) delete file.text
  if (!$('#reader').hidden) {
    $('#reader').hidden = true
    $('#editor').hidden = false
    setReadingLayout(false)
  }
  if ($('#modes .on')?.dataset.action !== mode)
    for (const b of all('#modes button')) b.classList.toggle('on', b.dataset.action === mode)
  view.setState(state)
  if (tab !== 'outline' || outline.length || !$('#nav .empty')) {
    outline = []
    setTab('outline')
  }
  updateTitle(file.dirty)
  updatePosition()
  cancelAnalysis()
  showCount(file.words)
  if (!file.plain || file.words == null) scheduleAnalysis(state.doc, updateAnalysis, true)
  warmCounts(files, current)
  if (file.mode === 'read') setMode('read', file.ratio)
  else {
    if (!isMobile && (!file.welcome || file.dirty) && !view.hasFocus) view.focus()
    if (file.scroll) view.dispatch({ effects: file.scroll })
    else if (!atOrigin) {
      view.scrollDOM.scrollTop = 0
      view.scrollDOM.scrollLeft = 0
    }
  }
}
async function release(file) {
  await call('release', { key: file.key })
  if (isMobile) await discard(file)
  files.splice(files.indexOf(file), 1)
  warmCounts(files, current)
}
async function openBatch(first) {
  const warnings = []
  let target
  for (let file = first; file; file = await call('next')) {
    if (file.warning) warnings.push(file.warning)
    else {
      const added = register(file)
      target ??= added
    }
    if (!file.remaining) break
  }
  if (!files.length) target = register(await call('new'))
  if (target && current?.placeholder && !dirty && !current.path && !view.state.doc.length)
    await release(current)
  if (target) activate(target)
  if (warnings.length) await ask('未能打开以下文档', warnings.join('\n\n'))
}
async function closeTab(file) {
  if (!files.includes(file)) return
  const previous = current
  if (file.dirty) {
    activate(file)
    if (!(await mayLose())) return
  }
  const index = files.indexOf(file)
  await release(file)
  if (file === current) {
    const next = previous !== file ? previous :
      files[Math.min(index, files.length - 1)] || register({ ...(await call('new')), placeholder: true })
    activate(next)
  } else renderTabs(files, current, run)
}
// Delay releasing any document until all prompts succeed. A later cancellation
// must preserve even the tabs marked for discard.
async function confirmChanges(candidates) {
  for (const file of candidates) {
    if (!file?.dirty) continue
    activate(file)
    if (!(await mayLose())) return false
  }
  return true
}
async function closeOthers(keep) {
  if (files.length < 2 || !files.includes(keep)) return
  const previous = current
  try {
    if (!(await confirmChanges(files.filter((file) => file !== keep)))) return
    await call('releaseOthers', { key: keep.key })
    if (isMobile) await Promise.all(files.filter(file => file !== keep).map(discard))
    files.splice(0, files.length, keep)
    activate(keep)
  } finally {
    if (files.length > 1 && current !== previous) activate(previous)
  }
}
async function quit() {
  if (await confirmChanges([current, ...files.filter((f) => f !== current)])) {
    if (isMobile) await Promise.all(files.map(discard))
    post({ op: 'quit' })
  }
}
function updateTitle(value) {
  current.dirty = dirty = value
  renderTabs(files, current, run)
  $('#encoding').textContent = current.encoding || 'UTF-8'
  $('#saveState').textContent = dirty
    ? '有未保存的更改'
    : current.path
      ? '已保存'
      : current.welcome
        ? '入门文档'
        : '新文档'
  post({ op: 'status', dirty, name: current.name || '未命名.md' })
}
function updatePosition() {
  const { doc, selection } = view.state,
    pos = selection.main.head,
    line = doc.lineAt(pos)
  $('#position').textContent =
    mode === 'read' ? '阅读模式' : `行 ${line.number}　列 ${pos - line.from + 1}`
  highlight(pos)
}
function onChange(u) {
  if (u.docChanged) {
    current.placeholder = false
    // Never restore the original text or a cached count after any edit,
    // even when an undo or a save later clears the modified flag.
    delete current.text
    delete current.words
    delete current.plain
    // Structural comparison is cheap while typing when the lengths differ.
    const changed = !!current.recovered || u.state.doc.length !== clean.length || !u.state.doc.eq(clean)
    if (changed !== dirty) updateTitle(changed)
    if (isMobile) scheduleDraft(current, u.state.doc)
    scheduleAnalysis(u.state.doc, updateAnalysis)
  }
  if (u.docChanged || u.selectionSet) updatePosition()
}
function showCount(words) {
  const counter = $('#counter')
  counter.textContent = words == null ? '统计中' : words.toLocaleString() + ' 字'
  counter.title = words == null ? '' : view.state.doc.lines + ' 行 · ' + view.state.doc.length + ' 个 UTF-16 代码单元'
}
function updateAnalysis(data) {
  current.words = data.words
  current.plain = data.total === 0 && data.blocks.length === 0
  showCount(data.words)
  publishBlocks(view, data.blocks)
  const changed =
    outline.length !== data.headings.length ||
    outline.some((h, i) => h.title !== data.headings[i].title || h.level !== data.headings[i].level)
  outline = data.headings
  if (changed) {
    if (tab === 'outline') setTab(tab, data.total)
  }
}
function highlight(pos) {
  if (tab !== 'outline') return
  let lo = 0,
    hi = outline.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (outline[m].at <= pos) lo = m + 1
    else hi = m
  }
  const i = Math.max(0, lo - 1)
  if (selected === i) return
  const nav = $('#nav')
  nav.children[selected]?.classList.remove('on')
  nav.children[i]?.classList.add('on')
  selected = i
}
function jump(at) {
  if (isMobile) drawer(false)
  const pos = Math.min(at, view.state.doc.length)
  if (mode === 'read') {
    const line = view.state.doc.lineAt(pos).number
    afterArticle(() => {
      const target = $('#reader [data-line="' + line + '"]')
      if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' })
      highlight(pos)
    })
  } else {
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 32 }),
    })
    if (!isMobile) view.focus()
  }
}
function setTab(id, total = 0) {
  tab = id
  selected = -1
  for (const b of all('.tabs button')) b.classList.toggle('on', b.dataset.action === id)
  const nav = $('#nav'),
    prev = nav.scrollTop
  nav.replaceChildren()
  const list = tab === 'outline' ? outline : items
  if (!list.length) {
    const hint = document.createElement('div')
    hint.className = 'empty'
    hint.textContent =
      tab === 'outline'
        ? '输入 # 和空格创建标题，大纲会自动出现在这里。'
        : '打开或保存的文档会列在这里。'
    nav.append(hint)
  }
  for (const [i, entry] of list.entries()) {
    const b =
      tab === 'outline'
        ? button(entry.title, () => jump(outline[i].at))
        : button(entry.name, () => run('openRecent', entry.path), 'file')
    b.title = isMobile ? entry.name || entry.title : entry.path || entry.title
    if (tab === 'outline') {
      b.style.setProperty('--indent', entry.level - 1)
      if (entry.level === 1) b.className = 'root'
    }
    nav.append(b)
  }
  if (tab === 'recent' && list.length)
    nav.append(button('清空最近记录', () => run('clearRecent'), 'trash'))
  if (total > outline.length) nav.append('仅显示前 1,500 个标题')
  if (tab === 'outline') {
    nav.scrollTop = prev
    highlight(view.state.selection.main.head)
  }
}
let scrollRatio = 0
function setReadingLayout(reading) {
  document.body.classList.toggle('read', reading)
  $('#tools').inert = reading
}
function setMode(next, restoredRatio, refresh = false) {
  if (!refresh && mode === next) return
  const reader = $('#reader'),
    isRead = next === 'read'
  if (isRead) {
    const s = view.scrollDOM
    scrollRatio = restoredRatio ?? s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight)
    if (!refresh) lastEdit = mode
    showArticle(reader.querySelector('article'), view.state.doc.toString(), () => {
      if (!reader.hidden && reader.scrollTop === 0 && scrollRatio > 0)
        reader.scrollTo({
          top: scrollRatio * (reader.scrollHeight - reader.clientHeight),
          behavior: 'instant',
        })
    }, current.images)
  } else if (mode === 'read') {
    scrollRatio = reader.scrollTop / Math.max(1, reader.scrollHeight - reader.clientHeight)
    clearArticle(reader.querySelector('article'))
  }
  $('#editor').hidden = isRead
  reader.hidden = !isRead
  setReadingLayout(isRead)
  if (isRead)
    reader.scrollTo({
      top: scrollRatio * (reader.scrollHeight - reader.clientHeight),
      behavior: 'instant',
    })
  else {
    if ((mode === 'read' ? lastEdit : mode) !== next) switchSource(view, next === 'source')
    view.requestMeasure()
    if (!isMobile) view.focus()
    if (mode === 'read') {
      const owner = current
      requestAnimationFrame(() => {
        if (current !== owner || mode === 'read') return
        const s = view.scrollDOM
        s.scrollTop = scrollRatio * (s.scrollHeight - s.clientHeight)
      })
    }
  }
  mode = next
  for (const b of all('#modes button')) b.classList.toggle('on', b.dataset.action === mode)
  updatePosition()
}
function followLink(href) {
  const link = parseLink(href)
  if (!link) return toast('支持相对路径的 Markdown、TXT 文档、章节和 HTTP(S) 网页链接')
  if (link.web) {
    if (link.web.startsWith(location.origin + '/')) return toast('无法打开应用内部地址')
    return run('linkOut', link.web)
  }
  return run('openLink', link)
}
$('#reader').onclick = (e) => {
  const a = e.target.closest('a[href]')
  if (!a) return
  e.preventDefault()
  followLink(a.getAttribute('href'))
}
// In the editor, plain clicks still position the caret. Capture modifier
// clicks before CodeMirror can replace a rendered table with its source.
const modified = e => e.ctrlKey && e.button === 0 && !e.altKey && !e.shiftKey
$('#editor').addEventListener('mousedown', e => {
  if (!modified(e) || !editorHref(view, e)) return
  e.preventDefault()
  e.stopPropagation()
}, true)
$('#editor').addEventListener('click', e => {
  if (e.target.closest('a[href]')) e.preventDefault()
  if (!modified(e)) return
  const href = editorHref(view, e)
  if (href) {
    e.preventDefault()
    e.stopPropagation()
    followLink(href)
  }
}, true)
function refreshLocation() {
  refreshImages(view)
  if (mode === 'read') {
    // The reading worker may still hold the previous image revision.
    const reader = $('#reader')
    setMode('read', reader.scrollTop / Math.max(1, reader.scrollHeight - reader.clientHeight), true)
  }
}
async function selectFolder() {
  if (!await call('folderAccess')) return false
  current.images.parentDepth = 0
  current.images.revision++
  refreshLocation()
  return true
}
async function openLink({ path, fragment }) {
  if (path) {
    let result = await call('openLink', { path })
    if (isMobile && result?.needsFolder) {
      const choice = await ask('选择文档目录',
        '请在系统选择器中选择「' + current.name + '」所在的文件夹，允许页澜读取其中的文档和图片。将打开「' + path + '」。',
        ['取消', '选择目录'])
      if (choice !== 1 || !await selectFolder()) return
      result = await call('openLink', { path })
    }
    if (!result) return
    if (!result.key) throw Error(result.warning || '无法打开链接，请检查文档所在目录。')
    const destination = register(result)
    if (!result.existing && mode === 'read') {
      destination.mode = 'read'
      destination.lastEdit = 'live'
      destination.ratio = 0
    }
    activate(destination)
  }
  if (fragment === null) return
  if (mode !== 'read') setMode('read')
  afterArticle(() => {
    const heading = fragment && linkedHeading(all('#reader article [data-line]'), fragment)
    if (!fragment || (!heading && fragment.toLowerCase() === 'top')) {
      $('#reader').scrollTo({ top: 0, behavior: 'instant' })
      highlight(0)
      return
    }
    if (!heading) return toast('未找到章节「' + fragment.slice(0, 80) + '」')
    // Smooth scrolling across thousands of virtualized paragraphs can
    // stop at an estimated layout offset as their heights change.
    heading.scrollIntoView({ block: 'start', behavior: 'instant' })
    highlight(view.state.doc.line(Number(heading.dataset.line)).from)
  })
}
async function save(as = false) {
  const snapshot = view.state.doc
  const metadata = await call('save', { as, text: snapshot.toString() })
  if (!metadata) return false
  const relocated = metadata.locationChanged || metadata.path !== current.path
  Object.assign(current, {
    name: metadata.name, path: metadata.path, encoding: metadata.encoding,
    welcome: false, template: null, placeholder: false,
  })
  items = metadata.recent
  clean = snapshot
  if (relocated) {
    current.images.parentDepth = metadata.parentDepth ?? 0
    current.images.revision++
    refreshLocation()
  }
  delete current.recovered
  delete current.imported
  updateTitle(!view.state.doc.eq(clean))
  if (isMobile && !dirty) await discard(current)
  if (tab === 'recent') setTab('recent')
  toast('已保存 ' + metadata.name)
  return !dirty
}
async function mayLose() {
  if (!dirty) return true
  const choice = await ask('保存更改？', '“' + (isMobile ? current.name : current.path || current.name) + '” 中的更改尚未保存。', [
    '取消',
    '放弃更改',
    '保存',
  ])
  return choice === 1 || (choice === 2 && (await save()))
}
async function importTheme() {
  const content = await call('importTheme')
  if (!content) return
  let t
  try {
    t = validate(JSON.parse(content))
  } catch (e) {
    await ask('无法导入主题', e.message)
    return
  }
  if (
    custom.some((c) => c.id === t.id) &&
    (await ask('替换已导入的主题？', t.name + ' 具有相同的主题 ID。', ['取消', '替换'])) !== 1
  )
    return
  const next = [...custom.filter((c) => c.id !== t.id), t]
  store.set('themes', next)
  custom = next
  setTheme(t)
  toast('已导入并应用「' + t.name + '」')
}
async function exportHTML() {
  const css = await resource('app.css')
  const vars = Object.entries(tokens(theme, localFonts))
    .map(([k, v]) => '--' + k + ':' + v)
    .join(';')
  const html =
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \u0027none\u0027; img-src \u0027self\u0027; style-src \u0027unsafe-inline\u0027">' +
    '<title>Markdown</title><style>' +
    css +
    ':root{' +
    vars +
    '}html,body{height:auto;overflow:auto}</style><body><article class="prose">' +
    (await exportArticle(view.state.doc.toString(), current.images)) +
    '</article></body></html>'
  if (await call('html', { text: html })) toast('已导出 HTML')
}
async function run(action, arg, target) {
  closeMenu()
  if (busy || dialog.open || (target && !files.includes(target))) return
  if (action === 'tabMenu') return menu(arg.tab, arg)
  if (isMobile) {
    if (action === 'side') return drawer(!drawerShown())
    if (drawerShown() && !['outline', 'recent', 'clearRecent'].includes(action)) drawer(false)
  }
  busy = true
  const lock = ['close', 'closeTab', 'closeOthers', 'drop', 'openRecent', 'openLink', 'open', 'new', 'demo', 'welcome'].includes(action)
  if (lock) $('#editor').inert = true
  try {
    // A right click alone does not switch documents. Only commands operating
    // on the editor content need to make the target the active view.
    if (target && target !== current && ['save', 'saveAs', 'html', 'print', 'share', 'folderAccess'].includes(action))
      activate(target)
    if (action === 'close') await quit()
    else if (isMobile && action === 'share') {
      await call('share', { text: view.state.doc.toString(), name: current.name })
    } else if (isMobile && action === 'folderAccess') {
      if (await selectFolder()) toast('已更新文档和图片目录')
    } else if (action === 'toggleSource') setMode(mode === 'source' ? 'live' : 'source')
    else if (action === 'toggleRead') setMode(mode === 'read' ? lastEdit : 'read')
    else if (action === 'closeTab') await closeTab(target || arg || current)
    else if (action === 'closeOthers') await closeOthers(target || current)
    else if (action === 'activate') activate(arg)
    else if (action === 'next' || action === 'previous') {
      const offset = action === 'next' ? 1 : -1
      activate(files[(files.indexOf(current) + offset + files.length) % files.length])
    } else if (action === 'new') activate(register(await call('new')))
    else if (['open', 'openRecent', 'drop'].includes(action)) {
      await openBatch(await call(action, { path: arg || '' }))
    } else if (action === 'save' || action === 'saveAs') await save(action === 'saveAs')
    else if (['live', 'source', 'read'].includes(action)) setMode(action)
    else if (['outline', 'recent'].includes(action)) setTab(action)
    else if (action === 'side') {
      document.body.classList.toggle('noside')
      view.requestMeasure()
    } else if (action === 'focus') {
      const active = document.body.classList.toggle('focus')
      $('#focusLabel').textContent = active ? (isMobile ? '退出专注' : '退出专注  F11') : '专注'
      view.requestMeasure()
    } else if (action === 'theme') setTheme(arg)
    else if (action === 'background') await chooseBackground()
    else if (action === 'fonts') {
      const prefs = await chooseFonts(theme, localFonts, call)
      if (prefs) setFonts(prefs)
    } else if (action === 'restore') {
      setFonts({}, builtins[0])
      setZoom(100)
      const hidden = await hideBackground()
      toast(hidden ? '已恢复默认外观，背景不透明度已设为 0%' : '已恢复青屿主题和 100% 缩放')
    } else if (action === 'remove') {
      if (
        (await ask('移除主题？', arg.name + ' 将从此设备的主题列表中移除，原文件会保留。', [
          '取消',
          '移除',
        ])) === 1
      ) {
        custom = custom.filter((c) => c.id !== arg.id)
        store.set('themes', custom)
        if (theme.id === arg.id) setTheme(builtins[0])
      }
    } else if (action === 'import') await importTheme()
    else if (action === 'export') {
      const copy = {
        ...theme,
        id: ('my-' + theme.id).slice(0, 48),
        name: ('我的' + theme.name).slice(0, 32),
      }
      if (await call('exportTheme', { text: JSON.stringify(copy, null, 2) })) toast('已导出主题')
    } else if (action === 'html') await exportHTML()
    else if (action === 'print') {
      setMode('read')
      await readyToPrint($('#reader article'))
      await call('print')
    } else if (action === 'clearRecent') {
      items = await call('clearRecent')
      setTab('recent')
    } else if (action === 'openLink') {
      await openLink(arg)
    } else if (action === 'linkOut') {
      if ((await ask('在默认浏览器中打开？', arg, ['取消', '打开'])) === 1)
        await call('external', { url: arg })
    } else if (action === 'about') {
      await ask(
        document.title,
        '离线 Markdown 编辑器  ·  作者 cxzgwing  ·  MIT\n\nCtrl + N / O / S    新建、打开、保存\nCtrl + Tab / Ctrl + Shift + Tab    切换标签页\nCtrl + W    关闭当前标签页\nCtrl + Shift + S    另存为\nCtrl + F    查找与替换\nCtrl + /    源码与即时编辑\nCtrl + Shift + P    阅读\nCtrl + 1 / 2 / 3    标题层级\nCtrl + Alt + M / D    行内公式、独立公式\nCtrl + Alt + G    插入流程图\nCtrl + Alt + L    切换侧栏\nF11    专注模式\nCtrl + 滚轮    调整字号\n\n所有主题与最近记录均保存在本机。',
        ['知道了'],
        'about',
      )
    } else if (action === 'licenses')
      await ask('开源许可', await resource('licenses.txt'), ['关闭'], 'wide')
    else if (action === 'welcome' || action === 'demo') {
      const existing = files.find((f) => f.template === action)
      if (existing) activate(existing)
      else activate(register({
        ...(await call('new')),
        name: action === 'demo' ? '公式与流程图.md' : '欢迎使用页澜.md',
        text: action === 'demo' ? sample : start,
        welcome: true, template: action,
      }))
    } else if (action === 'zoom') setZoom(Number(arg))
    else if (action === 'bigger' || action === 'smaller' || action === 'reset')
      setZoom(action === 'reset' ? 100 : zoom + (action === 'bigger' ? 10 : -10))
    else {
      if (mode === 'read') setMode(lastEdit)
      if (action === 'search') openSearchPanel(view)
      else if (action === 'undo' || action === 'redo') {
        ;(action === 'undo' ? undo : redo)(view)
        view.focus()
      } else format(view, action)
    }
  } catch (e) {
    await ask('操作未完成', e.message)
  } finally {
    if (lock) {
      $('#editor').inert = false
      if (!isMobile && mode !== 'read' && !current?.welcome) view.focus()
    }
    busy = false
    if (pendingDrop) {
      pendingDrop = false
      queueMicrotask(() => run('drop'))
    }
  }
}
const menus = {
  math: [
    ['math', '行内公式', 'Ctrl Alt M'],
    ['display', '独立公式', 'Ctrl Alt D'],
    '-',
    ['demo', '查看公式和流程图示例'],
  ],
  file: [
    ['new', '新建文档', 'Ctrl N', 'plus'],
    ['open', '打开文档…', 'Ctrl O', 'folder'],
    '-',
    ['save', '保存', 'Ctrl S', 'save'],
    ['saveAs', '另存为…', 'Ctrl Shift S', 'saveAs'],
    ...(isMobile ? [
      ['share', '分享副本', '', 'share'],
      ['folderAccess', '选择文档和图片目录…', '', 'folder'],
    ] : []),
    '-',
    ['html', '导出 HTML…', '', 'export'],
    ['print', '打印 / 另存为 PDF', 'Ctrl P', 'print'],
    '-',
    ['closeTab', '关闭当前标签页', 'Ctrl W', 'close'],
    ['closeOthers', '关闭其他标签页', '', 'closeOthers'],
  ],
  more: [
    ['search', '查找与替换', 'Ctrl F', 'search'],
    ['focus', '专注模式', 'F11', 'focus'],
    ['side', '切换侧栏', 'Ctrl Alt L', 'panel'],
    '-',
    ['welcome', '打开入门文档'],
    ['demo', '公式与流程图示例'],
    ['about', '关于与快捷键'],
    ['licenses', '开源许可'],
  ],
  headings: [
    ['plain', '正文', 'Ctrl 0'],
    ['h1', '一级标题', 'Ctrl 1'],
    ['h2', '二级标题', 'Ctrl 2'],
    ['h3', '三级标题', 'Ctrl 3'],
    '-',
    ['fence', '代码块'],
    ['display', '独立公式'],
    ['flow', '流程图'],
    ['link', '链接'],
    ['quote', '引用'],
    ['rule', '分隔线'],
    ['ol', '有序列表'],
    ['strike', '删除线'],
    ['image', '图片'],
  ],
  themes: [
    '-',
    ['fonts', '字体设置…', '', 'type'],
    ['background', '背景图片…', '', 'image'],
    ['import', '导入主题…', '', 'import'],
    ['export', '导出当前主题…', '', 'export'],
    ['restore', '恢复默认外观', 'Ctrl Alt 0'],
  ],
  zoom: [70, 80, 90, 100, 110, 120, 140, 160, 180].map((n) => ['zoom', n + '%', '', '', n]),
}
let menuAnchor, menuFile
function closeMenu(restoreFocus = false) {
  if (popup.hidden) return
  popup.hidden = true
  menuAnchor?.removeAttribute('aria-expanded')
  if (restoreFocus === true) menuAnchor?.focus({ preventScroll: true })
  menuAnchor = null
  menuFile = null
  popup.removeAttribute('role')
  popup.removeAttribute('aria-label')
  popup.replaceChildren()
}
function menu(anchor, context) {
  if (busy || !current) return
  const open = anchor.hasAttribute('aria-expanded')
  closeMenu()
  if (open && !context) return
  const id = context ? 'file' : anchor.dataset.menu
  if (id === 'file' && !context) context = { file: current }
  menuAnchor = anchor
  anchor.setAttribute('aria-expanded', 'true')
  if (context) {
    menuFile = context.file
    popup.setAttribute('role', 'menu')
    popup.setAttribute('aria-label', context.file.name)
    if (isMobile) {
      const title = document.createElement('h3')
      title.textContent = context.file.name
      popup.append(title)
    }
  }
  if (id === 'themes') {
    for (const [label, list] of [
      ['内置主题', builtins],
      ['导入的主题', custom],
    ]) {
      if (!list.length) continue
      const h = document.createElement('h3')
      h.textContent = label
      popup.append(h)
      for (const t of list) {
        const row = document.createElement('div')
        row.className = 'theme'
        const b = button(t.name, () => run('theme', t))
        b.title = t.author || t.name
        const color = tokens(t),
          sw = document.createElement('div')
        sw.className = 'swatch'
        sw.style.background = `linear-gradient(115deg,${color.background} 44%,${color.accent} 44% 72%,${color.heading} 72%)`
        b.prepend(sw)
        if (t.id === theme.id) {
          b.className = 'on'
          b.insertAdjacentHTML('beforeend', icon('check'))
        }
        row.append(b)
        if (list === custom) {
          const remove = button('', () => run('remove', t), 'trash')
          remove.title = '移除主题'
          remove.className = 'remove'
          row.append(remove)
        }
        popup.append(row)
      }
    }
  }
  for (const item of menus[id]) {
    if (item === '-') {
      popup.append(document.createElement('hr'))
      continue
    }
    const [action, label, shortcut, key, arg] = item
    const command = button(label, () => run(action, arg, context?.file), key, shortcut)
    if (context) {
      command.setAttribute('role', 'menuitem')
      command.tabIndex = -1
      command.disabled = action === 'closeOthers' && files.length === 1
    }
    popup.append(command)
  }
  popup.style.left = popup.style.top = '0px'
  popup.hidden = false
  popup.scrollTop = 0
  positionMenu(anchor, context)
  if (context) popup.querySelector('button').focus({ preventScroll: true })
}
function positionMenu(anchor, context) {
  const r = anchor.getBoundingClientRect()
  const x = context?.x ?? r.left
  const above = anchor.dataset.menu === 'zoom' || (isMobile && anchor.closest('#tools'))
  const y = context?.y ?? (above ? r.top - popup.offsetHeight - 5 : r.bottom + 6)
  popup.style.left = Math.max(8, Math.min(innerWidth - popup.offsetWidth - 10, x)) + 'px'
  popup.style.top = Math.max(8, Math.min(innerHeight - popup.offsetHeight - 10, y)) + 'px'
}
popup.addEventListener('keydown', (e) => {
  if (popup.getAttribute('role') !== 'menu') return
  if (e.key === 'Tab') return closeMenu(true)
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  const commands = [...popup.querySelectorAll('button:enabled')]
  const index = commands.indexOf(document.activeElement)
  const step = e.key === 'ArrowDown' ? 1 : -1
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? commands.length - 1 :
    (index + step + commands.length) % commands.length
  commands[next].focus()
})
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('[data-menu],#popup')) closeMenu()
})
document.addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (b?.dataset.menu) menu(b)
  else if (b?.dataset.action) run(b.dataset.action)
})
window.addEventListener('resize', () => {
  // Tapping a menu while editing can dismiss the software keyboard.
  if (isMobile && menuAnchor?.getClientRects().length) positionMenu(menuAnchor)
  else closeMenu()
})
window.addEventListener('blur', closeMenu)
// A queued scroll from revealing the clicked tab can arrive after contextmenu.
// Only dismiss the menu on a new scroll gesture.
$('#documents').addEventListener('wheel', () => {
  if (popup.getAttribute('role') === 'menu') closeMenu()
}, { passive: true })
window.addEventListener(
  'dragover',
  (e) => {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault()
  },
  true,
)
window.addEventListener(
  'drop',
  (e) => {
    const dropped = Array.from(e.dataTransfer.files)
    if (!dropped.length) return
    e.preventDefault()
    e.stopPropagation()
    if (!busy && !dialog.open) acceptDrop(dropped)
  },
  true,
)
window.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey) {
      e.preventDefault()
      run(e.deltaY < 0 ? 'bigger' : 'smaller')
    }
  },
  { passive: false },
)
document.addEventListener(
  'keydown',
  (e) => {
    if (e.isComposing || dialog.open || $('#fontDialog').open || $('#backgroundDialog').open) return
    const mod = e.ctrlKey
    const key = e.key.toLowerCase()
    if (key === 'escape') {
      if (!popup.hidden) {
        e.preventDefault()
        closeMenu(true)
      } else if (isMobile && drawerShown()) drawer(false)
      else if (document.body.classList.contains('focus')) run('focus')
      else if (mode === 'read') run(lastEdit)
      return
    }
    let action = key === 'f11' ? 'focus' : null
    if (key === 'tab' && e.ctrlKey && !e.altKey) action = e.shiftKey ? 'previous' : 'next'
    else if (mod && !e.altKey) {
      if (e.code === 'Slash') action = mode === 'source' ? 'live' : 'source'
      else if (e.shiftKey && key === 'p') action = mode === 'read' ? lastEdit : 'read'
      else if (e.shiftKey && key === 's') action = 'saveAs'
      else if (!e.shiftKey || key === '+')
        action = {
          s: 'save',
          w: 'closeTab',
          n: 'new',
          o: 'open',
          p: 'print',
          b: 'bold',
          i: 'italic',
          e: 'inline',
          k: 'link',
          f: 'search',
          0: 'plain',
          1: 'h1',
          2: 'h2',
          3: 'h3',
          '+': 'bigger',
          '=': 'bigger',
          '-': 'smaller',
        }[key]
    }
    if (mod && e.altKey && key === 'l') action = 'side'
    if (mod && e.altKey && ['m', 'd', 'g'].includes(key))
      action = { m: 'math', d: 'display', g: 'flow' }[key]
    if (mod && e.altKey && key === '0') action = 'restore'
    if (e.altKey && e.shiftKey && e.code === 'Digit5') action = 'strike'
    if (action) {
      e.preventDefault()
      e.stopPropagation()
      // The shortcuts printed in a tab menu apply to the same document as a click.
      run(action, undefined, menuFile)
    }
  },
  true,
)
async function boot() {
  $('#editor').inert = true
  for (const t of store.get('themes', [])) {
    try {
      custom.push(validate(t))
    } catch {}
  }
  setTheme([...builtins, ...custom].find((t) => t.id === store.get('active', 'lagoon')) || builtins[0])
  setZoom(Number(store.get('zoom', 100)) || 100)
  restoreBackground(toast)
  const file = await call('ready', { buffers })
  if (!file.path && !file.warning && !file.imported) {
    if (store.get('visited', false)) file.placeholder = true
    else {
      Object.assign(file, { name: '欢迎使用页澜.md', text: start, welcome: true, template: 'welcome' })
      store.set('visited', true)
    }
  }
  await openBatch(file)
  if (isMobile) {
    let restored
    await recover(toast, async ({ draft, name, text }) => {
      if (files.some(file => file.draft === draft)) return
      const copy = register({ ...(await call('new')), text, name: name.startsWith('恢复 · ') ? name : '恢复 · ' + name })
      Object.assign(copy, { draft, recovered: true, dirty: true })
      restored ??= copy
    })
    if (restored) {
      if (current.placeholder) await release(current)
      activate(restored)
      toast('已恢复未保存的草稿，请另存为独立文档。')
    }
  }
  $('#editor').inert = false
  if (!isMobile && !current.welcome) view.focus()
  busy = false
  post({ op: 'loaded' })
  if (pendingDrop) {
    pendingDrop = false
    queueMicrotask(() => run('drop'))
  }
}
boot().catch((e) => ask('启动失败', e.message))
