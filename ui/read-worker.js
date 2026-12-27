import { chunks } from './reading.js'
let it
self.onmessage = ({ data }) => {
  try {
    if (data) it = chunks(data.source, data.key, data.batchSize)
    const batch = it.next()
    self.postMessage({ done: batch.done, html: batch.value || '' })
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
