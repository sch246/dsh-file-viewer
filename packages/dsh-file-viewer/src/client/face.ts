import type { EditorLanguage } from './editor-languages.ts'
import type { FileViewerTextChange } from './editor-module.ts'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { openWorkspaceFile } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { Context } from '@deepseek-ai/cordis'
import { readFeatureMetadata, type RightSidebarFeatures } from '@dsh-external/dsh-right-sidebar/client'
import type { SidebarRightNavigation as RightSidebarNavigation } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SidebarRightContentCheckpoint } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
type JsonValue = SidebarRightContentCheckpoint['metadata']
import type { ResourceBytesWatchEvent, ResourceAutomationPreferences } from './resource.ts'
import type {
  ResourceDescriptor,
  ResourceHandler,
  ResourceHandlerId,
  ResourceNavigationTarget,
  ResourceOpenOptions,
  ResourceSource,
  ResourceWorkbenchClientService,
} from './resource.ts'
import {
  ResourceWorkbenchRuntime,
  type ResourceViewHost,
  type ResourceViewDestination,
} from './workbench.ts'

/** @param instanceId Business identity. @param descriptor Released feature JSON. @returns Native-owned feature metadata. */
function metadataFor(instanceId: string, descriptor: unknown): JsonValue {
  // The feature's persistence writer produces JSON; serialization removes optional undefined fields.
  const restoreDescriptor: JsonValue = JSON.parse(JSON.stringify(descriptor))
  return { instanceId, viewId: 'resource-workbench', restoreDescriptor }
}

/** Resolve relative feature placement through native panes and capture it for prepared opening. @param ctx Client context with the sole workspace-file facade. @param rightSidebar Native feature face. @returns Prepared resource participant over native transactions. */
export function createResourceViewHost(ctx: Context, rightSidebar: RightSidebarFeatures): ResourceViewHost {
  const native = rightSidebar.native
  const target = (viewId: string) => rightSidebar.targetForInstance(viewId)
  type SplitDirection = 'left' | 'right' | 'top' | 'bottom'
  const placements = new WeakMap<RightSidebarNavigation, {
    readonly target: ResourceOpenOptions['target']
    readonly destination: ResourceViewDestination | undefined
    readonly splitDirection?: SplitDirection
  }>()
  const resolveDestination: ResourceViewHost['resolveDestination'] = (navigation, requested) => {
    const retained = placements.get(navigation)
    if (retained !== undefined && (requested === undefined || retained.target === requested)) return retained.destination
    if (requested === undefined) {
      const destination = { groupId: navigation.groupId }
      placements.set(navigation, { target: requested, destination })
      return destination
    }
    const origin = 'groupId' in requested ? native.resolvePaneTarget(navigation.groupId, requested.groupId)
      : rightSidebar.targetForInstance(requested.fromInstanceId, navigation.groupId)
    if (origin === undefined) throw new Error('resource-workbench: native destination is stale')
    const direction = 'direction' in requested ? requested.direction : 'center'
    const edge = direction === 'up' ? 'top' : direction === 'down' ? 'bottom' : direction
    const adjacent = edge === 'center' ? origin : native.adjacentPaneTarget(navigation.groupId, origin.paneId, edge)
    if (!navigation.claim(adjacent ?? origin)) throw new Error('resource-workbench: native destination is stale')
    const destination = adjacent === undefined ? undefined : { groupId: navigation.groupId, paneId: adjacent.paneId }
    placements.set(navigation, { target: requested, destination, ...(edge !== 'center' && adjacent === undefined ? { splitDirection: edge } : {}) })
    return destination
  }
  const placementFor = (navigation: RightSidebarNavigation, options: Pick<ResourceOpenOptions, 'target' | 'preview'>) => {
    resolveDestination(navigation, options.target)
    const splitDirection = placements.get(navigation)!.splitDirection
    return {
      ...(options.preview === undefined ? {} : { preview: options.preview }),
      preferNewPane: splitDirection !== undefined,
      ...splitDirection === undefined ? {} : { splitDirection },
    }
  }
  const requireTarget = (viewId: string) => {
    const captured = target(viewId)
    if (captured === undefined) throw new Error(`resource-workbench: native target "${viewId}" is unavailable`)
    return captured
  }
  const callbacks = (input: { readonly onClose?: Parameters<ResourceViewHost['open']>[1]['onClose']; readonly onClosed?: () => void; readonly onRestored?: () => void; readonly onNavigate?: (descriptor: unknown, navigation: RightSidebarNavigation) => boolean | Promise<boolean> }) => ({
    ...(input.onClose === undefined ? {} : { onClose: input.onClose }),
    ...(input.onClosed === undefined ? {} : { onClosed: input.onClosed }),
    ...(input.onRestored === undefined ? {} : { onRestored: input.onRestored }),
    ...(input.onNavigate === undefined ? {} : { onNavigate: (metadata: JsonValue, navigation: RightSidebarNavigation) =>
      input.onNavigate!(readFeatureMetadata(metadata, 'resource-workbench').restoreDescriptor, navigation) }),
  })
  return {
    openWorkspaceFile: request => openWorkspaceFile(ctx, request),
    openNativeFile: async (path, navigation, options = {}) => {
      const placement = placementFor(navigation, options)
      const cwd = ctx.sessions.list.getSnapshot().byId[navigation.sourceSessionId]?.cwd
      return navigation.open({ type: 'resource', address: fileAddressFor(navigation.sourceSessionId, cwd, path),
        options: { kind: 'text', ...placement,
          ...(options.line === undefined ? {} : { params: { line: options.line } }) },
      })
    },
    open: async (sessionId, input, options) => {
      const navigation = options.navigation ?? await native.beginSourceNavigation(sessionId)
      const placement = placementFor(navigation, options)
      return navigation.open({ type: 'resource', address: `dsh-resource://feature/${encodeURIComponent(input.viewId)}/${encodeURIComponent(input.id)}`,
        options: { kind: input.viewId, ...placement },
      }, { content: { metadata: metadataFor(input.id, input.restoreDescriptor), title: input.title,
        ...(input.resourceMissing === undefined ? {} : { resourceMissing: input.resourceMissing }), callbacks: callbacks(input), publication: options.publication } })
    },
    beginNavigation: async (sessionId, options = {}) => {
      const origin = options.sourceInstanceId === undefined ? undefined : target(options.sourceInstanceId)
      const navigation = await native.beginSourceNavigation(sessionId, {
        ...(origin === undefined ? {} : { target: origin }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.request === undefined ? {} : { request: options.request }),
      })
      resolveDestination(navigation, options.target)
      return navigation
    },
    claim: (viewId, navigation) => {
      const captured = rightSidebar.targetForInstance(viewId, navigation.groupId)
      return captured !== undefined && navigation.claim(captured)
    },
    commit: (_viewId, destination, publication, navigation) => navigation.commit({
      metadata: metadataFor(_viewId, destination.descriptor),
      ...(destination.title === undefined ? {} : { title: destination.title }),
      ...(destination.resourceMissing === undefined ? {} : { resourceMissing: destination.resourceMissing }),
      ...(destination.pin === undefined ? {} : { pin: destination.pin }),
      ...(destination.reveal === undefined ? {} : { reveal: destination.reveal }),
      ...(destination.sourceSessionId === undefined ? {} : { sourceSessionId: destination.sourceSessionId }),
    }, publication),
    update: (_sessionId, viewId, update) => {
      const captured = requireTarget(viewId)
      const record = native.openTabs.getSnapshot().find(tab => tab.tabId === captured.tabId && tab.groupId === captured.groupId)
      if (record === undefined) throw new Error('resource-workbench: native checkpoint target is unavailable')
      const previous = readFeatureMetadata(record.metadata, 'resource-workbench')
      const resourceMissing = update.resourceMissing ?? record.resourceMissing
      if (!native.checkpoint(captured, { metadata: metadataFor(viewId, update.restoreDescriptor ?? previous.restoreDescriptor),
        title: update.title ?? record.title, ...(resourceMissing === undefined ? {} : { resourceMissing }) })) {
        throw new Error('resource-workbench: native checkpoint target is stale')
      }
    },
    pin: (_sessionId, viewId) => { native.pin(requireTarget(viewId)) },
    resolveDestination,
    target: (viewId, navigation) => rightSidebar.targetForInstance(viewId, navigation.groupId),
    launch: async (sessionId, selectorId, selection) => {
      if (selectorId !== 'file-manager' || typeof selection !== 'object' || selection === null || !('path' in selection) || typeof selection.path !== 'string') {
        throw new Error('resource-workbench: this legacy selector has no native preparation entry')
      }
      await openWorkspaceFile(ctx, { sessionId, path: selection.path })
    },
    registerRestorer: (viewId, restore) => native.registerContentRestorer(viewId, async context => {
      const metadata = readFeatureMetadata(context.metadata, viewId)
      const restored = await restore({ sessionId: context.sourceSessionId, instanceId: metadata.instanceId,
        descriptor: metadata.restoreDescriptor, signal: context.signal })
      return restored === undefined ? undefined : { ...restored, callbacks: callbacks(restored.callbacks) }
    }),
    close: async (_sessionId, viewId) => { await native.requestClose(requireTarget(viewId)) },
  }
}

/** @param runtime Sole resource-workbench runtime. @returns Frozen public resource service. */
export function createResourceWorkbenchClientService(
  runtime: ResourceWorkbenchRuntime,
): ResourceWorkbenchClientService {
  return Object.freeze({
    registerEditorLanguage: (language: EditorLanguage) => runtime.editorLanguages.register(language),
    registerSource: (source: ResourceSource) => runtime.registerSource(source),
    registerHandler: (handler: ResourceHandler) => runtime.registerHandler(handler),
    open: (descriptor: ResourceDescriptor, options?: ResourceOpenOptions) => runtime.open(descriptor, options),
    navigateLink: (viewId: string, href: string) => runtime.navigateLink(viewId, href),
    navigateTo: (viewId: string, target: ResourceNavigationTarget, navigation?: RightSidebarNavigation) => runtime.navigateTo(viewId, target, navigation),
    openWorkspaceLink: (viewId: string, href: string) => runtime.openWorkspaceLink(viewId, href),
    readLinkedBytes: (viewId: string, href: string, signal: AbortSignal) => runtime.readLinkedBytes(viewId, href, signal),
    listOpenWith: (descriptor: ResourceDescriptor) => runtime.listOpenWith(descriptor),
    switchHandler: (viewId: string, handlerId: ResourceHandlerId) => runtime.switchHandler(viewId, handlerId),
    setAssociation: (descriptor: ResourceDescriptor, handlerId: ResourceHandlerId | undefined, scope?: 'type' | 'resource') => {
      runtime.setAssociation(descriptor, handlerId, scope)
    },
    snapshot: (viewId: string) => runtime.snapshot(viewId),
    subscribe: (viewId: string, listener: () => void) => runtime.subscribe(viewId, listener),
    loadHandler: (viewId: string) => runtime.loadHandler(viewId),
    getStream: (viewId: string, signal: AbortSignal) => runtime.getStream(viewId, signal),
    readBytes: (viewId: string, signal: AbortSignal) => runtime.readBytes(viewId, signal),
    writeBytes: (viewId: string, bytes: Uint8Array, version: unknown, signal: AbortSignal) =>
      runtime.writeBytes(viewId, bytes, version, signal),
    watchBytes: (viewId: string, listener: (event: ResourceBytesWatchEvent) => void) => runtime.watchBytes(viewId, listener),
    markEdited: (viewId: string) => { runtime.markEdited(viewId) },
    registerCloseGuard: (viewId: string, guard: () => boolean | Promise<boolean>) => runtime.registerCloseGuard(viewId, guard),
    textDocumentId: (viewId: string) => runtime.textDocumentId(viewId),
    textSnapshot: (viewId: string) => runtime.textSnapshot(viewId),
    subscribeText: (viewId: string, listener: () => void) => runtime.subscribeText(viewId, listener),
    editText: (viewId: string, text: string) => { runtime.editText(viewId, text) },
    editTextChanges: (viewId: string, changes: readonly FileViewerTextChange[]) => { runtime.editTextChanges(viewId, changes) },
    saveText: (viewId: string) => runtime.saveText(viewId),
    saveTextAs: (viewId: string, path: string) => runtime.saveTextAs(viewId, path),
    refreshText: (viewId: string) => runtime.refreshText(viewId),
    cancelTextLoad: (viewId: string) => runtime.cancelTextLoad(viewId),
    confirmTextLoad: (viewId: string) => runtime.confirmTextLoad(viewId),
    setTextDraftPersistence: (viewId: string, enabled: boolean) => { runtime.setTextDraftPersistence(viewId, enabled) },
    overwriteSourceText: (viewId: string) => runtime.overwriteSourceText(viewId),
    discardLocalText: (viewId: string) => { runtime.discardLocalText(viewId) },
    setTextAutomation: (viewId: string, name: 'autoUpdate' | 'autoSave', enabled: boolean) => {
      runtime.setTextAutomation(viewId, name, enabled)
    },
    automationDefaults: () => runtime.automationDefaults(),
    subscribeAutomationDefaults: (listener: () => void) => runtime.subscribeAutomationDefaults(listener),
    setGlobalAutomation: (name: keyof ResourceAutomationPreferences, enabled: boolean) => {
      runtime.setGlobalAutomation(name, enabled)
    },
    getViewState: (viewId: string, handlerId: ResourceHandlerId) => runtime.getViewState(viewId, handlerId),
    setViewState: (viewId: string, handlerId: ResourceHandlerId, state: unknown) => {
      runtime.setViewState(viewId, handlerId, state)
    },
    selectLocation: (viewId: string, selection?: unknown) => runtime.selectLocation(viewId, selection),
    openExternal: (viewId: string) => runtime.openExternal(viewId),
    close: (viewId: string) => runtime.close(viewId),
  })
}
