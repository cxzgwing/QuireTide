import './background.css'
import { isMobile } from './host.js'

const $ = (id) => document.getElementById(id)
const panel = $('backgroundDialog')
const layer = $('wallpaper')
const input = $('bgFile')
const preview = $('bgPreview')
const opacity = $('bgOpacity')
const fits = [...$('bgFit').querySelectorAll('button')]
const defaults = () => ({ opacity: 15, fit: 'cover' })
let saved = defaults(), draft, loading, importing = false, saving = false, generation = 0

// A single IndexedDB record makes replacing the image and its settings atomic.
// Never store the original path or serialize a bitmap into localStorage or a theme.
function backgroundRecord(value) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('QuireTideAppearance', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('settings')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('settings', value === undefined ? 'readonly' : 'readwrite')
        const store = tx.objectStore('settings')
        const req = value === undefined ? store.get('paper') :
          value === null ? store.delete('paper') : store.put(value, 'paper')
        tx.oncomplete = () => resolve(req.result)
        tx.onabort = () => reject(tx.error)
      } catch (e) {
        reject(e)
      } finally {
        db.close()
      }
    }
  })
}

function paint(item) {
  layer.style.backgroundImage = item.url ? 'url("' + item.url + '")' : ''
  layer.style.opacity = item.opacity / 100
  layer.dataset.fit = item.fit
  layer.hidden = !item.url || item.opacity === 0
}

function discard(item) {
  if (item?.url && item.url !== saved.url) URL.revokeObjectURL(item.url)
}

async function persist(item) {
  const { blob, name, opacity, fit } = item
  await backgroundRecord(blob ? { blob, name, opacity, fit } : null)
  const old = saved
  saved = { ...item }
  discard(old)
  paint(saved)
}

// Canvas encoding may fall back to PNG.
function validCopy(blob) {
  return blob instanceof Blob && blob.size > 0 && ['image/webp', 'image/png'].includes(blob.type)
}

export function restoreBackground(notify) {
  // Do not hold up opening the first Markdown document on an image read.
  loading = backgroundRecord().then((record) => {
    if (!record) return
    const { blob, name, opacity, fit } = record
    if (!validCopy(blob) || !fits.some((b) => b.dataset.fit === fit) ||
        !Number.isInteger(opacity) || opacity < 0 || opacity > 100)
      throw Error('Invalid background')
    saved = { name, opacity, fit, blob, url: URL.createObjectURL(blob) }
    paint(saved)
  }).catch(() => notify('未能读取背景图片，可在主题菜单中重新选择。'))
}

export async function hideBackground() {
  await loading
  if (!saved.blob || !saved.opacity) return false
  await persist({ ...saved, opacity: 0 })
  return true
}

async function makeCopy(image, width, height) {
  // Reuse the image already loaded for the size check. A second full-size
  // bitmap can consume hundreds of MiB when resizeWidth is ignored.
  let canvas
  if (typeof OffscreenCanvas === 'function' && OffscreenCanvas.prototype.convertToBlob)
    canvas = new OffscreenCanvas(width, height)
  let ctx = canvas?.getContext('2d')
  if (!ctx) {
    canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    ctx = canvas.getContext('2d')
  }
  if (!ctx) throw Error('无法分配绘图内存，请选择较小的图片。')
  try {
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, width, height)
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: 'image/webp', quality: 0.92 })
      : await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.92))
    if (!validCopy(blob)) throw Error('无法生成背景副本，请换一张图片。')
    return blob
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function prepare(file) {
  if (file.size > 16 * 1024 * 1024) throw Error('图片超过 16 MiB，请选择较小的文件。')
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const header = String.fromCharCode(...bytes)
  if (!/^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|GIF8[79]a|BM|RIFF[\s\S]{4}WEBP)/.test(header))
    throw Error('请选择 JPG、PNG、WebP、BMP 或 GIF 图片。')

  // Inspect dimensions before allocating the working canvas. Decode only a still frame.
  const src = URL.createObjectURL(file)
  const image = new Image()
  try {
    await new Promise((ok, fail) => {
      image.onload = ok
      image.onerror = () => fail(Error('无法读取这张图片，请检查文件是否完整。'))
      image.src = src
    })
    const w = image.naturalWidth, h = image.naturalHeight
    const pixels = isMobile ? 16000000 : 48000000
    const longest = isMobile ? 8192 : 12000
    if (!w || !h || w * h > pixels || Math.max(w, h) > longest)
      throw Error(`图片尺寸过大，请使用不超过 ${pixels / 10000} 万像素、最长边不超过 ${longest} 像素的图片。`)
    const scale = Math.min(1, (isMobile ? 1920 : 2560) / Math.max(w, h),
      Math.sqrt((isMobile ? 2073600 : 3840000) / (w * h)))
    const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale))
    return await makeCopy(image, width, height)
  } finally {
    image.removeAttribute('src')
    URL.revokeObjectURL(src)
  }
}

function error(message = '') {
  $('bgError').hidden = !message
  $('bgError').textContent = message
}
function update() {
  const selected = !!draft.url
  $('bgHint').hidden = selected
  $('bgReplace').hidden = !selected
  $('bgChoose').classList.toggle('selected', selected)
  $('bgChoose').disabled = importing || saving
  $('bgRemove').hidden = !selected
  $('bgRemove').disabled = importing || saving
  $('bgSettings').disabled = !selected || importing || saving
  $('bgCancel').disabled = $('bgClose').disabled = saving
  $('bgApply').disabled = importing || saving || (!selected && !saved.url)
  preview.hidden = !selected
  if (selected) preview.src = draft.url
  else preview.removeAttribute('src')
  $('bgName').textContent = importing ? '正在处理图片…' : selected ? draft.name :
    saved.url ? '点击「应用」移除背景图片。' : 'JPG、PNG、WebP、BMP、GIF，最大 16 MiB'
  $('bgName').title = draft.name || ''
  opacity.value = draft.opacity
  $('bgValue').value = draft.opacity + '%'
  for (const b of fits) {
    const on = b.dataset.fit === draft.fit
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', String(on))
  }
  paint(draft)
}

$('bgChoose').onclick = () => input.click()
input.onchange = async () => {
  const file = input.files[0]
  input.value = ''
  if (!file || !panel.open || saving || importing) return
  const id = ++generation
  importing = true
  error()
  update()
  try {
    const blob = await prepare(file)
    if (id !== generation || !panel.open) return
    discard(draft)
    draft = { ...draft, name: file.name, blob, url: URL.createObjectURL(blob), opacity: draft.opacity || 15 }
  } catch (e) {
    if (id === generation) error(e.name === 'Error' ? e.message : '图片处理失败，请换一张图片。')
  } finally {
    if (id === generation) {
      importing = false
      update()
    }
  }
}
opacity.oninput = () => {
  draft.opacity = opacity.valueAsNumber
  $('bgValue').value = draft.opacity + '%'
  layer.style.opacity = draft.opacity / 100
  layer.hidden = draft.opacity === 0
}
for (const b of fits) b.onclick = () => {
  draft.fit = b.dataset.fit
  update()
}
$('bgRemove').onclick = () => {
  discard(draft)
  draft = defaults()
  error()
  update()
}
$('bgApply').onclick = async () => {
  saving = true
  update()
  try {
    await persist(draft)
    panel.close('apply')
  } catch {
    error('无法保存背景，请检查本机存储空间后重试。')
  } finally {
    saving = false
    update()
  }
}
export function closeBackground() {
  if (!panel.open) return false
  if (!saving) panel.close()
  return true
}
$('bgCancel').onclick = $('bgClose').onclick = closeBackground
panel.oncancel = (e) => { if (saving) e.preventDefault() }

export async function chooseBackground() {
  await loading
  draft = { ...saved }
  error()
  update()
  return new Promise((resolve) => {
    panel.onclose = () => {
      generation++
      importing = false
      preview.removeAttribute('src')
      discard(draft)
      draft = null
      paint(saved)
      resolve()
    }
    panel.showModal()
  })
}
