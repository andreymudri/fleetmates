// How much review a change needs, as a suggestion.
//
// ADVISORY, and that is the design rather than a first step toward enforcement. The coupling map
// this reads is correlation in history, and its standing rule is that no gate consults it: a map
// that could fail a phase would be a map worth gaming. So this returns a suggestion, the command
// that prints it exits 0 whatever it says, and nothing reads it but the skill that sizes the
// inline final review. A fleet phase keeps the lenses its manifest declares.
//
// The limits are starting values chosen without measurement. They are constants here so that
// changing them is one edit with the boundary tests beside it.
export const DEPTH_LIMITS = Object.freeze({
  smallFiles: 3,
  smallLines: 60,
  largeFiles: 15,
  largeLines: 600,
  // A neighbour counts as coupled when it changed in at least this share of the commits that
  // touched a file of the diff. Any lower and one shared commit in a long history counts, which
  // would make every change to an old file look coupled.
  coupledConfidence: 0.5,
})

const whole = (value, name) => {
  if (!Number.isInteger(value) || value < 0) throw new Error(`review depth needs ${name} as a whole number >= 0`)
  return value
}

// A risk floor, by path. Size says how much there is to read; it says nothing about what a
// five-line change to a login handler or a migration can do. A path matching one of these words
// lifts the suggestion to at least `with-security`. Matched against the whole repository-relative
// path, case-insensitively, so `src/Auth/`, `billing.ts` and `db/migrations/0042.sql` all count.
// It is a word list and over-matches (`session` names more than login sessions); that is the
// cheap direction for an advisory suggestion, which costs one more reviewer at worst.
export const RISK_PATTERN = /auth|login|logout|session|passw|oauth|sso|jwt|credential|secret|permission|rbac|acl|payment|billing|checkout|invoice|stripe|webhook|migrat|crypt|(^|\/)\.env/i

export function riskyPaths(paths) {
  if (!Array.isArray(paths)) throw new Error('review depth needs the changed paths as a list')
  return paths.filter((p) => typeof p === 'string' && RISK_PATTERN.test(p))
}

const WITH_SECURITY = ['correctness', 'security', 'tests']

// Pure. `coupled` is the number of files OUTSIDE the diff that history couples to it. `risky` is
// the changed paths `riskyPaths` matched; absent means none.
export function reviewDepth({ files, lines, coupled, risky = [] }) {
  const measured = { files: whole(files, 'files'), lines: whole(lines, 'lines'), coupled: whole(coupled, 'coupled') }
  if (!Array.isArray(risky) || risky.some((p) => typeof p !== 'string')) throw new Error('review depth needs risky as a list of paths')
  const result = (suggestion, lenses) => ({ suggestion, lenses, ...measured, risky: [...risky] })
  if (files > DEPTH_LIMITS.largeFiles || lines > DEPTH_LIMITS.largeLines) {
    // null, not a list: "every lens the project's manifest declares" is not this module's to name.
    return result('all-lenses', null)
  }
  // The floor outranks small size: a small change on a sensitive path is reviewed for security.
  if (risky.length > 0) return result('with-security', WITH_SECURITY)
  if (files <= DEPTH_LIMITS.smallFiles && lines <= DEPTH_LIMITS.smallLines && coupled === 0) {
    return result('tests-only', [])
  }
  return result('two-lenses', ['correctness', 'tests'])
}

const MEANING = {
  'tests-only': 'run the test suite; no reviewer',
  'two-lenses': 'one review of the whole diff through two lenses: correctness and tests',
  'with-security': 'one review of the whole diff through three lenses: correctness, security and tests',
  'all-lenses': 'one review of the whole diff through every lens the gate manifest declares',
}

export function renderReviewDepth(result) {
  return [
    `diff: ${result.files} file${result.files === 1 ? '' : 's'}, ${result.lines} changed line${result.lines === 1 ? '' : 's'}, ${result.coupled} coupled file${result.coupled === 1 ? '' : 's'} outside it`,
    ...(result.risky.length > 0 ? [`risk: ${result.risky.length} changed file${result.risky.length === 1 ? '' : 's'} on a sensitive path, first ${result.risky[0]}`] : []),
    `suggestion: ${result.suggestion} (${MEANING[result.suggestion]})`,
    'advisory: this is a suggestion from size and history; no gate reads it and it never fails anything',
  ].join('\n')
}
