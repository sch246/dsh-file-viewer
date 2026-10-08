/** Read-only discovery of released feature descriptors and exact browser draft identities. */
import { readLegacyFeatureRecovery } from '@dsh-external/dsh-right-sidebar/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { ResourceSourceId, type ResourceRef } from './resource.ts'
import { parseDraft, type PersistedDraft } from './service.ts'
import { parsePersisted, RESOURCE_WORKBENCH_VIEW_ID, type PersistedResourceView } from './workbench.ts'
import type { ViewerRecoveryCandidate } from './RecoveryButton.tsx'

const DRAFT_PREFIX = 'dsh-file-viewer:draft:'

/** A reopening candidate retains feature metadata and the original draft key independently. */
export interface FileViewerRecoveryRecord extends ViewerRecoveryCandidate {
  readonly descriptor: PersistedResourceView
  readonly draftKey?: string
}

/** Discovery failures remain visible while their original bytes remain untouched. */
export interface FileViewerRecoveryIssue {
  readonly storageKey: string
  readonly reason: string
}

/** Feature-owned candidates; no layout or UUID is imported. */
export interface FileViewerRecoveryScan {
  readonly entries: readonly FileViewerRecoveryRecord[]
  readonly issues: readonly FileViewerRecoveryIssue[]
}

/**
 * Discover descriptors and draft-only documents without writing browser storage.
 * @param storage Original browser storage, limited to read operations.
 * @returns Explicit candidates and diagnostics, including malformed draft records.
 */
export function readFileViewerRecovery(storage: Pick<Storage, 'length' | 'key' | 'getItem'>): FileViewerRecoveryScan {
  const legacy = readLegacyFeatureRecovery(storage)
  const issues: FileViewerRecoveryIssue[] = [...legacy.issues]
  const entries: FileViewerRecoveryRecord[] = []
  const coveredDrafts = new Set<string>()
  for (const entry of legacy.entries) {
    if (entry.viewId !== RESOURCE_WORKBENCH_VIEW_ID) continue
    const descriptor = parsePersisted(entry.descriptor)
    if (descriptor === undefined) { issues.push({ storageKey: entry.location.storageKey, reason: 'invalid-resource-descriptor' }); continue }
    const draftKey = `${DRAFT_PREFIX}${JSON.stringify([descriptor.ref.sessionId, descriptor.ref.sourceId, descriptor.ref.resourceId])}`
    coveredDrafts.add(draftKey)
    let validDraft = false
    try { const raw = storage.getItem(draftKey); validDraft = raw !== null && parseDraft(raw) !== undefined }
    catch (_unreadableDraft) { /* The draft enumeration reports the unreadable original separately. */ }
    entries.push({ key: JSON.stringify(entry.location), title: entry.title, originalSource: descriptor.ref.sessionId,
      sourceMismatch: entry.sourceSessionId !== undefined && entry.sourceSessionId !== descriptor.ref.sessionId,
      draftOnly: false, descriptor, ...(validDraft ? { draftKey } : {}) })
  }
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (key === null || !key.startsWith(DRAFT_PREFIX)) continue
      try {
        const ref = readDraftIdentity(key)
        const raw = storage.getItem(key)
        if (raw === null || parseDraft(raw) === undefined) throw new Error('unsupported-draft')
        if (coveredDrafts.has(key)) continue
        const name = ref.resourceId.split(/[\\/]/).at(-1) || ref.resourceId
        entries.push({ key, title: name, originalSource: ref.sessionId, draftOnly: true, draftKey: key,
          descriptor: { format: 1, ref, name } })
      } catch (error) {
        issues.push({ storageKey: key, reason: error instanceof Error ? error.message : String(error) })
      }
    }
  } catch (error) {
    issues.push({ storageKey: '', reason: error instanceof Error ? error.message : String(error) })
  }
  return { entries, issues }
}

/** @param key Original storage key. @returns Exact source-bound identity; invalid keys throw. */
export function readDraftIdentity(key: string): ResourceRef {
  if (!key.startsWith(DRAFT_PREFIX)) throw new Error('invalid-draft-key')
  const value: unknown = JSON.parse(key.slice(DRAFT_PREFIX.length))
  if (!Array.isArray(value) || value.length !== 3 || value.some(part => typeof part !== 'string') || value[2] === '') {
    throw new Error('invalid-draft-identity')
  }
  return { sessionId: SessionId(value[0]), sourceId: ResourceSourceId(value[1]), resourceId: value[2] }
}

/** @param storage Original storage. @param key Selected original key. @returns Valid original draft; absence or unsupported data throws without writing. */
export function readRecoveryDraft(storage: Pick<Storage, 'getItem'>, key: string): PersistedDraft {
  readDraftIdentity(key)
  const raw = storage.getItem(key)
  const draft = raw === null ? undefined : parseDraft(raw)
  if (draft === undefined) throw new Error('file-viewer: selected browser draft is unavailable or unsupported')
  return draft
}
