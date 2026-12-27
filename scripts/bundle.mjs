import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const android = process.argv.includes('--android')
const outdir = android ? '.build/android-web' : '.build'
mkdirSync(outdir, { recursive: true })
const result = await build({
  entryPoints: ['ui/app.js', 'ui/math-worker.js', 'ui/flow-worker.js', 'ui/read-worker.js'],
  outdir,
  bundle: true,
  metafile: true,
  loader: { '.md': 'text' },
  external: ['/quiretide.svg'],
  minify: true,
  charset: 'utf8',
  target: 'chrome110',
  legalComments: 'inline',
})
let page = readFileSync('ui/index.html', 'utf8')
if (android) {
  page = page.replace("worker-src 'self'", "worker-src blob:; child-src blob:; frame-src 'none'")
  page = page.replace('<html ', '<html data-platform="android" ')
}
writeFileSync(join(outdir, 'index.html'), page)
copyFileSync('assets/quiretide.svg', join(outdir, 'quiretide.svg'))
// Dagre's ESM artifact already contains its graphlib dependency.
const packages = new Set(['node_modules/@dagrejs/graphlib'])
for (const name of Object.keys(result.metafile.inputs)) {
  const match = name.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)
  if (match) packages.add(match[1])
}
const read = (p) => readFileSync(p, 'utf8').trim()
const { version: release } = JSON.parse(read('package.json'))
const notices = [
  '页澜 QuireTide ' + release,
  read('LICENSE'),
  '月下落笔 · Application icon adapted from Lucide\n' + read('assets/Lucide-LICENSE.txt'),
]
for (const p of [...packages].sort()) {
  const { name, version, license } = JSON.parse(read(join(p, 'package.json')))
  const file = readdirSync(p).find((f) => /^licen[cs]e(\b|-)/i.test(f))
  if (!file) throw Error('Missing license for ' + p)
  notices.push(name + ' ' + version + ' (' + license + ')\n' + read(join(p, file)))
}
writeFileSync(
  join(outdir, android ? 'licenses.txt' : 'js-licenses.txt'),
  notices.join('\n\n----------------------------------------\n\n'),
)
console.log('Bundled', packages.size, 'third-party packages with licenses.')
