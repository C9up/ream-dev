/**
 * release-plan.mjs run the way the npm-versions dashboard runs it: as a child
 * process whose stdout is a pipe. A fake `npm` and `git` come first in PATH, so
 * no registry or remote is touched. The workspace is a temporary copy holding
 * enough packages for each report to outgrow 8 KiB: a process.exit() right
 * after the single JSON write cut that report there.
 *
 * Node's own child stdio is a socket pair, which takes the whole report at once
 * and hides the cut, so bash puts a real pipe (`| cat`) between the script and
 * the capture, as Python's subprocess does.
 */

import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const scriptsDir = dirname(fileURLToPath(import.meta.url))
const count = 150
const names = Array.from({ length: count }, (_, i) => `@c9up/release-plan-fixture-with-a-long-name-${String(i).padStart(3, '0')}`)
const base = names[0]

// FAKE_NPM picks the answer: ENOTFOUND or E404 for every call, or
// TIMEOUT_BASE (the base package times out; every other one has 1.0.0 on
// npm and not the 1.1.0 of its manifest).
const fakeNpm = `#!/bin/sh
case "$FAKE_NPM" in
  ENOTFOUND) echo "npm error code ENOTFOUND" >&2; exit 1 ;;
  E404) echo "npm error code E404" >&2; exit 1 ;;
esac
case "$2" in
  ${base}*) echo "npm error code ETIMEDOUT" >&2; exit 1 ;;
  *@*@*) echo "npm error code E404" >&2; exit 1 ;;
  *) echo "1.0.0" ;;
esac
`

let workspace
let binDir

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), 'release-plan-'))
  mkdirSync(join(workspace, 'scripts', 'lib'), { recursive: true })
  copyFileSync(join(scriptsDir, 'release-plan.mjs'), join(workspace, 'scripts', 'release-plan.mjs'))
  for (const lib of ['docs-plan.mjs', 'semver.mjs']) {
    copyFileSync(join(scriptsDir, 'lib', lib), join(workspace, 'scripts', 'lib', lib))
  }
  for (const name of names) {
    const dir = join(workspace, 'packages', name.replace('@c9up/', ''))
    mkdirSync(dir, { recursive: true })
    const dependencies = name === base ? {} : { [base]: '^1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.1.0', dependencies }))
  }
  binDir = join(workspace, 'bin')
  mkdirSync(binDir)
  writeFileSync(join(binDir, 'npm'), fakeNpm)
  writeFileSync(join(binDir, 'git'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(binDir, 'npm'), 0o755)
  chmodSync(join(binDir, 'git'), 0o755)
})

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true })
})

/** Runs the copied script with its stdout on a pipe; answers its exit code and stdout. */
function releasePlan(fakeNpmMode, args) {
  const script = join(workspace, 'scripts', 'release-plan.mjs')
  const piped = '"$@" | cat; exit "${PIPESTATUS[0]}"'
  const result = spawnSync('bash', ['-c', piped, 'bash', process.execPath, script, '--no-ci', ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH}`, FAKE_NPM: fakeNpmMode },
  })
  return { status: result.status, stdout: result.stdout }
}

describe('release-plan --json through a pipe', { timeout: 30_000 }, () => {
  it('prints the whole report and exits 1 when the registry cannot be reached', () => {
    const { status, stdout } = releasePlan('ENOTFOUND', ['--json'])
    expect(stdout.length).toBeGreaterThan(8192)
    const report = JSON.parse(stdout)
    expect(report.packages).toHaveLength(count)
    expect(report.packages.every((pkg) => pkg.state === 'unverified' && pkg.npmError === 'ENOTFOUND')).toBe(true)
    expect(status).toBe(1)
  })

  it('prints the whole report and exits 0 when no version is on npm', () => {
    const { status, stdout } = releasePlan('E404', ['--json'])
    expect(stdout.length).toBeGreaterThan(8192)
    const report = JSON.parse(stdout)
    expect(report.packages).toHaveLength(count)
    expect(report.packages.every((pkg) => pkg.state === 'never-published' && pkg.npmError === null)).toBe(true)
    expect(status).toBe(0)
  })

  it('holds the dependents of a package npm timed out on, and exits 1', () => {
    const { status, stdout } = releasePlan('TIMEOUT_BASE', ['--json'])
    expect(stdout.length).toBeGreaterThan(8192)
    const report = JSON.parse(stdout)
    expect(report.packages).toHaveLength(count)
    const [first, ...dependents] = report.packages
    expect(first).toMatchObject({ name: base, state: 'unverified', npmError: 'ETIMEDOUT' })
    for (const pkg of dependents) {
      expect(pkg.state).toBe('held')
      expect(pkg.blockers).toContain(`dependencies.${base.replace('@c9up/', '')}: npm could not be asked (ETIMEDOUT)`)
    }
    expect(status).toBe(1)
  })
})

describe('release-plan text report through a pipe', { timeout: 30_000 }, () => {
  it('prints every package npm could not be asked about and exits 1', () => {
    const { status, stdout } = releasePlan('ENOTFOUND', [])
    expect(stdout.length).toBeGreaterThan(8192)
    const lines = stdout.trimEnd().split('\n')
    expect(lines.filter((line) => line.endsWith(' 1.1.0 — ENOTFOUND'))).toHaveLength(count)
    expect(lines.at(-1)).toBe(`  ${names.at(-1).replace('@c9up/', '')} 1.1.0 — ENOTFOUND`)
    expect(status).toBe(1)
  })
})
