#!/usr/bin/env node
/**
 * One authored cargo-deny policy, one generated copy per Rust package.
 *
 * `deny.toml` at the root of this repository is the policy: advisories,
 * licences, bans, sources. Each package is tested and published from its OWN
 * repository, whose CI checks out that repository alone, so `../../deny.toml`
 * does not exist there. The package's CI and its weekly cargo-refresh workflow
 * run `cargo deny check` against a copy at the package root instead.
 *
 * Nobody writes the copies: this script does, with a header saying so, and
 * `scripts/check-publish-gates.mjs` fails when one differs from what it would
 * write (the same render, imported from here). Every package with a Cargo.lock
 * carries one.
 *
 *   node scripts/deny-sync.mjs            rewrite every copy
 *   node scripts/deny-sync.mjs --check    fail if any copy is stale
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The copy, byte for byte: the header plus the authored policy. */
export function renderDenyCopy() {
  const authored = readFileSync(join(root, 'deny.toml'), 'utf8')
  return (
    '# Generated from deny.toml in the ream-dev repository - do not edit.\n' +
    '#\n' +
    "# This package's CI checks out this repository alone, so the shared cargo-deny\n" +
    '# policy has to exist here. Edit the original and run `pnpm deny:sync` in\n' +
    "# ream-dev; ream-dev's publish gate fails when this copy has drifted.\n" +
    '\n' +
    authored
  )
}

/** Every package directory holding a Cargo workspace lock. */
export function denyPackages() {
  return readdirSync(join(root, 'packages'))
    .filter((pkg) => existsSync(join(root, 'packages', pkg, 'Cargo.lock')))
    .sort()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check')
  const expected = renderDenyCopy()
  const stale = []
  let written = 0
  const packages = denyPackages()
  for (const pkg of packages) {
    const file = join(root, 'packages', pkg, 'deny.toml')
    const current = existsSync(file) ? readFileSync(file, 'utf8') : undefined
    if (current === expected) continue
    if (check) {
      stale.push(`${pkg}/deny.toml ${current === undefined ? 'is missing' : 'has drifted'}`)
      continue
    }
    writeFileSync(file, expected)
    written += 1
  }
  if (check) {
    if (stale.length > 0) {
      console.error(`[deny] ${stale.length} copy(ies) no longer match deny.toml:\n`)
      for (const entry of stale) console.error(`  ${entry}`)
      console.error('\nEdit deny.toml and run `pnpm deny:sync`.')
      process.exit(1)
    }
    console.log(`[deny] ok - ${packages.length} copy(ies) match deny.toml`)
  } else {
    console.log(`[deny] ${written} of ${packages.length} copy(ies) rewritten`)
  }
}
