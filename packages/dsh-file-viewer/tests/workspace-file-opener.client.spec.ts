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
  it('routes directory selection through the same injected service', async () => {
    const open = vi.fn<Context['workspaceFileOpener']['open']>().mockResolvedValue()
    const sessionId = SessionId('synthetic-viewer')
    await host(open).launch(sessionId, 'file-manager', { path: '/synthetic/folder' })
    expect(open).toHaveBeenCalledExactlyOnceWith({ sessionId, path: '/synthetic/folder' })
  })
})
