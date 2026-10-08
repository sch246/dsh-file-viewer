/** Built Host Config and theme-validation checks; no browser workflow replica. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { updateVolatile } from '../harness/vendor/cosmokit/lib/index.js'
import { Config, apply } from '../packages/dsh-file-viewer/lib/index.js'
import { FileViewerEditorSettings } from '../packages/dsh-file-viewer/lib/types/editor-settings.js'

test('native appearance defaults and Config validation remain available without a saved preference', () => {
  const config = Config({ resourcePollIntervalMs: 2000 })
  assert.deepEqual(config.editorPreferences.get(), { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 13, theme: 'auto' })
  assert.throws(() => Config({ resourcePollIntervalMs: 2000, editorPreferences: { fontFamily: ' ', fontSize: 13, theme: 'auto' } }))
  assert.throws(() => Config({ resourcePollIntervalMs: 2000, editorPreferences: { fontSize: 100 } }))
  assert.throws(() => apply({}, Config({ resourcePollIntervalMs: 2000, textBlockMinBytes: 8, textBlockTargetBytes: 4 })), /must be ordered/)
  assert.throws(() => apply({}, Config({ resourcePollIntervalMs: 2000, hugeFileBytes: 1 })), /must exceed/)
  assert.throws(() => apply({}, Config({ resourcePollIntervalMs: 2000, largeResourcePollIntervalMs: 1 })), /must be ordered/)
})

test('theme validation precedes native form persistence and snapshot reads the same live reference', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-viewer-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const documentPath = join(directory, 'cordis.patch.yml')
  await writeFile(join(directory, 'theme.json'), JSON.stringify({ name: 'Private theme', colors: { 'editor.foreground': '#123456' } }))
  const config = Config({ resourcePollIntervalMs: 2000 })
  const settings = new FileViewerEditorSettings({ settings: { documentPath, prepareDocument: async () => documentPath } }, config.editorPreferences)
  assert.equal((await settings.snapshot()).preferences.fontSize, 13)
  assert.deepEqual(await settings.validate({ theme: 'theme.json', fontSize: 15 }), { theme: 'theme.json', fontSize: 15 })
  assert.equal(config.editorPreferences.get().theme, 'auto')
  await assert.rejects(settings.validate({ theme: 'missing-theme.json' }), /ENOENT/)
  await assert.rejects(settings.validate({ unknown: true }))
  assert.equal(config.editorPreferences.get().theme, 'auto')
  const accepted = Config({ resourcePollIntervalMs: 2000, editorPreferences: { fontSize: 15, theme: 'theme.json' } })
  updateVolatile(config.editorPreferences, accepted.editorPreferences)
  const snapshot = await settings.snapshot()
  assert.equal(snapshot.preferences.fontSize, 15)
  assert.equal(snapshot.themeData.name, 'Private theme')
  assert.equal(await settings.document(), documentPath)
})
