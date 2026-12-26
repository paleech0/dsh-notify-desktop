import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** Leave selection, focus and reset behavior to the picker. */
export function usePickerDismiss(open: boolean, root: RefObject<HTMLElement | null>, close: () => void): void {
  // Search edits can change the callback without closing the picker.
  const onClose = useRef(close)
  useLayoutEffect(() => { onClose.current = close }, [close])

  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent): void => {
      const node = root.current
      if (node !== null && event.target instanceof Node && !node.contains(event.target)) onClose.current()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose.current()
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, root])
}
