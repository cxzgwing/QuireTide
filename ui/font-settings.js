import './font-settings.css'
import { isMobile } from './host.js'
import { defaults, fontPreferences, rules, tokens, validFamily } from './themes.js'

const panel = document.getElementById('fontDialog')
const field = (id) => panel.querySelector('#font' + id)
const controls = {
  font: field('Body'), monoFont: field('Code'),
  fontSize: field('BodySize'), monoSize: field('CodeSize'), lineHeight: field('Leading'),
}
const status = field('Status')
const familyLabels = { simsun: '宋体', sans: '无衬线', serif: '衬线', mono: '等宽', system: '系统' }
let generation = 0

function draft() {
  const prefs = {}
  for (const [key, input] of Object.entries(controls)) {
    if (input.value) prefs[key] = ['font', 'monoFont'].includes(key) ? input.value : Number(input.value)
  }
  return fontPreferences(prefs)
}
function preview(theme) {
  const values = tokens(theme, draft())
  const sample = field('Preview')
  for (const k of ['font', 'monoFont', 'fontSize', 'monoSize', 'lineHeight'])
    sample.style.setProperty('--' + k, values[k])
}
function populate(select, label, choices, current) {
  const list = document.createDocumentFragment()
  list.append(new Option(label, ''))
  for (const [value, name] of choices) list.append(new Option(name, value))
  select.replaceChildren(list)
  select.value = current ?? ''
}
function sizes([low, high]) {
  return Array.from({ length: high - low + 1 }, (_, i) => [i + low, i + low + ' px'])
}
function families(rows) {
  const names = new Map()
  for (const pair of rows) {
    if (!Array.isArray(pair)) continue
    const [local, english] = pair
    const name = validFamily(english) ? english : local
    if (!validFamily(name)) continue
    const label = validFamily(local) && local !== name ? local + ' · ' + name : name
    names.set(name, label)
  }
  const collator = new Intl.Collator('zh-CN', { numeric: true })
  return [...names].sort((a, b) => collator.compare(a[1], b[1]))
}

export function closeFonts() {
  if (!panel.open) return false
  panel.close('cancel')
  return true
}

export function chooseFonts(theme, saved, call) {
  const id = ++generation
  field('More').open = false
  const base = { ...defaults, ...theme.typography }
  const follow = isMobile ? '默认 ' : '跟随主题 · '
  const leading = [1.35, 1.4, 1.5, 1.6, 1.7, 1.75, 1.8, 1.83, 1.9, 2, 2.1, 2.2, 2.3, 2.4]
  if (saved.lineHeight && !leading.includes(saved.lineHeight)) leading.push(saved.lineHeight)
  populate(controls.fontSize, follow + base.fontSize, sizes(rules.fontSize), saved.fontSize)
  populate(controls.monoSize, isMobile ? '随正文' : '随正文缩放', sizes([12, 26]), saved.monoSize)
  populate(controls.lineHeight, follow + base.lineHeight, leading.map((n) => [n, n + ' 倍']), saved.lineHeight)
  const renderFamilies = (options, prefs, loading) => {
    for (const key of ['font', 'monoFont']) {
      const current = prefs[key]
      const missing = current && !options.some(([name]) => name === current)
      const list = missing ? [[current, current + (loading ? '' : '（未检测到）')], ...options] : options
      const select = controls[key]
      populate(select, loading ? '正在读取本机字体…' : follow + familyLabels[base[key]], list, current)
      select.disabled = loading
    }
  }
  renderFamilies([], saved, true)
  status.hidden = true
  preview(theme)
  panel.onchange = () => preview(theme)
  field('Reset').onclick = () => {
    for (const input of Object.values(controls)) input.value = ''
    preview(theme)
  }
  field('Close').onclick = field('Cancel').onclick = closeFonts
  field('Apply').onclick = () => panel.close('apply')
  panel.returnValue = 'cancel'
  return new Promise((resolve) => {
    panel.onclose = () => {
      resolve(panel.returnValue === 'apply' ? draft() : null)
      panel.onclose = null
      // Keep neither the full font list nor the option nodes between uses.
      controls.font.replaceChildren()
      controls.monoFont.replaceChildren()
    }
    panel.showModal()
    call('fontNames').then(families).catch(() => []).then((options) => {
      if (!panel.open || generation !== id) return
      renderFamilies(options, draft(), false)
      status.hidden = options.length > 0
      status.textContent = options.length ? '' : '未能读取本机字体列表，仍可调整字号和行高。'
    })
  })
}
