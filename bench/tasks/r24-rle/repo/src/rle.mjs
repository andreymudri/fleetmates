export const lengthOf = (pairs) => pairs.reduce((sum, [, count]) => sum + count, 0)
