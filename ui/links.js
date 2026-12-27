// Use the literal href. The browser's .href resolves a Markdown path against
// the WebView's private origin, not the folder of the active document.
export function parseLink(href) {
  if (!href || /[\x00-\x1f\x7f]/.test(href)) return null
  if (/^https?:\/\//i.test(href)) {
    try {
      return { web: new URL(href).href }
    } catch {
      return null
    }
  }
  const hash = href.indexOf('#')
  const target = (hash < 0 ? href : href.slice(0, hash)).split('?')[0]
  try {
    const fragment = hash < 0 ? null : decodeURIComponent(href.slice(hash + 1))
    if (!target) return hash === 0 ? { path: '', fragment } : null
    // Decode exactly once. Leave .. for the native host, which knows the
    // initial document folder or the directory authorized by Android.
    if (/%2f|%5c/i.test(target)) return null
    const path = decodeURIComponent(target)
    if (path.length > 4096 || /[:\\\x00-\x1f\x7f]/.test(path) ||
        path.split('/').some(part => !part) ||
        !/\.(?:md|markdown|mdown|mkd|mdx|txt)$/i.test(path)) return null
    return { path, fragment }
  } catch {
    return null
  }
}

function slug(value) {
  return value.trim().normalize('NFC').toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-')
}

// Compute anchors only when someone follows a fragment. Duplicate headings
// use the usual -1, -2 suffixes, including collisions with existing names.
function* headingIds(headings) {
  const ids = new Set(), next = new Map()
  for (const h of headings) {
    const base = slug(h.dataset?.anchorText ?? h.textContent)
    if (!base) continue
    let id = base, i = next.get(base) || 1
    while (ids.has(id)) id = base + '-' + i++
    yield [id, h]
    ids.add(id)
    next.set(base, i)
  }
}
// Keep exact IDs authoritative. Emoji and punctuation in a heading can
// leave redundant dashes. Accept a shorter spelling only if unambiguous.
const compact = id => id.replace(/-+/g, '-').replace(/^-|-$/g, '')
export function linkedHeading(headings, fragment) {
  const wanted = slug(fragment)
  if (!wanted) return null
  const short = compact(wanted)
  let fallback
  for (const [id, h] of headingIds(headings)) {
    if (id === wanted) return h
    if (short && compact(id) === short) fallback = fallback === undefined ? h : null
  }
  return fallback ?? null
}

// Exported pages have no JavaScript. Give local anchors the same targets
// used in the reader, leaving external and cross-document URLs intact.
export function exportAnchors(root) {
  const targets = new Set(), aliases = new Map()
  for (const [id, h] of headingIds(root.querySelectorAll('[data-line]'))) {
    // Keep exported headings separate from UI selectors in the bundled CSS.
    h.id = 'qt-heading-' + id
    targets.add(id)
    const short = compact(id)
    if (short) aliases.set(short, aliases.has(short) ? null : id)
  }
  for (const a of root.querySelectorAll('a[href^="#"]')) {
    const link = parseLink(a.getAttribute('href'))
    if (!link?.fragment) continue
    const wanted = slug(link.fragment)
    const id = targets.has(wanted) ? wanted : aliases.get(compact(wanted))
    if (id) a.setAttribute('href', '#qt-heading-' + encodeURIComponent(id))
    else if (link.fragment.toLowerCase() === 'top') a.setAttribute('href', '#')
  }
}
