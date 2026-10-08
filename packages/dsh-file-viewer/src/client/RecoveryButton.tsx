/** Explicit source-bound reopening of archived views and browser draft identities. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/** Original feature data selected for reopening, without importing layout or old tab identities. */
export interface ViewerRecoveryCandidate {
  readonly key: string
  readonly title: string
  readonly originalSource?: SessionId
  readonly sourceMismatch?: boolean
  readonly draftOnly: boolean
}

/** Locale-owned recovery controls. */
export type ViewerRecoveryKey = 'recover' | 'close' | 'candidate' | 'chooseCandidate' | 'source' | 'chooseSource'
  | 'missingSource' | 'changedSource' | 'originalSource' | 'draftOnly' | 'open' | 'opening' | 'empty' | 'pending' | 'unreadable' | 'copyName' | 'writtenCopy'

/** Read-only archive enumeration and the business-owned prepared reopening operation. */
export interface ViewerRecoveryProps {
  readonly sessions: ObservableSnapshot<SessionListState>
  readonly read: () => { readonly entries: readonly ViewerRecoveryCandidate[]; readonly issues: readonly unknown[] }
  readonly reopen: (candidate: ViewerRecoveryCandidate, source: SessionId, signal: AbortSignal) => Promise<void>
  readonly t: (key: ViewerRecoveryKey) => string
}

/**
 * Select an archive and an exact source; source loss never borrows the selected conversation.
 * @param props - source catalog, read-only candidates and cancellable business reopening.
 * @returns a recovery action and native modal; original bytes remain business-owned.
 */
export function ViewerRecoveryButton({ sessions, read, reopen, t }: ViewerRecoveryProps) {
  const catalog = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot, sessions.getSnapshot)
  const [open, setOpen] = useState(false)
  const [candidates, setCandidates] = useState<readonly ViewerRecoveryCandidate[]>([])
  const [issueCount, setIssueCount] = useState(0)
  const [key, setKey] = useState('')
  const [source, setSource] = useState<SessionId>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const operation = useRef<AbortController>()
  useEffect(() => () => { operation.current?.abort(new Error('file-viewer recovery unmounted')) }, [])
  const candidate = candidates.find(row => row.key === key)
  const availableOriginal = candidate?.sourceMismatch !== true && candidate?.originalSource !== undefined
    && catalog.phase === 'ready' && catalog.byId[candidate.originalSource] !== undefined
  const validSource = source !== undefined && catalog.phase === 'ready' && catalog.byId[source] !== undefined
  const close = (): void => {
    operation.current?.abort(new Error('file-viewer recovery dismissed'))
    operation.current = undefined
    setBusy(false)
    setOpen(false)
  }
  const begin = (): void => {
    setError(undefined)
    setKey('')
    setSource(undefined)
    setOpen(true)
    try { const scan = read(); setCandidates(scan.entries); setIssueCount(scan.issues.length) }
    catch (failure) { setCandidates([]); setIssueCount(0); setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const choose = (next: string): void => {
    const selected = candidates.find(row => row.key === next)
    setKey(next)
    setSource(selected?.sourceMismatch !== true && selected?.originalSource !== undefined
      && catalog.phase === 'ready' && catalog.byId[selected.originalSource] !== undefined ? selected.originalSource : undefined)
    setError(undefined)
  }
  const restore = async (): Promise<void> => {
    if (candidate === undefined || !validSource || source === undefined || busy) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setError(undefined)
    try {
      await reopen(candidate, source, controller.signal)
      if (!controller.signal.aborted && operation.current === controller) close()
    } catch (failure) {
      if (!controller.signal.aborted && operation.current === controller) {
        setError(failure instanceof Error ? failure.message : String(failure))
      }
    } finally {
      if (operation.current === controller) { operation.current = undefined; setBusy(false) }
    }
  }
  return <>
    <button type="button" onClick={begin}>{t('recover')}</button>
    <Modal open={open} onClose={close} title={t('recover')} closeLabel={t('close')}
      footer={<button type="button" disabled={candidate === undefined || !validSource || busy} onClick={() => { void restore() }}>
        {t(busy ? 'opening' : 'open')}
      </button>}>
      {catalog.phase !== 'ready' && <p role="status">{t('pending')}</p>}
      {candidates.length === 0 && <p>{t('empty')}</p>}
      {issueCount > 0 && <p role="note">{t('unreadable')} ({issueCount})</p>}
      <label>{t('candidate')}<select data-modal-autofocus value={key} disabled={busy} onChange={event => { choose(event.currentTarget.value) }}>
        <option value="">{t('chooseCandidate')}</option>
        {candidates.map(row => <option key={row.key} value={row.key}>{row.title}{row.draftOnly ? ` — ${t('draftOnly')}` : ''}</option>)}
      </select></label>
      {candidate !== undefined && <>
        <p>{t('originalSource')}: {candidate.originalSource ?? t('missingSource')}</p>
        {!availableOriginal && <p role="note">{t('missingSource')}</p>}
        <label>{t('source')}<select value={source ?? ''} disabled={busy || catalog.phase !== 'ready'} onChange={event => {
          const selected = Object.values(catalog.byId).find(row => row?.id === event.currentTarget.value)
          setSource(selected?.id)
        }}>
          <option value="">{t('chooseSource')}</option>
          {Object.values(catalog.byId).map(row => row === undefined ? null : <option key={row.id} value={row.id}>{row.displayTitle} ({row.id})</option>)}
        </select></label>
        {source !== undefined && (source !== candidate.originalSource || candidate.sourceMismatch) && <p role="note">{t('changedSource')}</p>}
      </>}
      {error !== undefined && <p role="alert">{error}</p>}
    </Modal>
  </>
}
