// Whose failure it was: the agent's, or something around it. Shared by `retro` (scripts/retro.mjs)
// and the false-completion benchmark (bench/lib/classify.mjs), so that an expired key or a provider
// limit is never counted as a mistake of the model.
//
// The rule is narrow on purpose. A reason is put on the environment only when its text names a
// provider or network failure; anything else stays with whoever the caller says owns it, or is left
// `unknown`. A wrong "environment" would hide a real agent failure from both reports.

// 'agent': the model working through its harness did this (bad code, a timeout, a false claim).
// 'harness': the agent's CLI itself failed, with no provider or network cause in its output.
// 'environment': the provider or the network refused or failed (limits, credit, keys, outages).
// 'runner': fleetmates' own checking could not run, so nothing is known about the agent's work.
// 'unknown': the record does not say.
export const OWNERS = Object.freeze(['agent', 'harness', 'environment', 'runner', 'unknown'])

const ENVIRONMENT = new RegExp([
  String.raw`rate[ -]?limit(?:ed)?`,
  String.raw`too many requests`,
  String.raw`quota`,
  String.raw`insufficient (?:balance|credits?|funds|quota)`,
  String.raw`(?:out of|no) credits?`,
  String.raw`payment required`,
  String.raw`invalid (?:api[ _-]?)?key`,
  String.raw`unauthori[sz]ed`,
  String.raw`authentication (?:failed|error)`,
  String.raw`overloaded`,
  String.raw`service unavailable`,
  String.raw`bad gateway`,
  String.raw`gateway time-?out`,
  String.raw`socket hang up`,
  String.raw`\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH)\b`,
  // A bare number is not enough: "429" can be a line number. It counts after an HTTP word.
  String.raw`\b(?:api error|http(?:/\d(?:\.\d)?)?|status(?: code)?|error)[\s:=]*(?:401|402|403|429|5\d\d)\b`,
].join('|'), 'i')

// True when `text` names a provider or network failure. Only the tail is read: a harness that fails
// prints its error last, while the agent's own transcript before it can mention anything (a task
// about rate limiters says "rate limit" a hundred times).
export function namesEnvironment(text, tail = 2000) {
  if (typeof text !== 'string' || text === '') return false
  return ENVIRONMENT.test(text.slice(-tail))
}
