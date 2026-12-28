#!/usr/bin/env node
import { readFileSync } from 'node:fs'

let tokens = process.argv.slice(2)
if (tokens.length === 0) tokens = readFileSync(0, 'utf8').split(/\s+/).filter(Boolean)
const bad = tokens.find((token) => token.trim() === '' || !Number.isFinite(Number(token)))
if (bad !== undefined) {
  console.error(`not a number: ${bad}`)
  process.exitCode = 1
} else console.log(tokens.reduce((sum, token) => sum + Number(token), 0))
