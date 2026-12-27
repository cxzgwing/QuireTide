// The native host is the sole authority for document paths and file dialogs.
const edge = globalThis.chrome?.webview
export const isMobile = globalThis.document?.documentElement.dataset.platform === 'android'
export const buffers = !isMobile && typeof edge?.releaseBuffer === 'function'
let receive, port
const waiting = []

export function connect(callback) {
  receive = callback
  if (isMobile) {
    // The native host transfers one capability to the packaged HTTPS origin.
    // The document has no exposed Java objects or access to file:// URLs.
    const attach = event => {
      if (event.data !== 'quiretide-port' || event.ports.length !== 1) return
      window.removeEventListener('message', attach)
      port = event.ports[0]
      port.onmessage = message => receive(JSON.parse(message.data))
      for (const packet of waiting.splice(0)) port.postMessage(packet)
    }
    window.addEventListener('message', attach)
    return
  }
  edge.addEventListener('message', ({ data }) => receive(data))
  if (!buffers) return
  const decoder = new TextDecoder('utf-16le', { ignoreBOM: true, fatal: true })
  edge.addEventListener('sharedbufferreceived', (event) => {
    const data = event.additionalData, buffer = event.getBuffer()
    try {
      data.result.text = decoder.decode(buffer)
    } catch (error) {
      data.error = '无法解码文档。' + error.message
    } finally {
      edge.releaseBuffer(buffer)
    }
    receive(data)
  })
}

export function post(message) {
  if (message.op === 'save') {
    if (/[\0\uD800-\uDFFF]/u.test(message.text))
      throw Error('文档包含空字符或不完整的 Unicode 字符，无法安全保存。')
    message.units = message.text.length
  }
  if (isMobile) {
    const packet = JSON.stringify(message)
    if (port) port.postMessage(packet)
    else waiting.push(packet)
  } else if (message.op === 'save') {
    const { text, ...header } = message
    edge.postMessage(JSON.stringify(header) + '\n' + text)
  } else edge.postMessage(JSON.stringify(message))
}

export function acceptDrop(files) {
  if (!isMobile) edge.postMessageWithAdditionalObjects(JSON.stringify({ op: 'acceptDrop' }), files)
}

export async function resource(name) {
  const response = await fetch('/' + name)
  if (!response.ok) throw Error('无法读取应用资源。')
  return response.text()
}

// Android loads bundled workers as blobs. Revoke each URL on termination.
export function createWorker(path) {
  if (!isMobile) return new Worker('/' + path)
  let thread, url, stopped = false
  const ready = resource(path).then(source => {
    if (stopped) return
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    thread = new Worker(url)
    thread.onmessage = event => { if (!stopped) port.onmessage(event) }
    thread.onerror = event => { if (!stopped) port.onerror(event) }
  })
  const port = {
    postMessage(data) {
      ready.then(() => { if (!stopped) thread.postMessage(data) }).catch(error => {
        if (!stopped) port.onerror(new ErrorEvent('error', { message: error.message }))
      })
    },
    terminate() {
      stopped = true
      thread?.terminate()
      if (url) URL.revokeObjectURL(url)
    },
  }
  return port
}
