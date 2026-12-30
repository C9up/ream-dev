/** docsPlan() on a real repository made for the test: no registry, no remote. */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { docsPlan, docsReport } from './lib/docs-plan.mjs'

let repo
const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null']
const sh = (...args) => execFileSync('git', [...identity, ...args], { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
const git = async (args) => {
  try {
    return sh(...args)
  } catch {
    return undefined
  }
}

const versions = { '@c9up/out': '1.2.0', '@c9up/late': '1.0.0' }
const npm = async (name) => {
  if (name === '@c9up/down') return { error: 'ETIMEDOUT' }
  return versions[name] === undefined ? { absent: true } : { version: versions[name] }
}

function commit(file, ...message) {
  writeFileSync(join(repo, file), message.join('\n'))
  sh('add', file)
  sh('commit', '-q', ...message.flatMap((part) => ['-m', part]))
}

function branch(name, ...message) {
  sh('checkout', '-q', '-b', name, 'base')
  commit(`${name.replace('/', '-')}.md`, ...message)
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'docs-plan-'))
  sh('init', '-q', '-b', 'main')
  commit('index.md', 'First')
  sh('tag', 'base')
  branch('out-next-docs', 'Out', 'Needs: @c9up/out@1.2.0')
  branch('docs/late', 'Late', 'Needs: @c9up/out@1.1.0\nNeeds: @c9up/late@1.0.1')
  branch('new-next-docs', 'New', 'Needs: @c9up/new@0.1.0')
  branch('down-next-docs', 'Down', 'Needs: @c9up/down@1.0.0')
  branch('silent-next-docs', 'Silent')
  branch('typo-next-docs', 'Typo', 'Needs: aurora 1.0.0')
  branch('old-draft', 'Nobody waits for it')
  branch('merged-next-docs', 'Merged', 'Needs: @c9up/out@1.0.0')
  sh('checkout', '-q', 'main')
  sh('update-ref', 'refs/remotes/origin/main', 'main')
  commit('other.md', 'Something else')
  sh('cherry-pick', 'merged-next-docs')
}, 30_000)

afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('docsPlan', () => {
  it('sorts the branches by what npm serves', async () => {
    const plan = await docsPlan(git, npm)
    expect(plan.unpushed).toBe(2)
    expect(Object.fromEntries(plan.branches.map((b) => [b.branch, b.state]))).toEqual({
      'out-next-docs': 'ready',
      'docs/late': 'waiting',
      'new-next-docs': 'waiting',
      'down-next-docs': 'unverified',
      'silent-next-docs': 'unsaid',
      'typo-next-docs': 'unsaid',
    })
    expect(plan.branches.find((b) => b.branch === 'docs/late').waits).toEqual([{ need: '@c9up/late@1.0.1', npm: '1.0.0' }])
  })

  it('says it in the report', async () => {
    const lines = docsReport(await docsPlan(git, npm))
    expect(lines).toContain('  out-next-docs — @c9up/out@1.2.0 on npm: merge it into main')
    expect(lines).toContain('  main — 2 commit(s) not pushed')
    expect(lines).toContain('  new-next-docs — @c9up/new@0.1.0 (npm none)')
    expect(lines).toContain('  typo-next-docs — cannot read "aurora 1.0.0"')
  })

  it('has nothing to say without a documentation repository', async () => {
    const plan = await docsPlan(async () => undefined, npm)
    expect(plan).toBeUndefined()
    expect(docsReport(plan)).toEqual([])
  })
})
