import { registerStreamHandlers } from './stream-handlers.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@dsh-external/dsh-user-files/remote'
import type {} from '@dsh-external/dsh-user-files/client'
import { openWorkspaceFile } from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@dsh-external/dsh-user-files/file-location'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import fileViewerRemote from '@dsh-external/dsh-file-viewer/remote'
import { FilesystemResourceSource } from './filesystem-source.ts'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-modules/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { FileViewerEditorPreferences } from '../types.ts'
import type {} from '@dsh-external/dsh-right-sidebar/client'
import { asFileViewerEditorModule } from './editor-module.ts'
import { EditorPreferencesModel } from './editor-preferences.ts'
import {
  createResourceViewHost,
  createResourceWorkbenchClientService,
} from './face.ts'
import { ResourceWorkbenchPanel } from './ResourceWorkbenchPanel.tsx'
import { en, NS, zh } from './locales.ts'
import type {
  ResourceDescriptor,
  ResourceHandler,
  ResourceHandlerMatch,
  ResourceWorkbenchClientService,
} from './resource.ts'
import {
  IMAGE_RESOURCE_HANDLER_ID,
  RESOURCE_WORKBENCH_VIEW_ID,
  ResourceWorkbenchRuntime,
  TEXT_RESOURCE_HANDLER_ID,
} from './workbench.ts'
import { FILE_VIEWER_CSS } from './styles.ts'
import { ViewerRecoveryButton } from './RecoveryButton.tsx'
import { readFileViewerRecovery } from './recovery.ts'
import { BrowserDraftRecoverySource } from './recovery-source.ts'
import { RECOVERY_NS, recoveryEn, recoveryZh } from './recovery-locales.ts'

export type { EditorLanguage, EditorTextMateLanguage } from './editor-languages.ts'
export type { WorkspaceFileOpenIntent } from '@dsh-external/dsh-user-files/file-location'

export type {
  ResourceTextPosition,
  ResourceLinkTarget,
  ResourceAutomationPreferences,
  ResourceBytesWatchEvent,
  ResourceDescriptor,
  ResourceHandler,
  ResourceHandlerChoice,
  ResourceHandlerDetection,
  ResourceHandlerMatch,
  ResourceHandlerModule,
  ResourceHandlerProps,
  ResourceLoadedBytes,
  ResourceStream,
  ResourceLoadedText,
  ResourceLocation,
  ResourceOpenOptions,
  ResourceOpenTarget,
  ResourceRef,
  ResourceSavedText,
  ResourceSavedDelta,
  ResourceSavedBytes,
  ResourceSource,
  ResourceTextSaveAsTarget,
  ResourceTextWatchEvent,
  ResourceTextAccess,
  ResourceTextStreamEvent,
  ResourceTextRead,
  ResourceViewSnapshot,
  ResourceWorkbenchClientService,
} from './resource.ts'
export { ResourceHandlerId, ResourceMissingError, ResourceSaveConflictError, ResourceConfirmationRequiredError, ResourceSourceId } from './resource.ts'
export { TextBlock, TextDocumentSnapshot as BlockTextDocument, splitTextBlocks } from './text-document.ts'
export type { TextChange, TextBlockPolicy } from './text-document.ts'
export {
  IMAGE_RESOURCE_HANDLER_ID,
  RESOURCE_WORKBENCH_VIEW_ID,
  TEXT_RESOURCE_HANDLER_ID,
} from './workbench.ts'

/** Text synchronization types used by handlers and source providers. */
export type {
  FileViewerActivities as TextDocumentActivities,
  FileViewerFailure as TextDocumentFailure,
  FileViewerErrorCode as TextDocumentErrorCode,
  FileViewerInstanceSnapshot as TextDocumentSnapshot,
  FileViewerOperation as TextDocumentOperation,
  FileViewerSyncStatus as TextDocumentSyncStatus,
} from './service.ts'

/** Client services required by generic resource views. */
export const inject = ['remote']

function imageMatch(descriptor: ResourceDescriptor): ResourceHandlerMatch | false {
  return descriptor.mediaType?.toLowerCase().startsWith('image/') === true ? { role: 'default' } : false
}

function valueOf<T>(result: RemoteResult<T>): T {
  if (result.ok) return result.value
  throw result.error
}

async function registerRuntime(ctx: Context): Promise<() => void> {
  const metadata = valueOf(await ctx.remote.fileViewer.metadata())
  const t = ctx.locale.bind(NS)
  const host = createResourceViewHost(ctx, ctx.rightSidebar)
  const runtime = new ResourceWorkbenchRuntime({
    host,
    textBlockPolicy: { minBytes: metadata.textBlockMinBytes, targetBytes: metadata.textBlockTargetBytes, maxBytes: metadata.textBlockMaxBytes },
    largeEditCheckDelayMs: metadata.largeEditCheckDelayMs,
    largeFileBytes: metadata.largeFileBytes,
    progressiveFlushIntervalMs: metadata.progressiveFlushIntervalMs,
    hugeFileBytes: metadata.hugeFileBytes,
    describeWrittenCopy: message => `${ctx.locale.bind(RECOVERY_NS)('writtenCopy')}: ${message}`,
    confirmDiscard: () => window.confirm(t('confirmClose')),
    confirmSaveAsOverwrite: path => window.confirm(`${t('confirmSaveAsOverwrite')}\n${path}`),
    confirmHandlerSwitch: () => window.confirm(t('confirmHandlerSwitch')),
  })
  const service: ResourceWorkbenchClientService = createResourceWorkbenchClientService(runtime)
  ctx.provide('resourceWorkbench', service)
  const editorForm = ctx.configForms.get<{ editorPreferences: FileViewerEditorPreferences }>('dsh-file-viewer')
  const editorPreferences = new EditorPreferencesModel({
    editorSettings: async () => valueOf(await ctx.remote.fileViewer.editorSettings()),
    setEditorSettings: async update => {
      const validated = valueOf(await ctx.remote.fileViewer.validateEditorSettings(update))
      const accepted = await editorForm.mutate(Object.entries(validated).map(([field, value]) => ({
        op: 'set' as const, path: ['editorPreferences', field], value,
      })))
      if (!accepted) throw new Error(t('editorSettingsFailed'))
      return valueOf(await ctx.remote.fileViewer.editorSettings())
    },
  })
  const offEditorForm = ctx.effect(() => editorForm.subscribe(() => { void editorPreferences.refresh() }))
  const openEditorConfiguration = async (viewId: string): Promise<void> => {
    const path = valueOf(await ctx.remote.fileViewer.editorSettingsDocument())
    const { sessionId } = runtime.snapshot(viewId).descriptor.ref
    const resolved = valueOf(await ctx.remote.userFiles.resolve({ sessionId, path }))
    await runtime.open({
      ref: { sessionId, sourceId: source.id, resourceId: resolved.path },
      name: resolved.name, kind: resolved.kind,
      ...(resolved.mediaType === undefined ? {} : { mediaType: resolved.mediaType }),
      ...(resolved.size === undefined ? {} : { size: resolved.size }),
    }, { handlerId: TEXT_RESOURCE_HANDLER_ID, preview: false })
  }

  let editorModule: ReturnType<typeof asFileViewerEditorModule> | undefined
  let editorRequest: Promise<ReturnType<typeof asFileViewerEditorModule>> | undefined
  const loadEditor = async () => {
    if (editorModule !== undefined) return editorModule
    editorRequest ??= ctx.modules
      .import('@dsh-external/dsh-file-viewer-editor/client', '', {})
      .then(asFileViewerEditorModule)
    editorModule = await editorRequest
    return editorModule
  }

  const textHandler: ResourceHandler = {
    id: TEXT_RESOURCE_HANDLER_ID,
    label: () => t('textHandler'),
    document: 'text',
    supports: capabilities => capabilities.text,
    match: () => ({ role: 'available' }),
    load: async () => {
      const module = await import('./text-handler.tsx')
      return { View: module.createTextResourceView({ editorLanguages: runtime.editorLanguages, editorPreferences, openEditorConfiguration, loadEditor, confirm: message => window.confirm(message), t }) }
    },
  }
  const imageHandler: ResourceHandler = {
    id: IMAGE_RESOURCE_HANDLER_ID,
    label: () => t('imageHandler'),
    supports: capabilities => capabilities.bytes,
    match: imageMatch,
    load: async () => {
      const module = await import('./image-handler.tsx')
      return { View: module.createImageResourceView(t('imageDecodeFailed'), t('handlerLoading')) }
    },
  }
  const offTextHandler = runtime.registerHandler(textHandler)
  const offImageHandler = runtime.registerHandler(imageHandler)
  const offStreamHandlers = registerStreamHandlers(ctx, service)
  const resolveFile = async (sessionId: SessionId, path: string, signal: AbortSignal): Promise<ResourceDescriptor> => {
    const resolved = valueOf(await ctx.remote.userFiles.resolve({ sessionId, path }, signal))
    return {
      ref: { sessionId, sourceId: source.id, resourceId: resolved.path },
      name: resolved.name, kind: resolved.kind,
      ...(resolved.mediaType === undefined ? {} : { mediaType: resolved.mediaType }),
      ...(resolved.size === undefined ? {} : { size: resolved.size }),
    }
  }
  const source: FilesystemResourceSource = new FilesystemResourceSource({
    resolveLink: async (sessionId, path, signal) => resolveFile(sessionId, path, signal),
    prepareTextSaveAs: async (sessionId, path, signal) => valueOf(await ctx.remote.userFiles.prepareTextSaveAs({ sessionId, path, allowLargeFile: true }, signal)),
    saveTextAs: async (sessionId, path, text, expectedRevision, signal) => valueOf(await ctx.remote.userFiles.saveTextAs({
      sessionId, path, text, allowLargeFile: true,
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    }, signal)),
    prepareTextRead: async (request, signal) => valueOf(await ctx.remote.userFiles.prepareTextRead(request, signal)),
    readTextChunk: async (request, signal) => valueOf(await ctx.remote.userFiles.readTextChunk(request, signal)),
    finishTextRead: async (request, signal) => valueOf(await ctx.remote.userFiles.finishTextRead(request, signal)),
    deltaText: async (sessionId, path, baseHash, background, maxPatchBytes, signal, access) => valueOf(await ctx.remote.userFiles.deltaText({ sessionId, path, baseHash, background, maxPatchBytes, ...access }, signal)),
    readBytes: async (sessionId, path, signal) => valueOf(await ctx.remote.userFiles.readBytes({ sessionId, path }, signal)),
    patchText: async (sessionId, path, ranges, signal, access) => valueOf(await ctx.remote.userFiles.patchText({ sessionId, path, ranges, ...access }, signal)),
    saveBytes: async (sessionId, path, dataBase64, version, signal) => valueOf(await ctx.remote.userFiles.saveBytes({ sessionId, path, dataBase64, version }, signal)),
    openLocation: async (sessionId, path, viewId) => {
      await openWorkspaceFile(ctx, {
        sessionId, path, replace: 'current',
        ...(viewId === undefined ? {} : { viewId, sourceInstanceId: viewId }),
      })
    },
    openExternal: async (sessionId, path, signal) => {
      signal.throwIfAborted()
      await openWorkspaceFile(ctx, { sessionId, path, mode: 'system', signal })
    },
  }, metadata)
  const offSource = runtime.registerSource(source)
  const recoverySource = new BrowserDraftRecoverySource(localStorage, source)
  const offRecoverySource = runtime.registerSource(recoverySource)
  const offNativeType = ctx.rightSidebar.registerView(RESOURCE_WORKBENCH_VIEW_ID, {
    multiple: true, keepMounted: true, title: () => ctx.locale.bind(RECOVERY_NS)('recover'),
    guide: [{ id: 'file-viewer-recovery', order: 40, title: () => ctx.locale.bind(RECOVERY_NS)('recover') }],
  })
  const offRestorer = runtime.registerRestorer()
  const offOpen = ctx.on('chat/open-workspace-file', async (request, next) => {
    const navigation = await host.beginNavigation(request.sessionId, {
      request, ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.target === undefined ? {} : { target: request.target }),
      ...((request.sourceInstanceId ?? request.viewId) === undefined ? {} : { sourceInstanceId: request.sourceInstanceId ?? request.viewId }),
    })
    if (!navigation.current()) return
    const descriptor = await resolveFile(request.sessionId, request.path, navigation.signal)
    if (!navigation.current()) return
    if (descriptor.kind !== 'file' || runtime.listOpenWith(descriptor).length === 0) return next()
    const selection = request.textSelection
    if (request.replace === 'current' && request.viewId !== undefined) {
      const outcome = await runtime.navigateTo(request.viewId, {
        descriptor,
        ...(selection === undefined ? {} : { textSelection: selection }),
      }, navigation)
      if (outcome !== 'unhandled') return
    }
    await runtime.open(descriptor, {
      navigation,
      ...(selection === undefined ? {} : { textSelection: selection }),
      ...(request.preview === undefined ? {} : { preview: request.preview }),
      ...(request.target === undefined ? {} : { target: request.target }),
    })
  })

  const offPagePersistence = ctx.effect(() => {
    const flush = () => { runtime.flushDrafts() }
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush) }
  }, 'resource-workbench: flush drafts before page suspension')

  const offPresentation = ctx.effect(() => {
    const offLocale = ctx.locale.register(NS, { zh, en })
    const offRecoveryLocale = ctx.locale.register(RECOVERY_NS, { zh: recoveryZh, en: recoveryEn })
    const style = document.createElement('style')
    style.dataset.pluginCss = '@dsh-external/dsh-file-viewer'
    style.textContent = FILE_VIEWER_CSS
    document.head.appendChild(style)
    return () => { offLocale(); offRecoveryLocale(); style.remove() }
  }, 'resource-workbench: locale and styles')

  const offView = ctx.slots.inject('rightbar.view', () => ctx.slots.register({
    name: 'rightbar.view',
    id: RESOURCE_WORKBENCH_VIEW_ID,
    locale: NS,
    inject: () => ({ service }),
  }, ResourceWorkbenchPanel))

  const offRecoveryGuide = ctx.slots.inject('sidebar.right.tab.guide.entry', () => ctx.slots.register({
    name: 'sidebar.right.tab.guide.entry', key: RESOURCE_WORKBENCH_VIEW_ID,
    inject: () => ({ sessions: ctx.sessions.list, read: () => readFileViewerRecovery(localStorage),
      t: ctx.locale.bind(RECOVERY_NS),
      reopen: async (candidate: { readonly key: string }, chosen: SessionId, signal: AbortSignal) => {
        const record = readFileViewerRecovery(localStorage).entries.find(entry => entry.key === candidate.key)
        if (record === undefined) throw new Error('file-viewer: original recovery record is unavailable')
        const { format: _format, handlerId, textSelection, ...original } = record.descriptor
        const exact = chosen === original.ref.sessionId && record.sourceMismatch !== true && runtime.hasSource(original.ref.sourceId)
        const descriptor = exact ? original : record.draftKey !== undefined
          ? recoverySource.descriptor(record, chosen, `${ctx.locale.bind(RECOVERY_NS)('copyName')}: ${original.name}`)
          : { ...original, ref: { ...original.ref, sessionId: chosen } }
        if (!runtime.hasSource(descriptor.ref.sourceId)) throw new Error('file-viewer: chosen resource source is unavailable; original data retained')
        const navigation = await host.beginNavigation(chosen, { signal })
        await runtime.open(descriptor, { navigation, preview: false,
          ...(textSelection === undefined ? {} : { textSelection }),
          ...((exact ? handlerId : TEXT_RESOURCE_HANDLER_ID) === undefined ? {} : { handlerId: exact ? handlerId! : TEXT_RESOURCE_HANDLER_ID }),
        })
      },
    }),
  }, ViewerRecoveryButton))

  return () => {
    offOpen()
    offPagePersistence()
    offRestorer()
    offRecoveryGuide()
    offNativeType()
    offRecoverySource()
    offView()
    offPresentation()
    offStreamHandlers()
    offImageHandler()
    offTextHandler()
    offSource()
    offEditorForm()
    editorPreferences.dispose()
    runtime.dispose()
  }
}

/** @param ctx Browser Client context. @returns Plugin disposer after registration completes. */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(fileViewerRemote)
  const runtime = ctx.inject(['slots', 'locale', 'modules', 'configForms', 'rightSidebar', 'sessions', 'remote.session', 'remote.userFiles', 'remote.fileViewer'], registerRuntime)
  try {
    await runtime
  } catch (error: unknown) {
    await runtime.dispose()
    await disposeRemote()
    throw error
  }
  return async () => { await runtime.dispose(); await disposeRemote() }
}
