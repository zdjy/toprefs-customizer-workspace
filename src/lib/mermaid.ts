import type { Directive } from 'vue'

export type MermaidTheme = 'default' | 'dark'

interface MermaidBinding {
  content: string
  theme: MermaidTheme
}

const maxSourceLength = 50_000
let renderSequence = 0
let renderQueue = Promise.resolve()
let mermaidModule: Promise<typeof import('mermaid')['default']> | undefined

function loadMermaid() {
  mermaidModule ||= import('mermaid').then(module => module.default)
  return mermaidModule
}

function setFailure(diagram: HTMLElement, message: string) {
  diagram.classList.remove('is-loading', 'is-rendered')
  diagram.classList.add('is-error')
  const canvas = diagram.querySelector<HTMLElement>('.mermaid-diagram-canvas')
  const status = diagram.querySelector<HTMLElement>('.mermaid-diagram-status')
  const source = diagram.querySelector<HTMLDetailsElement>('.mermaid-diagram-source')
  if (canvas) canvas.replaceChildren()
  if (status) { status.hidden = false; status.textContent = message }
  if (source) source.open = true
}

async function renderRoot(root: HTMLElement, theme: MermaidTheme) {
  const diagrams = [...root.querySelectorAll<HTMLElement>('[data-mermaid-diagram]')]
  if (!diagrams.length) return
  let mermaid: Awaited<ReturnType<typeof loadMermaid>>
  try {
    mermaid = await loadMermaid()
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      maxTextSize: maxSourceLength,
      maxEdges: 1_000,
      theme,
    })
  } catch {
    diagrams.forEach(diagram => setFailure(diagram, '图表组件加载失败，已保留源码。'))
    return
  }

  for (const diagram of diagrams) {
    const source = diagram.querySelector<HTMLElement>('.mermaid-diagram-source code')?.textContent || ''
    const renderKey = `${theme}:${source}`
    if (diagram.dataset.mermaidRendered === renderKey) continue
    const request = String(++renderSequence)
    diagram.dataset.mermaidRequest = request
    diagram.classList.remove('is-error', 'is-rendered')
    diagram.classList.add('is-loading')
    const status = diagram.querySelector<HTMLElement>('.mermaid-diagram-status')
    if (status) { status.hidden = false; status.textContent = '正在渲染图表…' }
    try {
      if (!source.trim()) throw new Error('empty diagram')
      if (source.length > maxSourceLength) throw new Error('diagram source is too large')
      const id = `workspace-mermaid-${++renderSequence}`
      const { svg, bindFunctions } = await mermaid.render(id, source)
      if (!diagram.isConnected || diagram.dataset.mermaidRequest !== request) continue
      const canvas = diagram.querySelector<HTMLElement>('.mermaid-diagram-canvas')
      if (!canvas) continue
      canvas.innerHTML = svg
      bindFunctions?.(canvas)
      diagram.dataset.mermaidRendered = renderKey
      diagram.classList.remove('is-loading')
      diagram.classList.add('is-rendered')
      if (status) { status.hidden = true; status.textContent = '' }
    } catch {
      if (diagram.isConnected && diagram.dataset.mermaidRequest === request) setFailure(diagram, '图表语法无法渲染，请检查下方源码。')
    }
  }
}

export function renderMermaidDiagrams(root: HTMLElement, theme: MermaidTheme) {
  const run = () => renderRoot(root, theme)
  const result = renderQueue.then(run, run)
  renderQueue = result.catch(() => undefined)
  return result
}

export const vMermaid: Directive<HTMLElement, MermaidBinding> = {
  mounted(element, binding) { void renderMermaidDiagrams(element, binding.value.theme) },
  updated(element, binding) {
    if (binding.value.content === binding.oldValue?.content && binding.value.theme === binding.oldValue?.theme) return
    void renderMermaidDiagrams(element, binding.value.theme)
  },
}
