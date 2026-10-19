import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it, vi } from 'vitest'
import type { RightSidebarFeatures } from '@dsh-external/dsh-right-sidebar/client'
import { createResourceViewHost } from '../src/client/face.ts'

vi.mock('@dsh-external/dsh-right-sidebar/client', () => ({ readFeatureMetadata: vi.fn() }))

function host(open: Context['workspaceFileOpener']['open']) {
  const ctx = new Context()
  ctx.provide('workspaceFileOpener', { open })
  // Dispatch does not inspect Sidebar state; all Sidebar calls must fail this fixture.
  const sidebar = new Proxy({} as RightSidebarFeatures, {
    get: (_target, key) => {
      if (key === 'native') return {}
      throw new Error(`unexpected Sidebar access: ${String(key)}`)
    },
  })
  return createResourceViewHost(ctx, sidebar)
}

describe('injected workspace file opening', () => {
  it('preserves the same request, cancellation and current-tab intent', async () => {
    const open = vi.fn<Context['workspaceFileOpener']['open']>().mockResolvedValue()
    const viewer = host(open)
    const request = {
      sessionId: SessionId('synthetic-viewer'), path: '/synthetic/next.md',
      viewId: 'retained-view', sourceInstanceId: 'retained-view', replace: 'current' as const,
      signal: new AbortController().signal, textSelection: { line: 8, column: 3 },
    }
    await viewer.openWorkspaceFile(request)
    expect(open).toHaveBeenCalledExactlyOnceWith(request)
    expect(open.mock.calls[0]?.[0]).toBe(request)
  })

  it('retains the accepted opening failure without another opening attempt', async () => {
    const error = new Error('synthetic handler refused navigation')
    const open = vi.fn<Context['workspaceFileOpener']['open']>().mockRejectedValue(error)
    await expect(host(open).openWorkspaceFile({
      sessionId: SessionId('synthetic-viewer'), path: '/synthetic/next.md',
      viewId: 'retained-view', replace: 'current',
    })).rejects.toBe(error)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('propagates cancellation while the injected opener is pending', async () => {
    const controller = new AbortController()
    const reason = new Error('synthetic navigation cancelled')
    const open = vi.fn<Context['workspaceFileOpener']['open']>(request => new Promise<void>((_resolve, reject) => {
      request.signal?.addEventListener('abort', () => { reject(request.signal?.reason) }, { once: true })
    }))
    const opening = host(open).openWorkspaceFile({
      sessionId: SessionId('synthetic-viewer'), path: '/synthetic/next.md',
      viewId: 'retained-view', replace: 'current', signal: controller.signal,
    })
    const rejected = expect(opening).rejects.toBe(reason)
    controller.abort(reason)
    await rejected
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('routes directory selection through the same injected service', async () => {
    const open = vi.fn<Context['workspaceFileOpener']['open']>().mockResolvedValue()
    const sessionId = SessionId('synthetic-viewer')
    await host(open).launch(sessionId, 'file-manager', { path: '/synthetic/folder' })
    expect(open).toHaveBeenCalledExactlyOnceWith({ sessionId, path: '/synthetic/folder' })
  })
})
