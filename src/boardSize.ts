/**
 * The board size chosen by dragging its corner. It is kept on this device only,
 * because a size that suits the computer does not suit the phone.
 *
 * The size is the CSS variable --board-size; index.css limits it to what fits
 * the screen, and uses the automatic size when it is not set.
 */
const KEY = 'boardSize'
const MIN_SIZE = 200
/** This close to the automatic size counts as automatic, so it is easy to return to. */
const SNAP = 10

function apply(size: number | null) {
  const style = document.documentElement.style
  if (size === null) style.removeProperty('--board-size')
  else style.setProperty('--board-size', `${size}px`)
}

export function savedBoardSize(): number | null {
  const n = Number(localStorage.getItem(KEY))
  return n >= MIN_SIZE ? n : null
}

export function saveBoardSize(size: number | null) {
  if (size === null) localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, String(size))
  apply(size)
}

/** Follows a drag of the corner that starts at this point (page coordinates). */
export function startBoardResize(column: HTMLElement, x: number, y: number) {
  const before = savedBoardSize()
  const startSize = column.offsetWidth
  apply(null)
  const autoSize = column.offsetWidth
  apply(before)
  // Centred (phone layout): the corner moves sideways by half of the change.
  const side = getComputedStyle(column).alignSelf === 'center' ? 0.5 : 1
  let size: number | null = before

  return {
    move(px: number, py: number) {
      const change = ((px - x) * side + (py - y)) / (side * side + 1)
      const wanted = Math.max(MIN_SIZE, Math.round(startSize + change))
      apply(wanted)
      // What fits on the screen can be less than what was asked for.
      const shown = column.offsetWidth
      size = Math.abs(shown - autoSize) <= SNAP ? null : shown
      apply(size)
    },
    end: () => saveBoardSize(size),
    cancel: () => apply(before),
  }
}

apply(savedBoardSize())
