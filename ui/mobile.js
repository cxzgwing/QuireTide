import './mobile.css'
import { EditorView } from '@codemirror/view'
import { icon } from './icons.js'

const $ = selector => document.querySelector(selector)
const body = document.body
export const drawerShown = () => body.classList.contains('drawer')

export function drawer(show) {
  body.classList.toggle('drawer', show)
  $('main').inert = show
  const trigger = $('header [data-action=side]')
  trigger.setAttribute('aria-expanded', String(show))
  if (show) {
    body.classList.remove('focus')
    $('#focusLabel').textContent = '专注'
    $('#drawerClose').focus({ preventScroll: true })
  } else trigger.focus({ preventScroll: true })
}

export function installPhone(view) {
  body.classList.add('phone')
  $('#sidebar').setAttribute('aria-label', '文档导航')
  $('#sidebar .brand').insertAdjacentHTML('beforeend',
    '<button id="drawerClose" data-action="side" aria-label="关闭侧栏">' + icon('close') + '</button>')
  $('#sidebar').insertAdjacentHTML('afterend',
    '<button id="drawerBackdrop" data-action="side" aria-label="收起侧栏" tabindex="-1"></button>')
  $('header [data-action=side]').setAttribute('aria-expanded', 'false')
  $('header [data-action=side]').setAttribute('aria-controls', 'sidebar')
  $('#tabbar').insertAdjacentHTML('beforeend',
    '<button data-menu="file" aria-label="文件" aria-haspopup="menu">文件' + icon('down') + '</button>')
  $('#toast').setAttribute('role', 'status')
  // Put formatting commands immediately above the keyboard. Its dismissal
  // button stays within reach when the strip of commands scrolls sideways.
  const bar = document.createElement('div')
  bar.id = 'formatBar'
  bar.append($('#tools'))
  bar.insertAdjacentHTML('beforeend',
    '<button id="dismissKeyboard" aria-label="收起键盘">' + icon('keyboardDown') + '</button>')
  $('footer').before(bar)
  $('#dismissKeyboard').onclick = () => document.activeElement?.blur()
  for (const el of document.querySelectorAll('button[title]')) {
    const label = el.title.split('  ')[0]
    if (!el.getAttribute('aria-label') || el.getAttribute('aria-label') === el.title)
      el.setAttribute('aria-label', label)
    el.title = label
  }
  bar.addEventListener('mousedown', event => {
    // Don't blur the selection on a toolbar tap. Horizontal pans still scroll.
    if (view.hasFocus || event.target.closest('#dismissKeyboard')) event.preventDefault()
  })
  // Android resizes the WebView to the area not occupied by the IME.
  // Keep the caret in that area without scrolling a reader or replacing IME text.
  let frame
  window.addEventListener('resize', () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      view.requestMeasure()
      if (view.hasFocus && !view.composing)
        view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { yMargin: 16 }) })
    })
  })
}
