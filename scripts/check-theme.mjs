import { statSync, readFileSync } from 'node:fs'
import { validate } from '../ui/themes.js'
const paths = process.argv.slice(2)
if (!paths.length) {
  console.error('Usage: node scripts/check-theme.mjs path/to/your.folio.json')
  process.exitCode = 2
}
for (const path of paths) {
  try {
    if (statSync(path).size > 65536) throw new Error('文件超过 64 KiB')
    const t = validate(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))))
    console.log('OK', path, '—', t.name, '(' + t.id + ')')
  } catch (e) {
    console.error('ERROR', path, e.message)
    process.exitCode = 1
  }
}
