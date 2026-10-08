import { describe, expect, it } from 'vitest'
import { readDraftIdentity, readFileViewerRecovery, readRecoveryDraft } from '../src/client/recovery.ts'

function storage(values: Record<string, string>): Pick<Storage, 'length' | 'key' | 'getItem'> {
  const keys = Object.keys(values)
  return { length: keys.length, key: index => keys[index] ?? null, getItem: key => values[key] ?? null }
}

describe('released file recovery', () => {
  it('finds source-bound draft-only text and reports malformed neighbors without changing original bytes', () => {
    const key = 'dsh-file-viewer:draft:["child-session","filesystem","/lost.txt"]'
    const values = { [key]: JSON.stringify({ format: 1, baseText: 'base', localText: 'unsaved' }),
      'dsh-file-viewer:draft:["child-session","filesystem","/broken.txt"]': '{' }
    const before = JSON.stringify(values)
    const scan = readFileViewerRecovery(storage(values))
    expect(scan.entries).toMatchObject([{ originalSource: 'child-session', draftOnly: true, draftKey: key,
      descriptor: { ref: { sessionId: 'child-session', sourceId: 'filesystem', resourceId: '/lost.txt' } } }])
    expect(scan.issues).toHaveLength(1)
    expect(readRecoveryDraft(storage(values), key).localText).toBe('unsaved')
    expect(JSON.stringify(values)).toBe(before)
    expect(() => readDraftIdentity('dsh-file-viewer:draft:["child-session","filesystem"]')).toThrow('invalid-draft-identity')
  })

  it('retains conflicting saved source attribution as an explicit source decision and never reuses the old UUID', () => {
    const values = { '@dsh-external/dsh-right-sidebar/workbench/workspace/2': JSON.stringify({ version: 2,
      workspaces: { workspace: { root: { kind: 'group', instances: [{ id: 'old-uuid', viewId: 'resource-workbench',
        title: 'Saved file', sourceSessionId: 'wrong-source', restoreDescriptor: { format: 1,
          ref: { sessionId: 'actual-child', sourceId: 'filesystem', resourceId: '/saved.txt' }, name: 'saved.txt' } }] } } } }) }
    const scan = readFileViewerRecovery(storage(values))
    expect(scan.entries).toMatchObject([{ originalSource: 'actual-child', sourceMismatch: true, draftOnly: false }])
    expect(scan.entries[0]!.descriptor).not.toHaveProperty('instanceId')
    expect(scan.entries[0]!.descriptor).not.toHaveProperty('groupId')
  })
})
