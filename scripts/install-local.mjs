import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

// Explicit development inputs override package resolution without changing distributed manifests.
const overrides = Object.fromEntries([
  ['DSH_USER_FILES', '@dsh-external/dsh-user-files'],
  ['DSH_SIDEBAR', '@dsh-external/dsh-right-sidebar'],
].map(([key, name]) => {
  const value = process.env[key]
  if (!value) throw new Error(`install-local: set ${key} to a package directory or tarball`)
  return [name, `${value.endsWith('.tgz') ? 'file' : 'link'}:${resolve(value)}`]
}))
// Bind optional Host development inputs by their declared npm names; distributed peers stay unchanged.
const checkout = process.env.DSH_CHECKOUT
if (checkout) {
  const selected = resolve(checkout)
  const register = directory => {
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    overrides[manifest.name] = `link:${directory}`
  }
  for (const entry of readdirSync(join(selected, 'vendor'), { withFileTypes: true })) {
    if (entry.isDirectory()) register(join(selected, 'vendor', entry.name))
  }
  for (const group of readdirSync(join(selected, 'packages'), { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    for (const entry of readdirSync(join(selected, 'packages', group.name), { withFileTypes: true })) {
      if (entry.isDirectory()) register(join(selected, 'packages', group.name, entry.name))
    }
  }
}
const temporary = mkdtempSync(join(tmpdir(), 'dsh-viewer-install-'))
try {
  const hook = join(temporary, 'pnpmfile.cjs')
  writeFileSync(hook, `module.exports = { hooks: { readPackage(pkg) {
    const overrides = ${JSON.stringify(overrides)};
    for (const field of ['dependencies', 'devDependencies']) {
      for (const [name, spec] of Object.entries(overrides)) {
        if (pkg[field]?.[name]) pkg[field][name] = spec;
      }
    }
    return pkg;
  } } };\n`)
  const result = spawnSync('pnpm', ['install', '--link-workspace-packages', '--no-frozen-lockfile', '--lockfile=false', '--pnpmfile', hook], {
    cwd: resolve(import.meta.dirname, '..'), stdio: 'inherit',
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
