import katex from 'katex'
self.onmessage = ({ data: { kind, source } }) => {
  try {
    if (source.length > 12000) throw Error('公式超过 12,000 个字符')
    const html = katex.renderToString(source, {
      displayMode: kind === 'display',
      output: 'mathml',
      trust: false,
      throwOnError: true,
      strict: 'ignore',
      maxSize: 24,
      maxExpand: 500,
    })
    if (html.length > 200000) throw Error('公式过于复杂')
    self.postMessage({ html })
  } catch (e) {
    self.postMessage({ error: '请检查 LaTeX 公式 · ' + e.message.slice(0, 110) })
  }
}
