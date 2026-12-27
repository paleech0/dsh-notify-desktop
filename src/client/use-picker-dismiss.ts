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
    // Keyboard activation of a surrounding fold button has no mousedown.
    // Close only pickers inside the controlled panel, keeping drafts mounted.
    const onFold = (event: MouseEvent): void => {
      if (event.detail !== 0 || !(event.target instanceof Element)) return
      const id = event.target.closest('button[aria-controls]')?.getAttribute('aria-controls')
      if (id && document.getElementById(id)?.contains(root.current)) onClose.current()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose.current()
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('click', onFold)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('click', onFold)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, root])
}
