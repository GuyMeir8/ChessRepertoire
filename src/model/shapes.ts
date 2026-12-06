// Board drawings (arrows and circled squares), stored as short strings in the
// same format PGN uses inside comments ([%cal Ge2e4] arrows, [%csl Gd4]
// squares; SPEC §7.1):
//   "Ge2e4" = green arrow e2 -> e4      "Rd4" = red circle on d4
// Letters: G green, R red, B blue, Y yellow.

export type Brush = 'green' | 'red' | 'blue' | 'yellow'

export const BRUSHES: Brush[] = ['green', 'red', 'blue', 'yellow']

const LETTER: Record<Brush, string> = { green: 'G', red: 'R', blue: 'B', yellow: 'Y' }
const FROM_LETTER: Record<string, Brush> = { G: 'green', R: 'red', B: 'blue', Y: 'yellow' }

export interface Shape {
  orig: string
  dest?: string
  brush: Brush
}

export function parseShape(s: string): Shape | null {
  const m = /^([GRBY])([a-h][1-8])([a-h][1-8])?$/.exec(s)
  if (!m) return null
  return { brush: FROM_LETTER[m[1]], orig: m[2], dest: m[3] }
}

export function formatShape(shape: Shape): string {
  return LETTER[shape.brush] + shape.orig + (shape.dest ?? '')
}

/**
 * Add or remove a drawing, like Lichess: drawing the same arrow/circle again
 * in the same color removes it; in another color it recolors it.
 */
export function toggleShape(shapes: string[], orig: string, dest: string | undefined, brush: Brush): string[] {
  const endpoints = (s: string) => {
    const p = parseShape(s)
    return p !== null && p.orig === orig && p.dest === dest
  }
  const existing = shapes.find(endpoints)
  const rest = shapes.filter((s) => !endpoints(s))
  const next = formatShape({ orig, dest, brush })
  if (existing === next) return rest
  return [...rest, next]
}
