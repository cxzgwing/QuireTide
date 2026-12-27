import { icon } from './icons.js'
import { isMobile } from './host.js'

const bar = document.querySelector('#tabbar')
const list = document.querySelector('#documents')
const closeShortcut = isMobile ? '' : '  Ctrl + W'
const reveal = (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
list.addEventListener('wheel', (e) => {
  if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || list.scrollWidth <= list.clientWidth) return
  e.preventDefault()
  list.scrollLeft += e.deltaY
}, { passive: false })
new ResizeObserver(() => reveal(list.querySelector('.active'))).observe(list)

let rows = [], activeRow
let revealFrame
function revealActive() {
  if (revealFrame) return
  revealFrame = requestAnimationFrame(() => {
    revealFrame = null
    reveal(activeRow?.el)
  })
}
function selectRow(row, selected) {
  const { tab, close, file } = row
  row.el.classList.toggle('active', selected)
  tab.setAttribute('aria-selected', String(selected))
  tab.tabIndex = close.tabIndex = selected ? 0 : -1
  close.title = '关闭 ' + file.name + (selected ? closeShortcut : '')
}

export function renderTabs(files, current, run) {
  // Switching tabs changes two rows. Preserve the icons, event handlers and
  // accessible names of the rest of the strip, including duplicate filenames.
  if (activeRow && rows.length === files.length && rows.every((r, i) =>
    r.file === files[i] && r.name === r.file.name && r.path === r.file.path && r.dirty === r.file.dirty)) {
    if (activeRow.file !== current) {
      selectRow(activeRow, false)
      activeRow = rows.find((r) => r.file === current)
      selectRow(activeRow, true)
    }
    revealActive()
    return
  }
  rows = []
  activeRow = null
  for (const b of bar.querySelectorAll('[data-action=previous], [data-action=next]'))
    b.disabled = files.length < 2
  const names = new Set(), repeated = new Set()
  for (const { name } of files) {
    if (names.has(name)) repeated.add(name)
    names.add(name)
  }
  const nodes = document.createDocumentFragment()
  for (const file of files) {
    const selected = current === file
    const row = document.createElement('div')
    row.className = 'docTab'
    row.classList.toggle('modified', file.dirty)
    row.setAttribute('role', 'presentation')
    row.title = (isMobile ? file.name : file.path || file.name) + (file.dirty ? ' · 未保存' : '')
    const tab = document.createElement('button')
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-haspopup', 'menu')
    tab.setAttribute('aria-keyshortcuts', 'Shift+F10')
    const folder = isMobile ? rows.length + 1 : file.path?.split(/[\\/]/).at(-2)
    const text = document.createElement('span')
    text.textContent = file.name + (folder && repeated.has(file.name) ? ' · ' + folder : '')
    tab.setAttribute('aria-label', text.textContent + (file.dirty ? '，未保存' : ''))
    tab.innerHTML = icon('file')
    tab.append(text)
    const openMenu = (e, keyboard) => {
      e.preventDefault()
      const bounds = row.getBoundingClientRect()
      run('tabMenu', {
        file, tab,
        x: keyboard ? bounds.left : e.clientX,
        y: bounds.bottom + 3,
      })
    }
    let held = false
    if (isMobile) {
      let timer, x, y
      const cancel = () => clearTimeout(timer)
      tab.onpointerdown = e => {
        held = false
        if (!e.isPrimary || e.pointerType !== 'touch') return
        x = e.clientX
        y = e.clientY
        timer = setTimeout(() => {
          if (!tab.isConnected) return
          held = true
          openMenu(e, true)
        }, 500)
      }
      tab.onpointermove = e => {
        if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 10) cancel()
      }
      tab.onpointercancel = tab.onpointerup = tab.onpointerleave = cancel
      row.oncontextmenu = e => {
        cancel()
        if (held) return e.preventDefault()
        held = e.pointerType === 'touch'
        openMenu(e, true)
      }
    } else row.oncontextmenu = (e) => openMenu(e, !e.clientX && !e.clientY)
    tab.onkeydown = (e) => {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        openMenu(e, true)
        return
      }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const i = files.indexOf(file)
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? files.length - 1 :
        (i + (e.key === 'ArrowRight' ? 1 : -1) + files.length) % files.length
      run('activate', files[next])
      list.querySelector('[aria-selected=true]')?.focus()
    }
    const close = document.createElement('button')
    close.className = 'closeTab'
    close.innerHTML = icon('close')
    close.setAttribute('aria-label', '关闭 ' + file.name)
    const entry = { el: row, tab, close, file, name: file.name, path: file.path, dirty: file.dirty }
    rows.push(entry)
    if (selected) activeRow = entry
    selectRow(entry, selected)
    row.onclick = (e) => {
      if (held && !close.contains(e.target)) {
        held = false
        return
      }
      run(close.contains(e.target) ? 'closeTab' : 'activate', file)
    }
    row.onmousedown = (e) => { if (e.button === 1) e.preventDefault() }
    row.onauxclick = (e) => { if (e.button === 1) run('closeTab', file) }
    row.append(tab, close)
    nodes.append(row)
  }
  list.replaceChildren(nodes)
  revealActive()
}
