/** Inspect feature ownership across native profile transaction planes. */
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const { DSH_CHECKOUT: checkout, DSH_HOME: home, DSH_PROFILE: profile } = process.env
if (!checkout || !home || !profile || !isAbsolute(checkout) || !isAbsolute(home)
  || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(profile)) throw new Error('file-viewer: use explicit absolute checkout/home and a profile name')
const mode = process.argv[2] ?? '--check'
if (!['--check', '--installed', '--removed'].includes(mode)) throw new Error('file-viewer: unknown inspection mode')
const root = resolve(import.meta.dirname, '..')
const owned = [['@dsh-external/dsh-file-viewer', true, true], ['@dsh-external/dsh-file-viewer-editor', false, true], ['@dsh-external/dsh-file-viewer-languages', true, false], ['@dsh-external/dsh-markdown-preview', true, false], ['@dsh-external/dsh-html-preview', true, false]]
const directory = join(home, 'profiles', profile)
const path = join(directory, 'package.json')
const require = createRequire(join(checkout, 'apps/cli/package.json'))
const { load, DEFAULT_SCHEMA, Type } = require('js-yaml')
const schema = DEFAULT_SCHEMA.extend([new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: value => value })])
const manifest = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
const lockPath = join(directory, 'pnpm-lock.yaml')
const locked = existsSync(lockPath) ? load(readFileSync(lockPath, 'utf8'))?.importers?.['.']?.dependencies ?? {} : {}
const cli = (...args) => execFileSync(process.execPath, ['apps/cli/lib/bin.js', ...args], {
  cwd: checkout, env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024,
})
const tree = existsSync(path) ? load(cli('--profile', profile, '--dump-config'), { schema }) : []
const rows = entries => entries.flatMap(entry => [entry, ...(entry.group && Array.isArray(entry.config) ? rows(entry.config) : [])])
for (const [name, bundle, required] of owned) {
  const dependency = manifest.dependencies?.[name]
  const installed = join(directory, 'node_modules', name)
  const link = lstatSync(installed, { throwIfNoEntry: false })
  const bundles = (manifest.dsh?.profile?.bundles ?? []).filter(value => value === name).length
  const present = dependency !== undefined
  if (!present) {
    if (locked[name] !== undefined || link !== undefined || bundles !== 0 || rows(tree).some(entry => entry.name === name)) throw new Error(`file-viewer: residual transaction plane for ${name}`)
  } else {
    const target = realpathSync(join(root, 'packages', name.split('/')[1]))
    if (locked[name]?.specifier !== dependency || link === undefined || realpathSync(installed) !== target
      || bundles !== Number(bundle) || rows(tree).filter(entry => entry.name === name).length !== 1) throw new Error(`file-viewer: dependency, lock, target, Bundle or composition disagree for ${name}`)
    if (locked[name].version.startsWith('link:') && realpathSync(resolve(directory, locked[name].version.slice(5))) !== target) throw new Error(`file-viewer: lock points to another checkout for ${name}`)
    cli('plugin', '--profile', profile, 'why', name)
  }
  if (mode === '--installed' && required && !present || mode === '--removed' && present) throw new Error(`file-viewer: unexpected installation state for ${name}`)
  console.log(`file-viewer: ${name} ${present ? 'matches all transaction planes' : 'absent from all transaction planes'}`)
}
