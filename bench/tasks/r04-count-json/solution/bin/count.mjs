import { readFileSync } from 'node:fs'
const args = process.argv.slice(2)
const json = args.includes('--json')
const file = args.find((a) => a !== '--json')
const text = readFileSync(file, 'utf8')
const words = text.split(/\s+/).filter(Boolean).length
const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
console.log(json ? JSON.stringify({ words, lines }) : words)
