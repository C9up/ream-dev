/**
 * Which documentation can go online.
 *
 * The site describes what npm serves, so a page about something not published
 * yet waits on a branch of `docs`, whose commit names the version it needs:
 *
 *     Needs: @c9up/aurora@0.1.59
 *
 * Publishing happens by hand, later, and nothing recalled that branch then.
 */

import { compareVersions } from './semver.mjs'

const NEEDS = '%(trailers:key=Needs,valueonly,separator=%x2C)'

/** `@c9up/aurora@0.1.59` in two, or undefined. */
function parseNeed(written) {
  const at = written.lastIndexOf('@')
  const version = written.slice(at + 1)
  if (at < 1 || !/^\d+\.\d+\.\d+/.test(version)) return undefined
  return { name: written.slice(0, at), version }
}

/**
 * The branches with work `main` does not have, and how many commits of `main`
 * were not pushed. A branch counts when one of its commits says what it needs,
 * or when it is named `*-next-docs`.
 *
 * @param git runs git in `docs`: its trimmed stdout, or undefined when it fails
 * @param npm answers `{ version }`, `{ absent: true }` or `{ error }` for a name
 * @returns undefined when `docs` is not a repository with a `main`
 */
export async function docsPlan(git, npm) {
  const names = (await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads']))?.split('\n')
  if (!names?.includes('main')) return undefined
  const unpushed = await git(['rev-list', '--count', 'origin/main..main'])
  const branches = []
  for (const branch of names) {
    if (branch === 'main') continue
    // By content, not by hash: a branch taken by a rebase has nothing left.
    const log = await git(['log', '--cherry-pick', '--right-only', '--no-merges', `--format=%h ${NEEDS}`, `main...${branch}`])
    if (!log) continue
    const commits = log.split('\n')
    const needs = new Set(
      commits
        .flatMap((line) => line.replace(/^\S+/, '').split(','))
        .map((need) => need.trim())
        .filter(Boolean),
    )
    if (needs.size === 0 && !branch.endsWith('-next-docs')) continue
    const waits = []
    const unverified = []
    const unread = []
    for (const need of needs) {
      const parsed = parseNeed(need)
      if (parsed === undefined) {
        unread.push(need)
        continue
      }
      const latest = await npm(parsed.name)
      if (latest.error !== undefined) unverified.push({ need, error: latest.error })
      else if (latest.version === undefined || compareVersions(latest.version, parsed.version) < 0) {
        waits.push({ need, npm: latest.version ?? 'none' })
      }
    }
    let state = 'ready'
    if (needs.size === 0 || unread.length > 0) state = 'unsaid'
    else if (unverified.length > 0) state = 'unverified'
    else if (waits.length > 0) state = 'waiting'
    branches.push({ branch, commits: commits.length, state, needs: [...needs], waits, unverified, unread })
  }
  return { unpushed: unpushed === undefined ? null : Number(unpushed), branches }
}

/** What `plan` says, as lines of the text report. */
export function docsReport(plan) {
  if (plan === undefined) return []
  const { unpushed, branches } = plan
  const of = (state) => branches.filter((branch) => branch.state === state)
  const lines = []
  const section = (title, items) => {
    if (items.length > 0) lines.push('', title, ...items.map((item) => `  ${item}`))
  }
  section('Documentation to put online:', [
    ...of('ready').map((b) => `${b.branch} — ${b.needs.join(', ')} on npm: merge it into main`),
    ...(unpushed ? [`main — ${unpushed} commit(s) not pushed`] : []),
  ])
  section(
    'Documentation that waits for npm:',
    of('waiting').map((b) => `${b.branch} — ${b.waits.map((w) => `${w.need} (npm ${w.npm})`).join(', ')}`),
  )
  section(
    'Documentation npm could not be asked about:',
    of('unverified').map((b) => `${b.branch} — ${b.unverified.map((u) => `${u.need} (${u.error})`).join(', ')}`),
  )
  section(
    'Documentation that does not say which version it needs (a "Needs: @c9up/<pkg>@<version>" line in its commit):',
    of('unsaid').map((b) => (b.unread.length > 0 ? `${b.branch} — cannot read "${b.unread.join('", "')}"` : b.branch)),
  )
  return lines
}
