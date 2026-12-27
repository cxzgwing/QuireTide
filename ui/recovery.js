// Crash recovery only. Records never contain authority to write a file on disk.
let database, warn
const timers = new Map()
function open() {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('QuireTideRecovery', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('drafts')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function transact(mode, action) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('drafts', mode)
    const result = action(tx.objectStore('drafts'))
    tx.oncomplete = () => resolve(result?.result)
    tx.onabort = () => reject(tx.error)
  })
}
function unavailable() {
  warn?.('无法读写本机恢复草稿，请及时手动保存。')
}

export async function recover(notify, add) {
  warn = notify
  try {
    // Materialize only one additional body at a time, even after a large session.
    const ids = await transact('readonly', s => s.getAllKeys())
    for (const id of ids) {
      const item = await transact('readonly', s => s.get(id))
      if (typeof item?.text === 'string' && typeof item.name === 'string')
        await add({ draft: id, name: item.name, text: item.text })
    }
  } catch {
    unavailable()
  }
}

function cancel(file) {
  clearTimeout(timers.get(file)?.timer)
  timers.delete(file)
}

export function discard(file) {
  cancel(file)
  if (file.draft == null) return
  const id = file.draft
  delete file.draft
  return transact('readwrite', s => s.delete(id)).catch(unavailable)
}

function flush(file) {
  const pending = timers.get(file)
  if (!pending) return
  cancel(file)
  const id = file.draft ??= file.key
  const name = file.name
  return transact('readwrite', s => s.put({ name, text: pending.doc.toString() }, id)).catch(unavailable)
}

// Keep only the latest immutable editor tree. No full-text copy on each key.
export function scheduleDraft(file, doc) {
  if (!file.dirty) return discard(file)
  const now = performance.now()
  const first = timers.get(file)?.first ?? now
  cancel(file)
  const timer = setTimeout(() => flush(file), Math.min(1500, Math.max(0, first + 6000 - now)))
  timers.set(file, { timer, first, doc })
}

export function flushDrafts() {
  for (const file of timers.keys()) flush(file)
}
