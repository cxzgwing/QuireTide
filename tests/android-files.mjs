// Local JVM tests only. Test doubles in tests/provider never enter the APK.
// Exercise provider write failures, real on-disk backups and the encoding limits.
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { mkdirSync, readdirSync } from 'node:fs'

const binary = name => process.env.JAVA_HOME ?
  join(process.env.JAVA_HOME, 'bin', name + (process.platform === 'win32' ? '.exe' : '')) : name
const source = 'android/app/src/main/java/io/github/cxzgwing/quiretide'
const out = resolve('.build/android-file-tests')
mkdirSync(out, { recursive: true })
const doubles = readdirSync('tests/provider', { recursive: true })
  .filter(name => name.endsWith('.java')).map(name => join('tests/provider', name)).sort()
execFileSync(binary('javac'), ['-encoding', 'UTF-8', '-d', out, ...doubles, 'tests/AndroidCodecTest.java',
  join(source, 'Codec.java'), join(source, 'Documents.java')], { stdio: 'inherit' })
for (const main of ['AndroidCodecTest', 'Check']) {
  execFileSync(binary('java'), ['-ea', '-Xmx128m', '-Dfile.encoding=UTF-8', '-cp', out,
    'io.github.cxzgwing.quiretide.' + main], { cwd: out, stdio: 'inherit' })
}
