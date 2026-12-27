// The same delimiter rules are used by the editing and reading parsers.
export function inlineEnd(s, i) {
  const dollar = s[i] === '$'
  if (!dollar && !(s[i] === '\\' && s[i + 1] === '(')) return -1
  if (dollar && (s[i - 1] === '$' || s[i + 1] === '$' || /\s/.test(s[i + 1] || ' '))) return -1
  const begin = i + (dollar ? 1 : 2)
  for (let j = begin; j < Math.min(s.length, begin + 4096); j++) {
    if (s[j] === '\n') break
    if (s[j] === '\\') {
      if (!dollar && s[j + 1] === ')' && j > begin) return j + 2
      j++
    } else if (dollar && s[j] === '$') {
      if (j === begin || /\s/.test(s[j - 1]) || /\d/.test(s[j + 1] || '')) return -1
      return j + 1
    }
  }
  return -1
}
export const unwrapInline = (s) => (s.startsWith('$') ? s.slice(1, -1) : s.slice(2, -2))
export const inlineMath = {
  defineNodes: ['InlineMath'],
  parseInline: [
    {
      name: 'InlineMath',
      before: 'Escape',
      parse(cx, c, pos) {
        if (c !== 36 && c !== 92) return -1
        const end = inlineEnd(cx.text, pos - cx.offset)
        return end < 0 ? -1 : cx.addElement(cx.elt('InlineMath', pos, end + cx.offset))
      },
    },
  ],
}
export function mathStart(line) {
  if (!/^ {0,3}(?:\$\$|\\\[)/.test(line)) return null
  const t = line.trim(),
    end = t.startsWith('$$') ? '$$' : '\\]'
  if (t.length === 2) return { end }
  if (t.endsWith(end) && t.slice(2, -2).trim()) return { one: true, body: t.slice(2, -2).trim() }
  return null
}
export function fenceKind(info) {
  const lang = info.trim().toLowerCase()
  if (lang === 'mermaid') return 'flow'
  if (['math', 'latex', 'tex'].includes(lang)) return 'display'
  return null
}
