import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'

interface PickerProps {
  label: string
  value: string
  disabled?: boolean | undefined
  className?: string
  panelClassName?: string
  grouped?: boolean
  children: (close: () => void) => ReactNode
}

/**
 * Keep the popup inside the settings scrollport, even near its lower edge.
 * The desktop shell can render native select options invisibly.
 */
function positionPanel(trigger: HTMLElement, panel: HTMLElement): void {
  const rect = trigger.getBoundingClientRect()
  let top = 0
  let bottom = window.innerHeight
  for (let node = trigger.parentElement; node; node = node.parentElement) {
    if (!/(scroll|auto|hidden|clip)/.test(getComputedStyle(node).overflowY)) continue
    const bounds = node.getBoundingClientRect()
    top = Math.max(top, bounds.top)
    bottom = Math.min(bottom, bounds.bottom)
  }
  const above = rect.top - top
  const below = bottom - rect.bottom
  const flip = below < 248 && above > below
  panel.dataset.side = flip ? 'above' : 'below'
  panel.style.maxHeight = Math.max(80, Math.min(240, (flip ? above : below) - 10)) + 'px'
  const section = trigger.closest('.dsh_notify_section')?.getBoundingClientRect()
  const right = section?.right ?? window.innerWidth
  panel.style.left = Math.min(0, right - rect.left - panel.offsetWidth) + 'px'
}

/** Shared focus, positioning and dismissal for all three notification pickers. */
export function Picker(props: PickerProps): ReactElement {
  const [open, setOpen] = useState<'first' | 'last' | 'trigger' | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const visible = open !== null && !props.disabled
  const close = (): void => {
    setOpen(null)
    trigger.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (!visible) {
      setOpen(null)
      return
    }
    const place = (): void => {
      if (trigger.current && panel.current) positionPanel(trigger.current, panel.current)
    }
    const outside = (event: MouseEvent): void => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null)
    }
    place()
    if (open === 'first' || open === 'last') {
      const items = panel.current?.querySelectorAll<HTMLButtonElement>('button:enabled')
      if (items) items[open === 'first' ? 0 : items.length - 1]?.focus()
    }
    document.addEventListener('mousedown', outside)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('mousedown', outside)
      window.removeEventListener('resize', place)
    }
  }, [open, visible])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (visible && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    if (!visible && !event.key.startsWith('Arrow')) return
    event.preventDefault()
    if (!visible) {
      setOpen(event.key === 'ArrowDown' ? 'first' : 'last')
      return
    }
    const items = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
    const at = items.findIndex(item => item === document.activeElement)
    let next = event.key === 'ArrowUp' ? at - 1 : at + 1
    if (event.key === 'Home' || next >= items.length) next = 0
    if (event.key === 'End' || next < 0) next = items.length - 1
    items[next]?.focus()
  }

  return (
    <div
      className={'dsh_notify_picker ' + (props.className ?? '')}
      ref={root}
      onKeyDown={onKeyDown}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null)
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="dsh_notify_pickerTrigger"
        aria-label={props.label + ' · ' + props.value}
        aria-haspopup={props.grouped ? undefined : 'listbox'}
        aria-expanded={visible}
        aria-controls={visible ? id : undefined}
        disabled={props.disabled}
        title={props.value}
        onClick={() => setOpen(open ? null : 'trigger')}
      >
        <span className="dsh_notify_pickerValue">{props.value}</span>
        <span className="dsh_notify_pickerCaret" aria-hidden="true" />
      </button>
      {visible && (
        <div
          id={id}
          ref={panel}
          className={'dsh_notify_pickerPanel ' + (props.panelClassName ?? '')}
          role={props.grouped ? 'group' : 'listbox'}
          aria-label={props.label}
        >
          {props.children(close)}
        </div>
      )}
    </div>
  )
}
