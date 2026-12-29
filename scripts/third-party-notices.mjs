#!/usr/bin/env node
/**
 * Runs every package's own `scripts/third-party-notices.mjs`, one after the
 * other: after a dependency update across the cohort, one command rewrites (or,
 * with --check, verifies) every THIRD-PARTY-NOTICES.md. Each package keeps its
 * own script, since each is published from its own repository and its CI runs
 * it there.
 *
 *   node scripts/third-party-notices.mjs          rewrite every file
 *   node scripts/third-party-notices.mjs --check  fail if any is stale
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const PACKAGES = 'packages'
const args = process.argv.includes('--check') ? ['--check'] : []

const failed = []
let ran = 0
for (const pkg of readdirSync(PACKAGES).sort()) {
  const script = join(PACKAGES, pkg, 'scripts', 'third-party-notices.mjs')
  if (!existsSync(script)) continue
  ran += 1
  process.stdout.write(`${pkg}: `)
  const result = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' })
  if (result.status !== 0) failed.push(pkg)
}

if (failed.length > 0) {
  process.stderr.write(`\nthird-party notices failed in: ${failed.join(', ')}\n`)
  process.exit(1)
}
process.stdout.write(`\nthird-party notices: ${ran} packages\n`)
