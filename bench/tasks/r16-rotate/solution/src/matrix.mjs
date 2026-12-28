export function rotate(matrix) {
  if (matrix.length === 0) return []
  return matrix[0].map((_, column) => matrix.map((row) => row[column]).reverse())
}
