// @vitest-environment jsdom
/** The lazy editor leaves sidebar navigation keys unconsumed on every CodeMirror platform. */
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it.each(['linux', 'win', 'mac'].flatMap(platform => [false, true].map(readOnly => ({ platform, readOnly }))))('reserves Alt arrows in $platform bindings (readOnly=$readOnly)', async ({ platform, readOnly }) => {
  // CodeMirror caches its runtime platform at module load; inspect other platforms through the actual binding table.
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64')
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const { createFileViewerEditor } = await import('../src/client.ts')
  const { EditorView, runScopeHandlers, keymap } = await import('@codemirror/view')
  const { defaultKeymap } = await import('@codemirror/commands')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const editor = createFileViewerEditor({ parent: host, text: 'alpha beta gamma', readOnly, onChange: vi.fn() })
  try {
    const content = host.querySelector('.cm-content')
    if (!(content instanceof HTMLElement)) throw new Error('Expected editor content')
    const view = EditorView.findFromDOM(content)
    if (view === null) throw new Error('Expected editor view')
    const bindings = view.state.facet(keymap).flat()
    const effective = (binding: (typeof bindings)[number]) => binding[platform as 'linux' | 'win' | 'mac'] || binding.key
    for (const direction of ['Left', 'Right']) {
      const reserved = `Alt-Arrow${direction}`
      expect(bindings.some(binding => effective(binding) === reserved)).toBe(false)
      for (const original of defaultKeymap.filter(binding => effective(binding) === reserved)) {
        expect(bindings.some(binding => effective(binding) === `Shift-${reserved}` && binding.run === original.shift)).toBe(true)
      }
    }
    // Other effective default commands retain their run and shifted-selection functions.
    for (const original of defaultKeymap) {
      const name = effective(original)
      if (name === undefined || /^Alt-Arrow(?:Left|Right)$/.test(name)) continue
      expect(bindings.some(binding => effective(binding) === name && binding.run === original.run && binding.shift === original.shift)).toBe(true)
    }
    const key = (direction: string, modifiers: KeyboardEventInit = {}) => new KeyboardEvent('keydown', {
      key: direction, code: direction, bubbles: true, cancelable: true, ...modifiers,
    })
    for (const direction of ['ArrowLeft', 'ArrowRight']) {
      view.dispatch({ selection: { anchor: 8 } })
      const event = key(direction, { altKey: true })
      expect(runScopeHandlers(view, event, 'editor')).toBe(false)
      expect(event.defaultPrevented).toBe(false)
      expect(view.state.selection.main.anchor).toBe(8)
      expect(view.state.selection.main.head).toBe(8)
      expect(runScopeHandlers(view, key(direction, { altKey: true, shiftKey: true }), 'editor')).toBe(true)
      expect(view.state.selection.main.anchor).toBe(8)
      expect(view.state.selection.main.empty).toBe(false)
    }
    view.dispatch({ selection: { anchor: 8 } })
    expect(runScopeHandlers(view, key('ArrowLeft'), 'editor')).toBe(true)
    expect(view.state.selection.main.head).toBe(7)
    view.dispatch({ selection: { anchor: 8 } })
    expect(runScopeHandlers(view, key('ArrowLeft', { ctrlKey: true }), 'editor')).toBe(true)
    expect(view.state.selection.main.head).toBeLessThan(8)
    view.dispatch({ selection: { anchor: 8 } })
    expect(runScopeHandlers(view, key('ArrowLeft', { ctrlKey: true, shiftKey: true }), 'editor')).toBe(true)
    expect(view.state.selection.main.empty).toBe(false)

  } finally { editor.destroy(); host.remove() }
})
