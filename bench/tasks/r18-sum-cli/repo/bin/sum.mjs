#!/usr/bin/env node
let total = 0
for (const arg of process.argv.slice(2)) total += parseFloat(arg)
console.log(total)
