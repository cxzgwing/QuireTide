// Only the Mermaid flowchart parser is needed. ELK, remote fonts, CSS directives
// and the general HTML renderer never enter the executable.
import { parseMermaid } from '../node_modules/beautiful-mermaid/src/parser.ts'
import { Graph, layout } from '@dagrejs/dagre'

const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const round = (n) => Math.round(n * 10) / 10
function label(value) {
  const lines = value.replace(/<\/?(?:b|strong|i|em|u|s|del)>/gi, '').split('\n')
  if (lines.length > 10 || value.length > 400) throw Error('节点标签过长')
  const width = Math.max(
    ...lines.map((line) => [...line].reduce((x, c) => x + (c.charCodeAt(0) > 255 ? 15 : 9), 0)),
  )
  return { width: width + 28, height: lines.length * 20 + 20, lines }
}
function text(lines, x, y) {
  return (
    `<text text-anchor="middle" x="${x}" y="${y}">` +
    lines
      .map(
        (line, i) =>
          `<tspan x="${x}" y="${round(y + 5 + (i - (lines.length - 1) / 2) * 20)}">${xml(line)}</tspan>`,
      )
      .join('') +
    '</text>'
  )
}
function node(n) {
  const w = n.width,
    h = n.height,
    a = w / 2,
    b = h / 2
  let shape = ''
  switch (n.shape) {
    case 'diamond':
      shape = `<polygon points="0,${-b} ${a},0 0,${b} ${-a},0"/>`
      break
    case 'circle':
    case 'doublecircle':
      shape = `<circle r="${a}"/>` + (n.shape === 'doublecircle' ? `<circle r="${a - 4}"/>` : '')
      break
    case 'hexagon':
      shape = `<polygon points="${-a},0 ${12 - a},${-b} ${a - 12},${-b} ${a},0 ${a - 12},${b} ${12 - a},${b}"/>`
      break
    case 'cylinder':
      shape = `<path d="M${-a} ${7 - b} a${a} 7 0 0 1 ${w} 0 v${h - 14} a${a} 7 0 0 1 ${-w} 0Z M${-a} ${7 - b}a${a} 7 0 0 0 ${w} 0"/>`
      break
    default: {
      const r = n.shape === 'stadium' ? b : n.shape === 'rounded' ? 11 : 4
      shape = `<rect x="${-a}" y="${-b}" width="${w}" height="${h}" rx="${r}"/>`
      if (n.shape === 'subroutine') shape += `<path d="M${8 - a} ${-b}v${h} M${a - 8} ${-b}v${h}"/>`
    }
  }
  return `<g class="flow-node ${n.shape === 'diamond' ? 'decision' : ''}" transform="translate(${round(n.x)} ${round(n.y)})">${shape}${text(n.lines, 0, 0)}</g>`
}
function cap(p, next, n) {
  const dx = next.x - n.x,
    dy = next.y - n.y
  const x = Math.abs(dx) / (n.width / 2),
    y = Math.abs(dy) / (n.height / 2)
  const factor = n.shape === 'diamond' ? x + y : n.shape.includes('circle') ? Math.hypot(x, y) : 0
  return factor ? { x: n.x + dx / factor, y: n.y + dy / factor } : p
}
function arrow(p, prev) {
  const angle = (Math.atan2(p.y - prev.y, p.x - prev.x) * 180) / Math.PI
  return `<path class="flow-tip" transform="translate(${round(p.x)} ${round(p.y)}) rotate(${round(angle)})" d="M0 0L-8 -4L-7 0L-8 4Z"/>`
}
function diagram(raw) {
  if (raw.length > 16000) throw Error('流程图超过 16,000 个字符')
  const source = raw
    .replace(/^\s*%%[^\n]*/gm, '')
    .trim()
    .replace(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/gm, '\n')
  if (!/^(?:graph|flowchart)\s+(?:TD|TB|BT|LR|RL)\s*$/im.test(source))
    throw Error('请使用 flowchart TD、graph LR 等流程图语法')
  const data = parseMermaid(source)
  if (!data.nodes.size) throw Error('没有识别到节点')
  if (data.nodes.size > 120 || data.edges.length > 200) throw Error('单图最多 120 个节点和 200 条边')
  const g = new Graph({ multigraph: true, compound: true })
  g.setGraph({
    rankdir: data.direction === 'TD' ? 'TB' : data.direction,
    nodesep: 28,
    ranksep: 42,
    marginx: 14,
    marginy: 14,
    ranker: 'longest-path',
  })
  const ids = new Map()
  for (const [id, v] of data.nodes) {
    const key = 'n' + ids.size
    ids.set(id, key)
    const n = { ...label(v.label), shape: v.shape }
    if (n.shape === 'diamond') {
      n.width = Math.max(92, n.width * 1.52)
      n.height = Math.max(70, n.height * 1.75)
    }
    if (n.shape.includes('circle')) n.width = n.height = Math.max(n.width, n.height + 12)
    if (n.shape === 'cylinder') n.height += 12
    g.setNode(key, n)
  }
  let groupIndex = 0
  function group(s, parent) {
    const id = 'g' + groupIndex++
    g.setNode(id, { title: s.label })
    if (parent) g.setParent(id, parent)
    for (const key of s.nodeIds) if (ids.has(key)) g.setParent(ids.get(key), id)
    for (const child of s.children) group(child, id)
  }
  for (const s of data.subgraphs) group(s)
  data.edges.forEach((e, i) => {
    const l = e.label ? label(e.label) : null
    if (!ids.has(e.source) || !ids.has(e.target)) throw Error('请连接具体的流程节点')
    g.setEdge(
      ids.get(e.source),
      ids.get(e.target),
      {
        ...e,
        width: l ? l.width - 10 : 0,
        height: l ? l.height - 14 : 0,
        lines: l?.lines,
        labelpos: 'c',
      },
      'e' + i,
    )
  })
  layout(g)
  const { width: w, height: h } = g.graph()
  if (!Number.isFinite(w + h) || w > 30000 || h > 30000) throw Error('图形尺寸过大')
  let groups = '',
    nodes = '',
    paths = '',
    labels = ''
  for (const id of g.nodes()) {
    const n = g.node(id)
    if (id.startsWith('g')) {
      const x = n.x - n.width / 2,
        y = n.y - n.height / 2
      groups += `<g class="flow-group"><rect x="${x}" y="${y}" width="${n.width}" height="${n.height}" rx="9"/>${text([n.title], n.x, y + 12)}</g>`
    } else nodes += node(n)
  }
  for (const edge of g.edges()) {
    const e = g.edge(edge),
      pts = e.points,
      last = pts.length - 1
    pts[0] = cap(pts[0], pts[1], g.node(edge.v))
    pts[last] = cap(pts[last], pts[last - 1], g.node(edge.w))
    const style = e.style === 'dotted' ? 'dotted' : e.style === 'thick' ? 'thick' : ''
    paths += `<polyline class="flow-line ${style}" points="${pts.map((p) => round(p.x) + ',' + round(p.y)).join(' ')}"/>`
    if (e.hasArrowEnd) paths += arrow(pts[last], pts[last - 1])
    if (e.hasArrowStart) paths += arrow(pts[0], pts[1])
    if (e.lines)
      labels += `<g class="flow-label"><rect x="${e.x - e.width / 2}" y="${e.y - e.height / 2}" width="${e.width}" height="${e.height}" rx="6"/>${text(e.lines, e.x, e.y)}</g>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="流程图" width="${round(w)}" height="${round(h)}" viewBox="0 0 ${round(w)} ${round(h)}">${groups}${paths}${nodes}${labels}</svg>`
}
self.onmessage = ({ data: { source } }) => {
  try {
    self.postMessage({ html: diagram(source) })
  } catch (e) {
    self.postMessage({ error: '请检查 Mermaid 流程图 · ' + e.message.slice(0, 110) })
  }
}
