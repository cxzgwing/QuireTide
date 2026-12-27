// All four palettes implement the public v1 contract. Custom themes can be partial.
export const light = {
  background: '#ffffff',
  sidebar: '#f4f7f7',
  surface: '#ffffff',
  text: '#303d43',
  heading: '#192e35',
  muted: '#677b80',
  border: '#e0e8e8',
  accent: '#087f75',
  accentSoft: '#dcf2ed',
  link: '#087c74',
  selection: '#b5e7dc',
  codeText: '#a93e55',
  codeBackground: '#eff4f5',
  quote: '#45615f',
  keyword: '#7651b0',
  string: '#217558',
  number: '#bb561c',
}
export const dark = {
  background: '#1b222b',
  sidebar: '#161c24',
  surface: '#212a35',
  text: '#d3dce6',
  heading: '#f0f5fb',
  muted: '#96a6b8',
  border: '#33404e',
  accent: '#75d8c3',
  accentSoft: '#223f43',
  link: '#71d4ce',
  selection: '#325964',
  codeText: '#f1b2ac',
  codeBackground: '#242f3b',
  quote: '#accdc9',
  keyword: '#c4abff',
  string: '#98d3ac',
  number: '#ffb780',
}
export const fonts = {
  simsun: '"SimSun", "宋体", serif',
  sans: '"Segoe UI", "Microsoft YaHei UI", sans-serif',
  serif: 'Georgia, "Source Han Serif SC", "SimSun", serif',
  mono: 'Consolas, "Cascadia Mono", "Microsoft YaHei UI", monospace',
  system: 'system-ui, "Microsoft YaHei UI", sans-serif',
}
export const defaults = {
  font: 'simsun',
  monoFont: 'simsun',
  fontSize: 17,
  lineHeight: 1.83,
  width: 790,
  headingScale: 2,
  headingWeight: 700,
  radius: 7,
}
export const rules = {
  font: Object.keys(fonts),
  monoFont: Object.keys(fonts),
  fontSize: [13, 26],
  lineHeight: [1.35, 2.4],
  width: [540, 1250],
  headingScale: [1.4, 2.6],
  headingWeight: [400, 800],
  radius: [0, 20],
}
export const builtins = [
  { id: 'lagoon', name: '青屿', base: 'light', colors: {} },
  { id: 'dusk', name: '夜航', base: 'dark', colors: {} },
  {
    id: 'paper',
    name: '暖笺',
    base: 'light',
    typography: { fontSize: 18 },
    colors: {
      background: '#fffaf0',
      sidebar: '#f6efdf',
      surface: '#fffcf4',
      text: '#53432e',
      heading: '#442e1e',
      accent: '#9c5528',
      accentSoft: '#f6e6d0',
      muted: '#846f59',
      link: '#9b4b26',
      border: '#e9dec9',
      selection: '#eed3ad',
      codeBackground: '#f5eddd',
      quote: '#805e3e',
    },
  },
  {
    id: 'ink',
    name: '蓝调',
    base: 'light',
    colors: {
      background: '#f9fbff',
      surface: '#ffffff',
      sidebar: '#eff3fc',
      text: '#2f3a57',
      heading: '#1c2a4a',
      accent: '#365cc3',
      link: '#385fbb',
      accentSoft: '#e1eaff',
      border: '#dce3f4',
      selection: '#c6d9ff',
      quote: '#42588c',
      codeBackground: '#ecf1fb',
    },
  },
].map((t) => ({ version: 1, author: 'cxzgwing', ...t }))

function check(ok, message) {
  if (!ok) throw new Error(message)
}
function object(value, keys, section) {
  check(value && typeof value === 'object' && !Array.isArray(value), section + ' 必须是对象')
  for (const key of Object.keys(value)) check(keys.includes(key), '未知字段 ' + section + '.' + key)
}
export function validate(t) {
  object(t, ['version', 'id', 'name', 'base', 'author', 'colors', 'typography'], 'theme')
  check(t.version === 1, '仅支持 version 为 1 的主题')
  check(
    typeof t.id === 'string' && /^[a-z][a-z0-9-]{2,47}$/.test(t.id),
    'id 需为 3 至 48 位小写字母、数字或连字符，且以字母开头',
  )
  check(!builtins.some((b) => b.id === t.id), '请更换 id，内置主题不可覆盖')
  for (const key of ['name', 'author']) {
    if (key === 'author' && !Object.hasOwn(t, key)) continue
    const v = t[key]
    check(
      typeof v === 'string' &&
        v.trim() &&
        v.length <= (key === 'name' ? 32 : 64) &&
        !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v),
      key + ' 为空、过长或含控制字符',
    )
  }
  check(['light', 'dark'].includes(t.base), 'base 应为 light 或 dark')
  object(t.colors, Object.keys(light), 'colors')
  for (const [k, v] of Object.entries(t.colors))
    check(typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v), k + ' 需要 #RRGGBB 颜色值')
  if (Object.hasOwn(t, 'typography')) {
    object(t.typography, Object.keys(rules), 'typography')
    for (const [k, v] of Object.entries(t.typography)) {
      const r = rules[k]
      check(
        typeof r[0] === 'string' ? r.includes(v) : Number.isFinite(v) && v >= r[0] && v <= r[1],
        k + ' 范围为 ' + r.join(typeof r[0] === 'string' ? ' / ' : ' – '),
      )
    }
  }
  return t
}
// Local preferences are separate from the public theme format. Quote literal
// names, but preserve the generic CSS families offered by Android.
export function validFamily(name) {
  return typeof name === 'string' && name.length <= 128 && !!name.trim() &&
    /^[\p{L}\p{N}\p{M} ._+&'()-]+$/u.test(name)
}
export function fontPreferences(value) {
  const prefs = {}
  for (const k of ['font', 'monoFont']) if (validFamily(value?.[k])) prefs[k] = value[k]
  for (const [key, [min, max]] of Object.entries({
    fontSize: rules.fontSize, monoSize: [12, 26], lineHeight: rules.lineHeight,
  })) {
    const n = value?.[key]
    if (Number.isFinite(n) && n >= min && n <= max && (key === 'lineHeight' || Number.isInteger(n)))
      prefs[key] = n
  }
  return prefs
}
export function tokens(t, preferences) {
  const f = { ...defaults, ...t.typography }
  const prefs = fontPreferences(preferences)
  const size = prefs.fontSize ?? f.fontSize
  const family = (key) => {
    const stack = fonts[f[key]]
    if (['sans-serif', 'serif', 'monospace'].includes(prefs[key])) return prefs[key] + ', ' + stack
    return prefs[key] && !stack.startsWith('"' + prefs[key] + '"') ? '"' + prefs[key] + '", ' + stack : stack
  }
  // Relative units preserve the document zoom and scale inline code in headings.
  const mono = prefs.monoSize ? prefs.monoSize / size + 'em' : null
  return {
    ...(t.base === 'dark' ? dark : light),
    ...t.colors,
    ...f,
    font: family('font'),
    monoFont: family('monoFont'),
    fontSize: size + 'px',
    monoSize: mono ?? '0.9em',
    sourceSize: mono ?? '0.91em',
    lineHeight: prefs.lineHeight ?? f.lineHeight,
    width: f.width + 'px',
    radius: f.radius + 'px',
  }
}
export function apply(t, preferences) {
  const root = document.documentElement
  root.style.colorScheme = t.base
  for (const [k, v] of Object.entries(tokens(t, preferences))) root.style.setProperty('--' + k, String(v))
}
