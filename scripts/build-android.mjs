// Build the offline APK with Android SDK Build Tools and JDK 17.
// No Gradle installation or production signing credential is required.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  jdk: { type: 'string' }, sdk: { type: 'string' }, tools: { type: 'string' },
  platform: { type: 'string' }, resources: { type: 'boolean' },
} })
const env = process.env
const jdk = resolve(values.jdk || env.JAVA_HOME || '.')
const sdk = resolve(values.sdk || env.ANDROID_HOME || env.ANDROID_SDK_ROOT || '.')
const tools = resolve(values.tools || env.ANDROID_BUILD_TOOLS || join(sdk, 'build-tools', '36.0.0'))
const platform = resolve(values.platform || env.ANDROID_PLATFORM || join(sdk, 'platforms', 'android-36'))
const exe = process.platform === 'win32' ? '.exe' : ''
const tool = name => join(tools, name + exe)
const jdkTool = name => join(jdk, 'bin', name + exe)
const androidJar = join(platform, 'android.jar')
const lambdaJar = join(tools, 'core-lambda-stubs.jar')
const d8 = join(tools, 'lib', 'd8.jar')
const signer = join(tools, 'lib', 'apksigner.jar')

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const read = file => readFileSync(file, 'utf8')
const { version } = JSON.parse(read('package.json'))
const config = Object.fromEntries(read('android/gradle.properties').split(/\r?\n/)
  .filter(line => line.startsWith('qt')).map(line => line.split('=')))
const { qtAppId: appId, qtMinSdk: min, qtTargetSdk: target, qtVersionCode: code } = config
if (!/^[1-9][0-9]*$/.test(code || '')) throw Error('Invalid qtVersionCode in android/gradle.properties')
const source = 'android/app/src/main'
const web = config.qtWebAssets.split(',')
const run = (cmd, args, credentials = {}) => execFileSync(cmd, args, {
  windowsHide: true, stdio: 'inherit', env: { ...env, ...credentials },
})
const java = (args, credentials) => run(jdkTool('java'), ['-Dfile.encoding=UTF-8', ...args], credentials)

function filesIn(root, suffix) {
  return readdirSync(root, { withFileTypes: true }).flatMap(item => {
    const file = join(root, item.name)
    if (item.isDirectory()) return filesIn(file, suffix)
    return item.isFile() && file.endsWith(suffix) ? [file] : []
  })
}
function signLocal(input, output) {
  // Keep the identity local and stable across rebuilds. Never include this
  // directory in a source archive, a CI cache or a public artifact.
  const keyDir = env.QUIRETIDE_SIGNING_DIR || '.build/android-preview-signing'
  if (env.QUIRETIDE_SIGNING_DIR) {
    if (!existsSync(join(keyDir, 'preview.p12')) || !existsSync(join(keyDir, 'password')))
      throw Error('The specified signing directory must contain the existing key and its password file.')
  } else mkdirSync(keyDir, { recursive: true, mode: 0o700 })
  const store = join(keyDir, 'preview.p12')
  const secret = join(keyDir, 'password')
  if (!existsSync(secret)) {
    if (existsSync(store)) throw Error('Missing local preview key password. Restore the original password file.')
    writeFileSync(secret, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  }
  const credentials = { QT_TEST_SIGNING_PASSWORD: read(secret).trim() }
  if (!existsSync(store)) {
    run(jdkTool('keytool'), ['-J-Duser.language=en', '-genkeypair', '-keystore', store, '-storetype', 'PKCS12',
      '-storepass:env', 'QT_TEST_SIGNING_PASSWORD', '-alias', 'preview', '-keyalg', 'RSA',
      '-keysize', '2048', '-validity', '10000', '-dname', 'CN=QuireTide Local Preview'], credentials)
  }
  java(['-jar', signer, 'sign', '--ks', store, '--ks-pass', 'env:QT_TEST_SIGNING_PASSWORD',
    '--ks-key-alias', 'preview', '--v4-signing-enabled', 'false', '--out', output, input], credentials)
  java(['-jar', signer, 'verify', '--verbose', '--print-certs', output])
  run(tool('zipalign'), ['-c', '4', output])
}

function build(stage) {
  const file = name => join(stage, name)
  const dir = name => { const p = file(name); mkdirSync(p, { recursive: true }); return p }
  const generated = dir('generated'), classes = dir('classes'), dex = dir('dex')
  const assets = dir('assets/web')
  for (const f of web) copyFileSync(join('.build/android-web', f), join(assets, f))
  // Gradle adds the manifest package from the namespace. AAPT2 needs it explicitly.
  const manifest = read(join(source, 'AndroidManifest.xml'))
    .replace('<manifest ', '<manifest package="' + appId + '" ')
  writeFileSync(file('AndroidManifest.xml'), manifest)
  run(tool('aapt2'), ['compile', '--dir', join(source, 'res'), '-o', file('resources.zip')])
  const apk = file('base.apk')
  run(tool('aapt2'), ['link', '-I', androidJar, '--manifest', file('AndroidManifest.xml'),
    '--min-sdk-version', min, '--target-sdk-version', target, '--version-code', code,
    '--version-name', version, '--java', generated, '-o', apk, file('resources.zip')])
  if (values.resources) {
    run(tool('aapt2'), ['dump', 'badging', apk])
    return
  }

  const sources = [...filesIn(join(source, 'java'), '.java'), ...filesIn(generated, '.java')]
  for (const expected of ['MainActivity.java', 'ShareProvider.java'])
    if (!sources.some(p => basename(p) === expected)) throw Error('Missing ' + expected)
  run(jdkTool('javac'), ['-J-Duser.language=en', '-encoding', 'UTF-8', '--release', '17',
    '-classpath', [androidJar, lambdaJar].join(delimiter), '-d', classes, ...sources])
  // Keep the ZIP timestamp for classes.dex stable across identical local builds.
  const jarDate = '--date=2000-01-01T00:00:00Z'
  run(jdkTool('jar'), ['--create', jarDate, '--file', file('classes.jar'), '-C', classes, '.'])
  java(['-Xmx1g', '-cp', d8, 'com.android.tools.r8.D8', '--release', '--min-api', min,
    '--lib', androidJar, '--output', dex, file('classes.jar')])
  // On Windows AAPT2 -A can write a backslash inside a nested ZIP name.
  // Add the explicit web allowlist through the JDK, using portable ZIP paths.
  const entries = web.map(name => 'assets/web/' + name)
  run(jdkTool('jar'), ['--update', jarDate, '--file', apk, '-C', dex, '.',
    ...entries.flatMap(name => ['-C', stage, name])])
  run(tool('zipalign'), ['-P', '16', '4', apk, file('aligned.apk')])
  const signed = file('signed.apk')
  signLocal(file('aligned.apk'), signed)
  // Check the signed archive's literal names, without host path normalization.
  const names = execFileSync(jdkTool('jar'), ['--list', '--file', signed],
    { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)
  const assetsInZip = names.filter(name => name.startsWith('assets/'))
  if (names.some(name => name.includes('\\')) || assetsInZip.length !== entries.length ||
      !entries.every(name => assetsInZip.includes(name)))
    throw Error('Invalid APK paths: expected each assets/web/ file exactly once.')
  const output = join('output', '页澜-' + version + '-Android.apk')
  mkdirSync('output', { recursive: true })
  renameSync(signed, output)
  console.log(output, 'SHA-256:', createHash('sha256').update(readFileSync(output)).digest('hex'))
}

for (const f of [tool('aapt2'), tool('zipalign'), androidJar, lambdaJar, d8, signer,
  ...['java', 'javac', 'jar', 'keytool'].map(jdkTool)]) {
  if (!existsSync(f)) throw Error('Missing tool: ' + f + '. Set JAVA_HOME and ANDROID_HOME or pass --jdk, --tools and --platform.')
}
run(process.execPath, ['scripts/bundle.mjs', '--android'])
const root = realpathSync('.build')
const stage = mkdtempSync(join(root, 'apk-stage-'))
try { build(stage) } finally {
  const resolved = realpathSync(stage)
  if (dirname(resolved) === root && basename(resolved).startsWith('apk-stage-'))
    rmSync(resolved, { recursive: true, force: true })
}
