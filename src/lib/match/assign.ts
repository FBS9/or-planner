/**
 * Picks the set of pairs with the highest total weight, using each row and each
 * column at most once (Hungarian method). Pairs with weight 0 are never picked.
 * Returns the column for each row, or -1.
 */
export function assign(weights: number[][]): number[] {
  const rows = weights.length
  const columns = weights[0]?.length ?? 0
  if (!rows || !columns) return Array(rows).fill(-1)
  const size = Math.max(rows, columns)
  const max = Math.max(...weights.flat())
  const cost = (r: number, c: number) => max - (weights[r]?.[c] ?? 0)

  const u = Array(size + 1).fill(0)
  const v = Array(size + 1).fill(0)
  const match = Array(size + 1).fill(0)
  const way = Array(size + 1).fill(0)
  for (let r = 1; r <= size; r++) {
    match[0] = r
    let column = 0
    const least = Array(size + 1).fill(Infinity)
    const used = Array(size + 1).fill(false)
    do {
      used[column] = true
      const row = match[column]
      let delta = Infinity
      let next = 0
      for (let c = 1; c <= size; c++) {
        if (used[c]) continue
        const reduced = cost(row - 1, c - 1) - u[row] - v[c]
        if (reduced < least[c]) { least[c] = reduced; way[c] = column }
        if (least[c] < delta) { delta = least[c]; next = c }
      }
      for (let c = 0; c <= size; c++) {
        if (used[c]) { u[match[c]] += delta; v[c] -= delta } else least[c] -= delta
      }
      column = next
    } while (match[column] !== 0)
    do {
      const previous = way[column]
      match[column] = match[previous]
      column = previous
    } while (column)
  }
  const result = Array(rows).fill(-1)
  for (let c = 1; c <= columns; c++) if (match[c] <= rows && weights[match[c] - 1][c - 1] > 0) result[match[c] - 1] = c - 1
  return result
}
