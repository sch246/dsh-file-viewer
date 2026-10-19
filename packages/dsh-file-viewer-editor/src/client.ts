/** Editable local text and a readonly source pane share baseline rows and measured wrap heights. */
import { Compartment, EditorSelection, EditorState, StateEffect, StateField, Text, Transaction, type Range, type Extension } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Decoration, EditorView, GutterMarker, WidgetType, gutter, keymap, lineNumbers, type DecorationSet, type KeyBinding } from '@codemirror/view'
import { closeSearchPanel, openSearchPanel, search, searchKeymap, searchPanelOpen } from '@codemirror/search'
import { defaultHighlightStyle, HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser } from '@codemirror/language'
import { createTextMateRegistry, themeAppearance, textMateExtensions, type TextMateLanguage } from './textmate.ts'
import { buildComparison, type ComparisonCell, type ComparisonSide } from './alignment.ts'

/** Exact comparison inputs and caller-localized pane labels. */
export interface FileViewerComparison {
  readonly baseText: string
  readonly sourceText?: string
  readonly labels: { readonly local: string; readonly source: string; readonly noDifferences: string }
}

/** One UTF-16 replacement in the document before a transaction. */
export interface FileViewerTextChange { readonly from: number; readonly to: number; readonly insert: string }

/** Font settings applied to both panes without changing document state. */
export interface FileViewerEditorAppearance { readonly fontFamily: string; readonly fontSize: number }

/** Parameters for one retained local CodeMirror instance. */
export interface FileViewerEditorOptions {
  readonly parent: HTMLElement
  readonly text: string
  readonly readOnly: boolean
  readonly onChange: (changes: readonly FileViewerTextChange[]) => void
  readonly appearance?: FileViewerEditorAppearance
  readonly theme?: unknown
  readonly onFontSizeChange?: (delta: number) => void
  readonly phrases?: Readonly<Record<string, string>>
  readonly lineNumbers?: boolean
  readonly comparison?: FileViewerComparison
  /** Opaque, memory-only snapshot captured by this module for the same resource view. */
  readonly viewState?: unknown
  /** Receives document, selection and scroll changes, and the final state before disposal. */
  readonly onViewStateChange?: (state: unknown) => void
}

/** Disposal releases both panes, observers and queued geometry work. */
export interface FileViewerEditorHandle {
  /** Reveal a one-based document position, clamping line and UTF-16 column. */
  revealPosition(line: number, column?: number): void
  /** Replace source text without recording an undo step or invoking onChange. */
  setText(text: string): void
  /** Apply validated source ranges, mapping selection and undo positions without recording an undo step. */
  applyChanges(changes: readonly FileViewerTextChange[]): void
  /** Append canonical source text without moving selection, recording undo or invoking onChange. */
  appendText(text: string): void
  /** Reconfigure editing permission without replacing the view or its history. */
  setReadOnly(readOnly: boolean): void
  /** Apply browser font preferences to both panes without replacing history. */
  setAppearance(appearance: FileViewerEditorAppearance): void
  /** Replace CodeMirror UI translations. */
  setPhrases(phrases: Readonly<Record<string, string>>): void
  /** Apply a parsed TextMate/VS Code theme without replacing selection or history. */
  setTheme(theme: unknown | undefined): Promise<void>
  /** Load TextMate grammar data or a plain StreamParser; undefined selects plain text. */
  setLanguage(parser: unknown): Promise<void>
  /** Toggle ordinary line numbers or both baseline/current columns in every comparison pane. */
  setLineNumbers(enabled: boolean): void
  /** Toggle or update comparison without replacing the local view, selection or undo history. */
  setComparison(comparison: FileViewerComparison | undefined): void
  /** Capture local selection, undo history and scroll offsets for a later mount. */
  captureViewState(): unknown
  destroy(): void
}

class ViewState {
  constructor(
    readonly state: EditorState,
    readonly scrollTop: number,
    readonly scrollLeft: number,
    readonly scrollEffect: ReturnType<EditorView['scrollSnapshot']>,
  ) {}
}

/** External transactions suppress the local-edit callback. */
interface Binding { options: Pick<FileViewerEditorOptions, 'onChange' | 'onViewStateChange' | 'onFontSizeChange'>; applying: boolean }

const bindings = new WeakMap<EditorView, Binding>()

function captureViewState(view: EditorView): ViewState {
  return new ViewState(view.state, view.scrollDOM.scrollTop, view.scrollDOM.scrollLeft, view.scrollSnapshot())
}

function reportViewState(view: EditorView): void {
  bindings.get(view)?.options.onViewStateChange?.(captureViewState(view))
}

// Captured states must not retain a disposed view or its callbacks.
const updateListener = EditorView.updateListener.of((update) => {
  const binding = bindings.get(update.view)
  if (update.docChanged && binding && !binding.applying) {
    const changes: FileViewerTextChange[] = []
    update.changes.iterChanges((from, to, _fromB, _toB, insert) => {
      changes.push({ from, to, insert: insert.toString() })
    })
    binding.options.onChange(changes)
  }
  if (update.docChanged || update.selectionSet) reportViewState(update.view)
})

function replaceText(state: EditorState, text: string): Transaction {
  return state.update({
    changes: { from: 0, to: state.doc.length, insert: Text.of(text.split('\n')) },
    selection: EditorSelection.create(state.selection.ranges.map(range => EditorSelection.range(
      Math.min(range.anchor, text.length), Math.min(range.head, text.length),
    )), state.selection.mainIndex),
    annotations: Transaction.addToHistory.of(false),
  })
}

interface VisualRow { readonly cell: ComparisonCell; readonly height: number; readonly index: number }
interface Presentation { readonly decorations: DecorationSet; readonly lines: ReadonlyMap<number, ComparisonCell> }
const emptyPresentation: Presentation = { decorations: Decoration.none, lines: new Map() }
const presentationEffect = StateEffect.define<Presentation>()
const presentation = StateField.define<Presentation>({
  create: () => emptyPresentation,
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(presentationEffect)) return effect.value
    return transaction.docChanged ? { ...value, decorations: value.decorations.map(transaction.changes) } : value
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
})

class VisualRows extends WidgetType {
  constructor(readonly rows: readonly VisualRow[]) { super() }
  eq(other: VisualRows): boolean {
    return this.rows.length === other.rows.length && this.rows.every((row, index) => {
      const otherRow = other.rows[index]!
      return row.height === otherRow.height && row.index === otherRow.index
        && row.cell.text === otherRow.cell.text && row.cell.baseLine === otherRow.cell.baseLine
        && row.cell.deleted === otherRow.cell.deleted
        && (row.cell.deletedRanges?.length ?? 0) === (otherRow.cell.deletedRanges?.length ?? 0)
        && (row.cell.deletedRanges ?? []).every((range, position) => {
          const otherRange = otherRow.cell.deletedRanges![position]!
          return range.from === otherRange.from && range.to === otherRange.to
        })
    })
  }
  get estimatedHeight(): number { return this.rows.reduce((height, row) => height + row.height, 0) }
  toDOM(): HTMLElement {
    const wrapper = document.createElement('div')
    wrapper.className = 'cm-comparison-visual'
    wrapper.setAttribute('contenteditable', 'false')
    wrapper.setAttribute('aria-hidden', 'true')
    for (const row of this.rows) {
      const line = document.createElement('div')
      line.className = row.cell.deleted ? 'cm-deletedChunk' : 'cm-alignment-blank'
      line.dataset.comparisonRow = String(row.index)
      line.style.height = `${row.height}px`
      let offset = 0
      for (const range of row.cell.deletedRanges ?? []) {
        line.appendChild(document.createTextNode(row.cell.text.slice(offset, range.from)))
        const changed = document.createElement('span')
        changed.className = 'cm-deletedText'
        changed.textContent = row.cell.text.slice(range.from, range.to)
        line.appendChild(changed)
        offset = range.to
      }
      line.appendChild(document.createTextNode(row.cell.text.slice(offset) || (row.cell.text ? '' : '\u200b')))
      wrapper.appendChild(line)
    }
    return wrapper
  }
  ignoreEvent(): boolean { return true }
}

class Numbers extends GutterMarker {
  constructor(readonly rows: readonly { cell: ComparisonCell; height?: number }[]) { super() }
  toDOM(): HTMLElement {
    const wrapper = document.createElement('div')
    for (const row of this.rows) {
      const line = document.createElement('div')
      line.className = 'cm-comparison-numbers'
      if (row.height !== undefined) line.style.height = `${row.height}px`
      for (const number of [row.cell.baseLine, row.cell.line]) {
        const column = document.createElement('span')
        column.textContent = number === undefined ? '' : String(number)
        line.appendChild(column)
      }
      wrapper.appendChild(line)
    }
    return wrapper
  }
}

const comparisonGutter = gutter({
  class: 'cm-comparison-gutter',
  lineMarker: (view, line) => {
    const cell = view.state.field(presentation).lines.get(line.from)
    return cell ? new Numbers([{ cell }]) : null
  },
  widgetMarker: (_view, widget) => widget instanceof VisualRows ? new Numbers(widget.rows) : null,
  lineMarkerChange: update => update.transactions.some(tr => tr.effects.some(effect => effect.is(presentationEffect))),
  initialSpacer: view => new Numbers([{ cell: { text: '', line: view.state.doc.lines, baseLine: view.state.doc.lines } }]),
})

function decorate(side: ComparisonSide, rows: readonly VisualRow[]): Presentation {
  const ranges: Range<Decoration>[] = []
  const lines = new Map<number, ComparisonCell>()
  let pending: VisualRow[] = []
  for (const row of rows) {
    if (row.cell.line === undefined) { pending.push(row); continue }
    const line = side.doc.line(row.cell.line)
    if (pending.length) {
      ranges.push(Decoration.widget({ widget: new VisualRows(pending), block: true, side: -1 }).range(line.from))
      pending = []
    }
    lines.set(line.from, row.cell)
    ranges.push(Decoration.line({ attributes: {
      class: row.cell.inserted ? 'cm-changedLine' : '',
      style: `min-height: ${row.height}px`,
      'data-comparison-row': String(row.index),
    } }).range(line.from))
  }
  if (pending.length) ranges.push(Decoration.widget({ widget: new VisualRows(pending), block: true, side: 1 }).range(side.doc.length))
  for (const chunk of side.chunks) {
    for (const change of chunk.changes) {
      const from = chunk.fromB + change.fromB, to = chunk.fromB + change.toB
      if (from < to) ranges.push(Decoration.mark({ class: 'cm-insertedText' }).range(from, to))
    }
  }
  return { decorations: Decoration.set(ranges, true), lines }
}

const highlightStyle = HighlightStyle.define(defaultHighlightStyle.specs.map(spec => ({
  ...spec, ...(spec.color ? { color: `color-mix(in srgb, ${spec.color} 70%, var(--dsw-alias-label-primary))` } : {}),
})))

const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--dsw-alias-label-primary)', backgroundColor: 'var(--dsw-alias-bg-layer-1)' },
  '.cm-scroller': { overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--dsw-alias-brand-primary)' },
  '.cm-panels': { backgroundColor: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)' },
  '.cm-textfield, .cm-button': { color: 'inherit', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l2)' },
  '.cm-line': { padding: '0 2px' },
  '.cm-cursor': { borderLeftColor: 'var(--dsw-alias-brand-primary)' },
  '.cm-gutters': { backgroundColor: 'color-mix(in srgb, var(--dsw-alias-label-primary) 6%, var(--dsw-alias-bg-layer-1))', color: 'var(--dsw-alias-label-secondary)', borderRight: '1px solid var(--dsw-alias-border-l2, #8886)' },
  '.cm-comparison-gutter .cm-gutterElement': { padding: '0', lineHeight: 'inherit' },
  '.cm-comparison-numbers': { display: 'flex', boxSizing: 'border-box', overflow: 'hidden' },
  '.cm-comparison-numbers span': { display: 'block', minWidth: '3ch', padding: '0 4px', textAlign: 'right' },
  '.cm-comparison-visual': { userSelect: 'none', pointerEvents: 'none' },
  '.cm-comparison-visual > div': { boxSizing: 'border-box', padding: '0 2px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflow: 'hidden' },
  '.cm-deletedChunk': { backgroundColor: 'rgba(220, 65, 65, .16)' },
  '.cm-deletedText': { backgroundColor: 'rgba(200, 40, 40, .36)' },
  '.cm-changedLine': { backgroundColor: 'rgba(45, 170, 85, .12)' },
  '.cm-insertedText': { backgroundColor: 'rgba(20, 135, 60, .36)' },
  '&.cm-focused': { outline: 'none' },
})

/** Leave unmodified Alt arrows to the containing sidebar while retaining shifted selection commands. */
function sidebarKeymap(bindings: readonly KeyBinding[]): KeyBinding[] {
  const reserved = (key: string | undefined) => key === 'Alt-ArrowLeft' || key === 'Alt-ArrowRight'
  const platforms = ['mac', 'win', 'linux'] as const
  return bindings.flatMap(binding => {
    if (!reserved(binding.key) && !platforms.some(platform => reserved(binding[platform]))) return [binding]
    const { key: _key, mac: _mac, win: _win, linux: _linux, ...command } = binding
    return platforms.flatMap(platform => {
      const key = binding[platform] || binding.key
      if (key === undefined) return []
      if (!reserved(key)) return [{ ...command, [platform]: key }]
      if (binding.shift === undefined) return []
      const { shift: _shift, ...shifted } = command
      return [{ ...shifted, [platform]: `Shift-${key}`, run: binding.shift }]
    })
  })
}

/**
 * Create one retained local editor and optionally a readonly source comparison.
 * @param options Mount, exact text, permissions, presentation and callbacks.
 * @returns A handle preserving local undo/selection across presentation changes.
 * @throws When viewState was not captured by this loaded editor module.
 */
export function createFileViewerEditor(options: FileViewerEditorOptions): FileViewerEditorHandle {
  const prior = options.viewState
  if (prior !== undefined && !(prior instanceof ViewState)) throw new Error('file-viewer: invalid editor view state')
  const root = document.createElement('div')
  root.className = 'dsh-file-viewer-editors'
  root.style.cssText = 'display:flex;height:100%;min-height:0;min-width:0;overflow:hidden'
  options.parent.appendChild(root)
  function pane(kind: string) {
    const element = document.createElement('section')
    element.className = `dsh-file-viewer-${kind}-pane`
    element.style.cssText = 'flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden'
    const title = document.createElement('div')
    title.className = 'dsh-file-viewer-comparison-title'
    title.style.cssText = 'padding:4px 8px;font-size:12px;color:var(--dsw-alias-label-secondary);flex:none'
    const host = document.createElement('div')
    host.style.cssText = 'flex:1;min-height:0;overflow:hidden'
    element.append(title, host)
    root.appendChild(element)
    return { element, title, host }
  }
  const localPane = pane('local')
  const numbering = new Compartment()
  const editing = new Compartment()
  const typography = new Compartment()
  const localization = new Compartment()
  const language = new Compartment()
  const coloring = new Compartment()
  let appearance = options.appearance ?? { fontFamily: 'monospace', fontSize: 14 }
  let phrases = options.phrases ?? {}
  let languageExtension: Extension = []
  let selectedLanguage: unknown
  let selectedTheme = options.theme
  let registry: Awaited<ReturnType<typeof createTextMateRegistry>> | undefined
  let pendingRegistry: ReturnType<typeof createTextMateRegistry> | undefined
  let highlightRevision = 0
  const font = () => EditorView.theme({ '.cm-scroller': { fontFamily: appearance.fontFamily, fontSize: `${appearance.fontSize}px` } })
  const changeFont = (delta: number) => (target: EditorView) => {
    const callback = bindings.get(target)?.options.onFontSizeChange
    if (!callback) return false
    callback(delta)
    return true
  }
  const commands = keymap.of([
    { key: 'Ctrl-=', run: changeFont(1) },
    { key: 'Ctrl-+', run: changeFont(1) },
    { key: 'Ctrl-Shift-=', run: changeFont(1) },
    { key: 'Ctrl--', run: changeFont(-1) },
    { key: 'Mod-h', run: target => {
      openSearchPanel(target)
      if (!target.state.readOnly) target.dom.querySelector<HTMLInputElement>('input[name="replace"]')?.focus()
      return true
    }, scope: 'editor search-panel' },
    ...searchKeymap, ...sidebarKeymap(defaultKeymap), ...historyKeymap,
  ])
  const presentationExtensions = () => [typography.of(font()), localization.of(EditorState.phrases.of(phrases)),
    language.of(languageExtension), coloring.of(themeAppearance(selectedTheme)), syntaxHighlighting(highlightStyle), search(), commands]
  let numbersEnabled = options.lineNumbers ?? true
  let comparison = options.comparison
  let sourcePane: ReturnType<typeof pane> | undefined
  let sourceView: EditorView | undefined
  let model: ReturnType<typeof buildComparison> | undefined
  let onlySource = false
  let destroyed = false
  let frame: number | undefined
  const extensions = [theme, history(), editing.of(EditorState.readOnly.of(options.readOnly)), EditorView.lineWrapping,
    ...presentationExtensions(), updateListener, presentation,
    numbering.of(numbersEnabled ? lineNumbers() : [])]
  let state = prior ? prior.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state
    : EditorState.create({ doc: Text.of(options.text.split('\n')), extensions })
  let scrollTo = prior?.scrollEffect
  // A freshly created document already holds the exact text; only a restored state can differ.
  if (prior && state.doc.toString() !== options.text) {
    const replacement = replaceText(state, options.text)
    state = replacement.state
    scrollTo = scrollTo?.map(replacement.changes)
  }
  const view = new EditorView({ parent: localPane.host, state, scrollTo,
    dispatchTransactions: transactions => {
      view.update(transactions)
      if (comparison && transactions.some(transaction => transaction.docChanged)) refresh()
    },
  })
  const binding: Binding = { options: { onChange: options.onChange,
    ...(options.onFontSizeChange === undefined ? {} : { onFontSizeChange: options.onFontSizeChange }),
    ...(options.onViewStateChange === undefined ? {} : { onViewStateChange: options.onViewStateChange }) }, applying: false }
  bindings.set(view, binding)
  if (prior) { view.scrollDOM.scrollTop = prior.scrollTop; view.scrollDOM.scrollLeft = prior.scrollLeft }

  function scheduleGeometry() {
    if (destroyed || !comparison || frame !== undefined) return
    frame = requestAnimationFrame(() => { frame = undefined; renderComparison(true) })
  }

  function syncScroll(from: EditorView, to: EditorView | undefined) {
    if (!to || onlySource || Math.abs(to.scrollDOM.scrollTop - from.scrollDOM.scrollTop) < 1) return
    to.scrollDOM.scrollTop = from.scrollDOM.scrollTop
  }
  const localScroll = () => { syncScroll(view, sourceView); reportViewState(view) }
  const sourceScroll = () => { if (sourceView) syncScroll(sourceView, view) }
  view.scrollDOM.addEventListener('scroll', localScroll)

  function removeSource() {
    if (sourceView) {
      observer.unobserve(sourceView.contentDOM)
      sourceView.scrollDOM.removeEventListener('scroll', sourceScroll)
      bindings.delete(sourceView)
      sourceView.destroy()
      sourceView = undefined
      sourcePane!.element.remove()
      sourcePane = undefined
    }
  }

  function setTitle(target: ReturnType<typeof pane>, title?: string) {
    target.title.hidden = title === undefined
    target.title.textContent = title ?? ''
    if (title === undefined) { target.element.removeAttribute('role'); target.element.removeAttribute('aria-label') }
    else { target.element.setAttribute('role', 'region'); target.element.setAttribute('aria-label', title) }
  }

  const measurements = new WeakMap<EditorView, { metrics: string; lines: Map<string, number> }>()
  // A single layout measures missing texts. Unchanged rows reuse heights until width or font metrics change.
  function heights(target: EditorView, cells: readonly ComparisonCell[], measure: boolean): number[] {
    const style = getComputedStyle(target.contentDOM)
    const width = target.contentDOM.getBoundingClientRect().width
    const metrics = [width, style.font, style.lineHeight, style.letterSpacing, style.tabSize].join('|')
    let cache = measurements.get(target)
    if (!cache || cache.metrics !== metrics) {
      cache = { metrics, lines: new Map() }
      measurements.set(target, cache)
    }
    const texts = new Set(cells.map(cell => cell.text))
    if (measure && width > 0) {
      const missing = [...texts].filter(text => !cache.lines.has(text))
      if (missing.length) {
        const container = document.createElement('div')
        container.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;white-space:pre-wrap;overflow-wrap:anywhere;box-sizing:border-box;padding:0 2px'
        container.style.font = style.font
        container.style.lineHeight = style.lineHeight
        container.style.letterSpacing = style.letterSpacing
        container.style.tabSize = style.tabSize
        container.style.width = `${width}px`
        const elements = missing.map(text => {
          const line = document.createElement('div')
          line.textContent = text || '\u200b'
          container.appendChild(line)
          return line
        })
        root.appendChild(container)
        elements.forEach((line, index) => cache.lines.set(missing[index]!, Math.max(target.defaultLineHeight, line.getBoundingClientRect().height)))
        container.remove()
      }
      for (const text of cache.lines.keys()) if (!texts.has(text)) cache.lines.delete(text)
    }
    return cells.map(cell => cache.lines.get(cell.text) ?? target.defaultLineHeight)
  }

  function renderComparison(measure: boolean) {
    if (!model || !comparison || destroyed) return
    const first = onlySource ? sourceView! : view
    const firstCells = model.rows.map(row => row.local)
    const secondCells = model.source ? model.rows.map(row => row.source!) : undefined
    const leftHeights = heights(first, firstCells, measure)
    const rightHeights = secondCells && sourceView ? heights(sourceView, secondCells, measure) : []
    const shared = leftHeights.map((height, index) => Math.max(height, rightHeights[index] ?? 0))
    const rows = (cells: readonly ComparisonCell[]) => cells.map((cell, index) => ({ cell, height: shared[index]!, index }))
    first.dispatch({ effects: presentationEffect.of(decorate(model.local, rows(firstCells))) })
    if (model.source && sourceView && secondCells) {
      sourceView.dispatch({ effects: presentationEffect.of(decorate(model.source, rows(secondCells))) })
      syncScroll(view, sourceView)
    }
    if (!measure) scheduleGeometry()
  }

  function refresh() {
    if (!comparison) {
      model = undefined
      onlySource = false
      removeSource()
      localPane.element.hidden = false
      localPane.element.style.display = 'flex'
      setTitle(localPane)
      view.dispatch({ effects: [numbering.reconfigure(numbersEnabled ? lineNumbers() : []), presentationEffect.of(emptyPresentation)] })
      return
    }
    const localText = view.state.doc.toString()
    const hasSource = comparison.sourceText !== undefined && comparison.sourceText !== comparison.baseText && comparison.sourceText !== localText
    onlySource = hasSource && localText === comparison.baseText
    localPane.element.hidden = onlySource
    localPane.element.style.display = onlySource ? 'none' : 'flex'
    setTitle(localPane, localText === comparison.baseText ? comparison.labels.noDifferences : comparison.labels.local)
    view.dispatch({ effects: numbering.reconfigure(numbersEnabled ? comparisonGutter : []) })
    if (hasSource) {
      if (!sourceView) {
        sourcePane = pane('source')
        sourceView = new EditorView({ parent: sourcePane.host, state: EditorState.create({
          doc: Text.of(comparison.sourceText!.split('\n')),
          extensions: [theme, EditorView.lineWrapping, EditorState.readOnly.of(true), presentation, ...presentationExtensions(),
            numbering.of(numbersEnabled ? comparisonGutter : [])],
        }) })
        bindings.set(sourceView, binding)
        sourceView.scrollDOM.addEventListener('scroll', sourceScroll)
        observer.observe(sourceView.contentDOM)
      } else if (sourceView.state.doc.toString() !== comparison.sourceText) {
        sourceView.dispatch(replaceText(sourceView.state, comparison.sourceText!))
      }
      setTitle(sourcePane!, comparison.labels.source)
    } else removeSource()
    model = onlySource ? buildComparison(comparison.baseText, comparison.sourceText!)
      : buildComparison(comparison.baseText, localText, sourceView ? comparison.sourceText : undefined)
    renderComparison(false)
  }
  async function configureLanguage(): Promise<void> {
    const revision = ++highlightRevision
    const parser = selectedLanguage
    let extension: Extension = []
    if (parser !== undefined) {
      if (typeof parser !== 'object' || parser === null) throw new Error('file-viewer: invalid language module')
      if ('kind' in parser && parser.kind === 'textmate') {
        if (!('language' in parser) || typeof parser.language !== 'string' || !('grammars' in parser) || !Array.isArray(parser.grammars)) {
          throw new Error('file-viewer: TextMate language requires a language id and grammars')
        }
        if (!registry) {
          pendingRegistry ??= createTextMateRegistry().then(value => {
            if (destroyed) value.dispose()
            else registry = value
            return value
          })
          await pendingRegistry
        }
        if (destroyed || revision !== highlightRevision) return
        extension = textMateExtensions(registry!, parser as unknown as TextMateLanguage, selectedTheme)
      } else {
        if (!('token' in parser) || typeof parser.token !== 'function') throw new Error('file-viewer: language module does not export a StreamParser')
        extension = StreamLanguage.define(parser as StreamParser<unknown>)
      }
    }
    if (destroyed || revision !== highlightRevision) return
    languageExtension = extension
    view.dispatch({ effects: language.reconfigure(extension) })
    sourceView?.dispatch({ effects: language.reconfigure(extension) })
  }

  const widths = new WeakMap<Element, number>()
  const observer = new ResizeObserver(entries => {
    if (entries.some(entry => {
      const previous = widths.get(entry.target)
      widths.set(entry.target, entry.contentRect.width)
      return previous !== entry.contentRect.width
    })) scheduleGeometry()
  })
  observer.observe(root)
  observer.observe(view.contentDOM)
  refresh()
  return {
    revealPosition: (line, column = 1) => {
      const targetLine = Math.max(1, Math.min(view.state.doc.lines, Math.trunc(line)))
      const lineInfo = view.state.doc.line(targetLine)
      const offset = lineInfo.from + Math.max(0, Math.min(lineInfo.length, Math.trunc(column) - 1))
      view.dispatch({ selection: EditorSelection.cursor(offset), effects: EditorView.scrollIntoView(offset, { y: 'center' }) })
      view.focus()
    },
    setText: text => {
      if (view.state.doc.eq(Text.of(text.split('\n')))) return
      binding.applying = true
      try { view.dispatch(replaceText(view.state, text)) } finally { binding.applying = false }
    },
    applyChanges: changes => {
      const top = view.scrollDOM.scrollTop, left = view.scrollDOM.scrollLeft
      binding.applying = true
      try {
        view.dispatch({ changes: [...changes], annotations: Transaction.addToHistory.of(false) })
        view.scrollDOM.scrollTop = top
        view.scrollDOM.scrollLeft = left
      } finally { binding.applying = false }
    },
    appendText: text => {
      if (text === '') return
      const top = view.scrollDOM.scrollTop, left = view.scrollDOM.scrollLeft
      binding.applying = true
      try {
        view.dispatch({ changes: { from: view.state.doc.length, insert: Text.of(text.split('\n')) },
          selection: view.state.selection, annotations: Transaction.addToHistory.of(false) })
        view.scrollDOM.scrollTop = top
        view.scrollDOM.scrollLeft = left
      } finally { binding.applying = false }
    },
    setReadOnly: readOnly => {
      const wasOpen = searchPanelOpen(view.state)
      if (wasOpen) closeSearchPanel(view)
      view.dispatch({ effects: editing.reconfigure(EditorState.readOnly.of(readOnly)) })
      if (wasOpen) openSearchPanel(view)
    },
    setAppearance: value => {
      appearance = value
      view.dispatch({ effects: typography.reconfigure(font()) })
      sourceView?.dispatch({ effects: typography.reconfigure(font()) })
      scheduleGeometry()
    },
    setPhrases: value => {
      phrases = value
      for (const target of [view, sourceView]) {
        if (!target) continue
        const wasOpen = searchPanelOpen(target.state)
        if (wasOpen) closeSearchPanel(target)
        target.dispatch({ effects: localization.reconfigure(EditorState.phrases.of(phrases)) })
        if (wasOpen) openSearchPanel(target)
      }
    },
    setTheme: async value => {
      const extension = themeAppearance(value)
      selectedTheme = value
      view.dispatch({ effects: coloring.reconfigure(extension) })
      sourceView?.dispatch({ effects: coloring.reconfigure(extension) })
      await configureLanguage()
      scheduleGeometry()
    },
    setLanguage: async parser => {
      selectedLanguage = parser
      await configureLanguage()
    },
    setLineNumbers: enabled => {
      numbersEnabled = enabled
      view.dispatch({ effects: numbering.reconfigure(enabled ? comparison ? comparisonGutter : lineNumbers() : []) })
      sourceView?.dispatch({ effects: numbering.reconfigure(enabled ? comparisonGutter : []) })
      scheduleGeometry()
    },
    setComparison: value => { comparison = value; refresh() },
    captureViewState: () => captureViewState(view),
    destroy: () => {
      if (destroyed) return
      destroyed = true
      highlightRevision++
      try { reportViewState(view) } finally {
        if (frame !== undefined) cancelAnimationFrame(frame)
        observer.disconnect()
        removeSource()
        view.scrollDOM.removeEventListener('scroll', localScroll)
        bindings.delete(view)
        view.destroy()
        registry?.dispose()
        registry = undefined
        root.remove()
      }
    },
  }
}

/** This graph row is a library; Loader activation has no side effects. */
export function apply(): void {}
