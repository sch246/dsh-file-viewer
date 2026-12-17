/** Built handler-selection and bounded-prefix checks; no sidebar or browser workflow replica. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FileViewerService } from '../packages/dsh-file-viewer/lib/types/client/service.js'
import { ResourceWorkbenchRuntime } from '../packages/dsh-file-viewer/lib/types/client/workbench.js'
import { FilesystemResourceSource } from '../packages/dsh-file-viewer/lib/types/client/filesystem-source.js'
import { registerStreamHandlers } from '../packages/dsh-file-viewer/lib/types/client/stream-handlers.js'

const descriptor = { ref: { sessionId: 'private-source', sourceId: 'probe', resourceId: '/private/movie.ts' }, name: 'movie.ts', mediaType: 'video/mp2t' }
function harness(t) {
  const values = new Map()
  const opened = []
  const host = {
    beginNavigation: async (sessionId, options) => {
      const controller = new AbortController()
      const signal = options?.signal === undefined ? controller.signal : AbortSignal.any([options.signal, controller.signal])
      return { groupId: 'group', sourceSessionId: sessionId, signal, current: () => !signal.aborted,
        cancel: reason => controller.abort(reason), claim: () => !signal.aborted }
    },
    claim: (_id, navigation) => navigation.current(),
    commit: async (_id, _destination, publication, navigation) => {
      if (!navigation.current()) return { status: 'stale' }
      publication?.apply({ groupId: 'group' })
      return { status: 'opened', groupId: 'group' }
    },
    open: async (_session, input, options) => {
      if (!options.navigation.current()) throw new Error('cancelled')
      options.publication.apply({ groupId: 'group' })
      opened.push(input)
      return { status: 'opened', groupId: 'group' }
    },
    resolveDestination: navigation => ({ groupId: navigation.groupId }),
    target: (_viewId, navigation) => ({ groupId: navigation.groupId, paneId: 'pane' }),
    update: () => {}, pin: () => {}, close: async () => {},
  }
  const runtime = new ResourceWorkbenchRuntime({ host, storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } })
  t.after(() => runtime.dispose())
  return { runtime, opened, values, host }
}
function handler(id, overrides = {}) {
  return { id, label: id, supports: capabilities => capabilities.stream, match: () => false, load: async () => ({ View: () => null }), ...overrides }
}

test('all capability-eligible choices remain available; resource and type associations are independent', async t => {
  const { runtime, values } = harness(t)
  runtime.registerSource({ id: 'probe', getStream: async () => ({ url: '/private', mediaType: 'video/mp2t', inline: true }) })
  let detections = 0
  runtime.registerHandler(handler('recommended', { match: () => ({ role: 'default' }), detect: () => { detections++; return true } }))
  runtime.registerHandler(handler('other'))
  runtime.registerHandler(handler('ineligible', { supports: () => false, match: () => ({ role: 'default' }) }))
  assert.deepEqual(runtime.listOpenWith(descriptor).map(choice => [choice.id, choice.recommended]), [['other', false], ['recommended', true]])
  await assert.rejects(runtime.open(descriptor, { handlerId: 'ineligible' }), /does not support/)
  runtime.setAssociation(descriptor, 'recommended', 'type')
  runtime.setAssociation(descriptor, 'other', 'resource')
  const id = await runtime.open(descriptor)
  assert.equal(runtime.snapshot(id).handlerId, 'other')
  assert.equal(detections, 0)
  assert.equal(runtime.listOpenWith(descriptor).find(choice => choice.id === 'recommended').associated, true)
  assert.equal(runtime.listOpenWith(descriptor).find(choice => choice.id === 'other').resourceAssociated, true)
  const persisted = JSON.parse(values.get('dsh-resource-workbench:associations:1'))
  assert.equal(persisted['media:video/mp2t'], 'recommended')
  assert.equal(persisted['resource:["private-source","probe","/private/movie.ts"]'], 'other')
  runtime.setAssociation(descriptor, undefined, 'resource')
  assert.equal(runtime.snapshot(await runtime.open(descriptor)).handlerId, 'recommended')
  assert.equal(detections, 0)
  runtime.setAssociation(descriptor, undefined, 'type')
  await runtime.open(descriptor, { handlerId: 'recommended' })
  assert.equal(detections, 0)
  await runtime.open(descriptor)
  assert.equal(detections, 1)
})

test('equal automatic defaults request a choice and failed MPEG detection permits the text fallback', async t => {
  const { runtime } = harness(t)
  runtime.registerSource({ id: 'probe', getStream: async () => ({}), readText: async () => ({ text: 'export const value = 1' }) })
  runtime.registerHandler(handler('text', { supports: capabilities => capabilities.text, match: () => ({ role: 'available' }) }))
  const first = runtime.registerHandler(handler('a', { match: () => ({ role: 'default' }), detect: () => true }))
  const second = runtime.registerHandler(handler('b', { match: () => ({ role: 'default' }), detect: () => true }))
  assert.equal(runtime.snapshot(await runtime.open(descriptor)).handlerId, undefined)
  first()
  second()
  runtime.registerHandler(handler('video', { match: () => ({ role: 'default' }), detect: () => false }))
  assert.equal(runtime.snapshot(await runtime.open(descriptor)).handlerId, 'text')
})

test('automatic detection errors, cancellation and registration unload never open a stale view', async t => {
  for (const cause of ['source', 'handler', 'caller']) {
    await t.test(cause, async t => {
      const { runtime, opened } = harness(t)
      const sourceOff = runtime.registerSource({ id: 'probe', getStream: async () => ({}) })
      let inspectSignal
      let entered
      const started = new Promise(resolve => { entered = resolve })
      let complete
      const pending = new Promise(resolve => { complete = resolve })
      const handlerOff = runtime.registerHandler(handler('video', { match: () => ({ role: 'default' }), detect: async (_descriptor, inspection) => { inspectSignal = inspection.signal; entered(); return pending } }))
      const controller = new AbortController()
      const navigation = { groupId: 'group', sourceSessionId: descriptor.ref.sessionId, signal: controller.signal, current: () => !controller.signal.aborted, cancel: reason => controller.abort(reason), claim: () => true }
      const opening = runtime.open(descriptor, { navigation })
      await started
      if (cause === 'source') sourceOff()
      else if (cause === 'handler') handlerOff()
      else controller.abort(new Error('caller cancelled'))
      assert.equal(inspectSignal.aborted, true)
      complete(true)
      await assert.rejects(opening)
      assert.equal(opened.length, 0)
    })
  }
  const { runtime, opened } = harness(t)
  runtime.registerSource({ id: 'probe', getStream: async () => ({}) })
  runtime.registerHandler(handler('video', { match: () => ({ role: 'default' }), detect: () => { throw new Error('prefix transport failed') } }))
  await assert.rejects(runtime.open(descriptor), /prefix transport failed/)
  assert.equal(opened.length, 0)
})

test('registration unload during the Host close decision cannot commit the prepared view', async t => {
  const { runtime, opened, host } = harness(t)
  const sourceOff = runtime.registerSource({ id: 'probe', getStream: async () => ({}) })
  runtime.registerHandler(handler('video', { match: () => ({ role: 'default' }) }))
  let entered
  const started = new Promise(resolve => { entered = resolve })
  let complete
  const decision = new Promise(resolve => { complete = resolve })
  host.open = async (_session, input, options) => {
    entered()
    await decision
    if (!options.navigation.current()) throw new Error('cancelled before commit')
    options.publication.apply({ groupId: 'group' })
    opened.push(input)
    return { status: 'opened', groupId: 'group' }
  }
  const opening = runtime.open(descriptor)
  await started
  sourceOff()
  complete()
  await assert.rejects(opening, /cancelled before commit/)
  assert.equal(opened.length, 0)
})

test('native video detection distinguishes MPEG-TS, BDAV, source text and empty files with a bounded prefix', async t => {
  const previousDocument = globalThis.document
  t.after(() => { globalThis.document = previousDocument })
  globalThis.document = { createElement: () => ({ remove() {} }), head: { appendChild() {} } }
  const handlers = []
  const dispose = registerStreamHandlers({ effect: install => install(), locale: { register: () => () => {}, bind: () => key => key } }, { registerHandler: value => { handlers.push(value); return () => {} } })
  t.after(dispose)
  const video = handlers.find(value => value.id === 'video')
  const audio = handlers.find(value => value.id === 'audio')
  const pdf = handlers.find(value => value.id === 'pdf')
  assert.equal(video.supports({ stream: false }), false)
  assert.equal(video.match(descriptor).role, 'default')
  assert.equal(audio.match({ ...descriptor, name: 'clip.mp3', mediaType: 'audio/mpeg' }).role, 'default')
  // PDF remains available in Open With so default clicks defer to native 0.2.2 PDF.js preview.
  assert.equal(pdf.match({ ...descriptor, name: 'manual.pdf', mediaType: 'application/pdf' }).role, 'available')
  assert.equal(pdf.match({ ...descriptor, name: 'manual.pdf', mediaType: undefined }).role, 'available')
  for (const [offset, stride] of [[0, 188], [4, 192]]) {
    const bytes = new Uint8Array(389)
    for (let packet = 0; packet < 3; packet++) bytes[offset + stride * packet] = 0x47
    assert.equal(await video.detect(descriptor, { signal: new AbortController().signal, readPrefix: async limit => { assert.equal(limit, 389); return bytes } }), true)
  }
  assert.equal(await video.detect(descriptor, { signal: new AbortController().signal, readPrefix: async () => new TextEncoder().encode('export const value = 1') }), false)
  assert.equal(await video.detect(descriptor, { signal: new AbortController().signal }), false)
  assert.equal(await video.detect({ ...descriptor, size: 0 }, { signal: new AbortController().signal, readPrefix: async () => { throw new Error('empty files must not read') } }), false)
  assert.equal(await video.detect({ ...descriptor, mediaType: 'video/mp4' }, { signal: new AbortController().signal }), true)
})

test('filesystem prefix reads authenticate and validate bounded HTTP Range responses including empty 416', async t => {
  const previousFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = previousFetch })
  const source = new FilesystemResourceSource({}, {})
  const signal = new AbortController().signal
  let calls = 0
  const respond = (status, contentRange, bytes = []) => {
    globalThis.fetch = async (url, options) => {
      calls++
      assert.equal(new URL(url, 'http://private').searchParams.get('sessionId'), 'private-source')
      assert.equal(options.credentials, 'same-origin')
      assert.equal(options.headers.Range, 'bytes=0-3')
      assert.equal(options.signal, signal)
      return new Response(new Uint8Array(bytes), { status, headers: { 'content-range': contentRange } })
    }
  }
  respond(206, 'bytes 0-3/20', [1, 2, 3, 4])
  assert.deepEqual(await source.readPrefix(descriptor.ref, 4, signal), new Uint8Array([1, 2, 3, 4]))
  respond(206, 'bytes 0-1/2', [1, 2])
  assert.equal((await source.readPrefix(descriptor.ref, 4, signal)).length, 2)
  respond(416, 'bytes */0')
  assert.equal((await source.readPrefix(descriptor.ref, 4, signal)).length, 0)
  for (const [status, range, bytes] of [[200, '', [1]], [416, 'bytes */20', []], [206, 'bytes 1-3/20', [1, 2, 3]], [206, 'bytes 0-4/20', [1, 2, 3, 4, 5]], [206, 'bytes 0-3/20', [1]]]) {
    respond(status, range, bytes)
    await assert.rejects(source.readPrefix(descriptor.ref, 4, signal), /invalid byte range|incomplete byte range/)
  }
  respond(404, '')
  await assert.rejects(source.readPrefix(descriptor.ref, 4, signal), error => error.name === 'FileViewerMissingResourceError')
  const before = calls
  for (const limit of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(source.readPrefix(descriptor.ref, limit, signal), /invalid byte limit/)
  const cancelled = new AbortController()
  cancelled.abort(new Error('prefix cancelled'))
  await assert.rejects(source.readPrefix(descriptor.ref, 4, cancelled.signal), /prefix cancelled/)
  assert.equal(calls, before)
})


test('releasing an unpresented text document retains its recoverable draft and stops its runtime lifetime', async t => {
  const values = new Map()
  const documents = new FileViewerService({ storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } })
  t.after(() => documents.dispose())
  documents.registerSource({ id: 'probe', load: async () => ({ text: 'base' }) })
  const ref = descriptor.ref
  const id = await documents.open(ref)
  documents.edit(id, 'recoverable local')
  documents.release(id)
  assert.equal(documents.find(ref), undefined)
  assert.throws(() => documents.snapshot(id), /unknown instance/)
  const draft = JSON.parse(values.get('dsh-file-viewer:draft:["private-source","probe","/private/movie.ts"]'))
  assert.equal(draft.baseText, 'base')
  assert.equal(draft.localText, 'recoverable local')
  const reopened = await documents.open(ref)
  assert.equal(documents.snapshot(reopened).text, 'recoverable local')
  documents.discard(reopened)
  assert.equal(values.has('dsh-file-viewer:draft:["private-source","probe","/private/movie.ts"]'), false)
})


test('vetoed native preview preparation retains original Base and Local without publishing a business view', async t => {
  const { runtime, host, opened, values } = harness(t)
  const key = 'dsh-file-viewer:draft:["private-source","probe","/private/movie.ts"]'
  const original = JSON.stringify({ format: 1, baseText: 'base', localText: 'draft' })
  values.set(key, original)
  runtime.registerSource({ id: 'probe', readText: async () => ({ text: 'base' }) })
  runtime.registerHandler(handler('text', { document: 'text', supports: capability => capability.text }))
  host.open = async () => ({ status: 'vetoed' })
  await assert.rejects(runtime.open(descriptor, { handlerId: 'text' }), /native open vetoed/)
  assert.equal(opened.length, 0)
  assert.equal(runtime.documents.find(descriptor.ref), undefined)
  const retained = JSON.parse(values.get(key))
  assert.equal(retained.baseText, 'base')
  assert.equal(retained.localText, 'draft')
})

test('existing resource reuse requests native reveal and permanent pin without unpinning previews', async t => {
  const { runtime, host, opened } = harness(t)
  runtime.registerSource({ id: 'probe', getStream: async () => ({}) })
  runtime.registerHandler(handler('video', { match: () => ({ role: 'default' }) }))
  const commits = [], originalCommit = host.commit
  host.commit = async (id, destination, publication, navigation) => {
    commits.push({ id, destination })
    return originalCommit(id, destination, publication, navigation)
  }
  const id = await runtime.open(descriptor, { preview: true })
  assert.equal(await runtime.open(descriptor, { preview: false }), id)
  assert.equal(commits[0].id, id)
  assert.equal(commits[0].destination.reveal, true)
  assert.equal(commits[0].destination.pin, true)
  assert.equal(await runtime.open(descriptor, { preview: true }), id)
  assert.equal(commits[1].destination.reveal, true)
  assert.equal(Object.hasOwn(commits[1].destination, 'pin'), false)
  assert.equal(opened.length, 1)
  await runtime.navigateTo(id, { descriptor })
  assert.equal(Object.hasOwn(commits[2].destination, 'reveal'), false)
})

test('failed text decoding retains the committed file identity through open, navigation, switching and restore', async t => {
  const { runtime, host, opened } = harness(t)
  runtime.registerSource({ id: 'probe', readText: async () => { throw new Error('malformed UTF-8') }, getStream: async () => ({}) })
  runtime.registerHandler(handler('text', { document: 'text', supports: capabilities => capabilities.text }))
  runtime.registerHandler(handler('bytes'))
  const id = await runtime.open(descriptor, { handlerId: 'text' })
  assert.equal(opened.length, 1)
  assert.equal(runtime.snapshot(id).handlerStatus, 'failed')
  assert.match(runtime.snapshot(id).failure, /malformed UTF-8/)
  const target = { ...descriptor, ref: { ...descriptor.ref, resourceId: '/private/other.bin' }, name: 'other.bin' }
  assert.equal(await runtime.navigateTo(id, { descriptor: target }), 'committed')
  assert.equal(runtime.snapshot(id).descriptor, target)
  assert.equal(runtime.snapshot(id).handlerStatus, 'failed')
  await runtime.switchHandler(id, 'bytes')
  await runtime.switchHandler(id, 'text')
  assert.equal(runtime.snapshot(id).handlerId, 'text')
  let restore
  host.registerRestorer = (_kind, callback) => { restore = callback; return () => {} }
  runtime.registerRestorer()
  const restored = await restore({ sessionId: descriptor.ref.sessionId, instanceId: 'restored',
    descriptor: { format: 1, ...descriptor, handlerId: 'text' }, signal: new AbortController().signal })
  restored.publication.apply()
  restored.callbacks.onRestored()
  await runtime.loadHandler('restored')
  assert.equal(runtime.snapshot('restored').descriptor.ref.resourceId, descriptor.ref.resourceId)
  assert.equal(runtime.textSnapshot('restored').status, 'failed')
})

test('a published file can close while text decoding is pending without retaining its document', async t => {
  const { runtime, opened } = harness(t)
  let started
  const reading = new Promise(resolve => { started = resolve })
  runtime.registerSource({ id: 'probe', readText: async (_ref, signal) => {
    started()
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
    })
  } })
  runtime.registerHandler(handler('text', { document: 'text', supports: capabilities => capabilities.text }))
  const opening = runtime.open(descriptor, { handlerId: 'text' })
  await reading
  assert.equal(opened.length, 1)
  const view = opened[0]
  assert.notEqual(runtime.textDocumentId(view.id), undefined)
  assert.equal(await view.onClose('close', new AbortController().signal), true)
  view.onClosed()
  await opening
  assert.equal(runtime.documents.find(descriptor.ref), undefined)
  assert.throws(() => runtime.snapshot(view.id), /unknown view/)
})
