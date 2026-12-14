// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComponentType } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client/index.ts'

afterEach(() => { vi.unstubAllGlobals() })

it('registers a theme-aware bell for the notification settings section', () => {
  vi.stubGlobal('fetch', undefined)
  let Icon!: ComponentType<{ size: number; active: boolean }>
  apply({
    effect() {},
    get() {},
    slots: {
      inject(name: string, run: () => void) {
        if (name === 'settings.section.icon') run()
      },
      register(slot: { name: string; id: string }, component: typeof Icon) {
        expect(slot).toMatchObject({ name: 'settings.section.icon', id: 'notify' })
        Icon = component
        return () => {}
      },
    },
  } as never)
  expect(Icon).toBeDefined()
  const svg = renderToStaticMarkup(<Icon size={18} active={true} />)
  expect(svg).toContain('width="18"')
  expect(svg).toContain('stroke="currentColor"')
  expect(svg).toContain('aria-hidden="true"')
})
