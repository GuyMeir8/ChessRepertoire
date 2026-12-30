import { useRef, type PointerEvent } from 'react'
import { saveBoardSize, startBoardResize } from '../boardSize'

/** The grip on the board's bottom right corner: drag to resize, double tap for the automatic size. */
export default function BoardResizeHandle() {
  const drag = useRef<ReturnType<typeof startBoardResize> | null>(null)

  function onDown(e: PointerEvent<HTMLDivElement>) {
    const column = e.currentTarget.closest<HTMLElement>('.board-column')
    if (e.button !== 0 || !e.isPrimary || !column) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = startBoardResize(column, e.pageX, e.pageY)
  }

  function finish(how: 'end' | 'cancel') {
    drag.current?.[how]()
    drag.current = null
  }

  return (
    <div
      className="board-resize"
      title="Drag to change the board size. Double-click for the automatic size."
      onPointerDown={onDown}
      onPointerMove={(e) => drag.current?.move(e.pageX, e.pageY)}
      onPointerUp={() => finish('end')}
      onPointerCancel={() => finish('cancel')}
      onDoubleClick={() => saveBoardSize(null)}
    />
  )
}
