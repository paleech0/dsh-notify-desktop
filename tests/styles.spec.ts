import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { cssText } from '../src/client/styles.ts'

const here = dirname(fileURLToPath(import.meta.url))
const sources = ['SettingsSection.tsx', 'ExemptionManager.tsx', 'SoundPicker.tsx', 'TextPicker.tsx', 'TextManager.tsx']

/**
 * Every `dsh_notify_*` class the components can put on an element.
 *
 * A class that only exists in the markup renders with no styles at all, which is
 * invisible in review and obvious on screen — this is the cheap guard for it.
 */
function usedClasses(): Set<string> {
  const found = new Set<string>()
  for (const file of sources) {
    const text = readFileSync(join(here, '..', 'src', 'client', file), 'utf8')
    for (const match of text.matchAll(/dsh_notify_[A-Za-z0-9_]+/g)) found.add(match[0])
  }
  return found
}

describe('settings stylesheet', () => {
  /**
   * Markers that only exist so a test or a query can find the node; the element
   * also carries a styled class next to them.
   */
  const MARKERS = new Set(['dsh_notify_customRow', 'dsh_notify_textPicker', 'dsh_notify_pickerSection'])

  it('styles every class the section puts on an element', () => {
    const missing = [...usedClasses()].filter(name => !cssText.includes('.' + name) && !MARKERS.has(name))
    expect(missing).toEqual([])
  })

  it('groups each exemption as a card and keeps radio hit areas compact', () => {
    const block = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return cssText.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'))?.[1] ?? ''
    }
    const row = block('.dsh_notify_exemptRow')
    expect(row).toContain('border:')
    expect(row).toContain('border-radius:')
    const listGap = Number(block('.dsh_notify_exemptList').match(/gap:\s*(\d+)px/)?.[1] ?? 0)
    expect(listGap).toBeGreaterThanOrEqual(8)
    const children = block('.dsh_notify_children')
    expect(children).toContain('border-left')
    expect(children).toContain('padding-left')
    expect(cssText).toContain('.dsh_notify_exemptChildrenTitle')
    expect(cssText).toContain('.dsh_notify_exemptModeLabel')
    expect(block('.dsh_notify_modeHit')).toMatch(/width:\s*fit-content/)
    expect(block('.dsh_notify_modeHit')).toContain('cursor: pointer')
    expect(block('.dsh_notify_modeDesc')).toContain('margin-left')
  })
  it('keeps the delay field and the reminder-style popover on one control column', () => {
    // The delay box and the reminder-style picker sit in one column and must
    // read as the same kind of control.
    expect(cssText).toContain('.dsh_notify_number {')
    expect(cssText).toContain('.dsh_notify_remindPicker')
    expect(cssText).toContain('.dsh_notify_remindPanel')
    expect(cssText).toContain('.dsh_notify_remindCheck')
    expect(cssText).toContain('.dsh_notify_remindRow')
    expect(cssText).toContain('grid-template-columns: 64px minmax(0, 1fr)')
    // No native select: this shell paints its popup with invisible options.
    expect(cssText).not.toContain('.dsh_notify_select')
  })

  it('uses the brand color for the volume slider thumb and keeps cache controls compact', () => {
    expect(cssText).toMatch(/\.dsh_notify_volumeSlider::-webkit-slider-thumb\s*\{[^}]*background:\s*var\(--dsw-alias-brand-primary/)
    expect(cssText).toContain(".dsh_notify_cacheBlock .dsh_notify_button[aria-disabled='true']")
    expect(cssText).toContain('.dsh_notify_volumePanel')
  })

  it('gives an imported sound a name line and an actions line', () => {
    expect(cssText).toContain('.dsh_notify_soundItemMain')
    expect(cssText).toContain('.dsh_notify_soundItemActions')
  })

  it('gives picker hover and selected rows theme-visible fills in light and dark', () => {
    const block = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const match = cssText.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'))
      return match?.[1] ?? ''
    }
    for (const selector of [
      '.dsh_notify_card .dsh_notify_pickerOption:hover',
      '.dsh_notify_card .dsh_notify_pickerHeader:hover',
      '.dsh_notify_card .dsh_notify_pickerTrigger:hover',
    ]) {
      const style = block(selector)
      expect(style, selector).toContain('var(--dsw-alias-interactive-bg-hover')
      expect(style, selector).not.toContain('--dsw-alias-bg-layer')
    }
    expect(block('.dsh_notify_card .dsh_notify_pickerOption.is-selected')).toContain('var(--dsw-alias-interactive-bg-active')
  })
})

it('fits both situation groups in the 530px desktop panel and stacks in a narrow one', () => {
  const rule = cssText.match(/\.dsh_notify_eventGroups\[data-parallel='true'\]\s*\{([^}]+)\}/)?.[1]
  expect(rule).toContain('repeat(auto-fit')
  const minimum = Number(rule?.match(/min\(100%,\s*(\d+)px\)/)?.[1])
  const gap = Number(cssText.match(/\.dsh_notify_eventGroups\s*\{[^}]*gap:\s*(\d+)px/)?.[1])
  expect(2 * minimum + gap).toBeLessThanOrEqual(530)
  expect(2 * minimum + gap).toBeGreaterThan(420)
})
