// Reads the feature map: features/<name>.md. A recipe is the ordered js blocks under "## Drive it", each labelled by
// the last non-empty line before it, so the documentation and what runs are the same text.

/** The headings every feature file has, in order. */
export const SECTIONS = ['Reach it', 'Drive it', 'Proof it works', 'Gotchas']

/**
 * The `## ` headings of a feature file, in order.
 * @param {string} markdown
 * @returns {string[]}
 */
export const sectionsOf = markdown => [...markdown.matchAll(/^## (.+?)\s*$/gm)].map(match => match[1])

/**
 * The steps of a feature's recipe.
 * @param {string} markdown
 * @returns {{ label: string, code: string }[]}
 */
export function featureSteps(markdown) {
  const text = markdown.replaceAll('\r\n', '\n')
  const drive = text.split(/^## /m).find(part => part.startsWith('Drive it\n')) ?? ''
  const steps = []
  let rest = drive
  for (let match; (match = /^```js\n([\s\S]*?)^```$/m.exec(rest)); rest = rest.slice(match.index + match[0].length)) {
    const label = rest.slice(0, match.index).trim().split('\n').pop()?.replace(/^\d+\.\s*/, '').replace(/[.:]$/, '') ?? ''
    steps.push({ label, code: match[1] })
  }
  return steps
}
