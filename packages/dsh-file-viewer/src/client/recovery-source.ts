/** Explicit recoverable text copies retain original browser draft bytes and use guarded filesystem Save As. */
import { ResourceSourceId, type ResourceDescriptor, type ResourceRef, type ResourceSource } from './resource.ts'
import { readRecoveryDraft, type FileViewerRecoveryRecord } from './recovery.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FilesystemResourceSource } from './filesystem-source.ts'

/** Browser draft copies have a separate identity from live filesystem resources. */
export class BrowserDraftRecoverySource implements ResourceSource {
  readonly id = ResourceSourceId('recovered-browser-draft')
  readonly defaults = { autoUpdate: false, autoSave: false }

  /** @param storage Original browser drafts, read-only. @param filesystem Guarded publication provider for explicit Save As. */
  constructor(readonly storage: Pick<Storage, 'getItem'>, readonly filesystem: FilesystemResourceSource) {}

  /** @param ref Copy identity with an original storage key. @param signal Source lifetime. @returns The original Local text; no live file is read or overwritten. */
  async readText(ref: ResourceRef, signal: AbortSignal) {
    signal.throwIfAborted()
    const draft = readRecoveryDraft(this.storage, ref.resourceId)
    return { text: draft.localText }
  }

  /** @param ref Recovery copy. @param path Explicit new file destination. @param signal Cancellation. @returns Fresh filesystem destination with its own source identity. */
  prepareTextSaveAs(ref: ResourceRef, path: string, signal: AbortSignal) {
    return this.filesystem.prepareTextSaveAs({ ...ref, sourceId: this.filesystem.id }, path, signal)
  }

  /** @param ref Recovery copy. @param target Guarded filesystem destination. @param text Captured Local. @param signal Cancellation. @returns Actual filesystem publication result. */
  saveTextAs(ref: ResourceRef, target: Parameters<FilesystemResourceSource['saveTextAs']>[1], text: string, signal: AbortSignal) {
    return this.filesystem.saveTextAs({ ...ref, sourceId: this.filesystem.id }, target, text, signal)
  }

  /** @param record Selected original draft. @param sessionId User-selected exact source Session. @param name Locale-owned recovery copy name. @returns A new source-neutral copy descriptor; original bytes stay unchanged. */
  descriptor(record: FileViewerRecoveryRecord, sessionId: SessionId, name: string): ResourceDescriptor {
    if (record.draftKey === undefined) throw new Error('file-viewer: this archived view has no recoverable browser draft')
    readRecoveryDraft(this.storage, record.draftKey)
    return { ref: { sessionId, sourceId: this.id, resourceId: record.draftKey }, name, mediaType: 'text/plain', kind: 'file' }
  }
}
