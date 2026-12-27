/**
 * Temporary-exemption manager rendered inside the session-notification block of
 * card 1. It lists active exemptions (with remaining turns) and opens a
 * searchable floating picker grouped as Ungrouped / by workspace. The picker
 * lets the user choose the number of turns first, then click a session to add
 * (or refresh) its exemption. Inside a workspace, main sessions are listed as
 * top-level rows and their subagents follow indented, grouped under the root.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { usePickerDismiss } from './use-picker-dismiss.ts'
import type { ReactElement } from 'react'
import { NOTIFY_MODES, type NotifyMode, type NotifySettings, type SessionExemption } from '../types.ts'
import type { NotifyKey } from './locales.ts'
import {
  DEFAULT_EXEMPTION_ROUNDS,
  MAX_EXEMPTION_ROUNDS,
  MIN_EXEMPTION_ROUNDS,
  addExemption,
  clampRounds,
  removeExemption,
} from './exemptions.ts'
import {
  filterSessionChoices,
  type SessionChoice,
  type SessionChoiceData,
} from './session-choices.ts'

/** How many rows a list or search result renders before "Show more". */
const PAGE_SIZE = 20

/**
 * Keep the picker inside its settings scrollport: flip above when there is too
 * little room below, bound its height, and never spill horizontally past the
 * section's right edge.
 * @param trigger - the Add session button.
 * @param panel - the floating picker panel.
 */
function positionExemptPanel(trigger: HTMLElement, panel: HTMLElement): void {
  const rect = trigger.getBoundingClientRect()
  let top = 0
  let bottom = window.innerHeight
  for (let node = trigger.parentElement; node; node = node.parentElement) {
    if (!/(scroll|auto|hidden|clip)/.test(window.getComputedStyle(node).overflowY)) continue
    const bounds = node.getBoundingClientRect()
    top = Math.max(top, bounds.top)
    bottom = Math.min(bottom, bounds.bottom)
  }
  const above = rect.top - top
  const below = bottom - rect.bottom
  const flip = below < 248 && above > below
  panel.dataset.side = flip ? 'above' : 'below'
  panel.style.maxHeight = Math.max(80, Math.min(430, (flip ? above : below) - 10)) + 'px'
  panel.style.top = flip ? 'auto' : ''
  panel.style.bottom = flip ? 'calc(100% + 6px)' : ''
  const section = trigger.closest('.dsh_notify_section')?.getBoundingClientRect()
  const right = section?.right ?? window.innerWidth
  panel.style.left = Math.min(0, right - rect.left - panel.offsetWidth) + 'px'
}

/** Props of {@link ExemptionManager}. */
export interface ExemptionManagerProps {
  readonly settings: NotifySettings
  readonly set: (patch: Partial<NotifySettings>) => void
  readonly t: (key: NotifyKey, params?: Record<string, string>) => string
  /** Current picker model (stable reference until sessions/workspaces change). */
  readonly sessionChoices: () => SessionChoiceData
  readonly subscribeSessionChoices: (listener: () => void) => () => void
  /** True while the master switch is off; mirrors the other delivery controls. */
  readonly disabled?: boolean
}

/**
 * Order one flat list as a small tree: roots keep their order, each root is
 * followed by the subagent rows that descend from it (depth, then recency).
 * @param list - choices in the current view.
 * @returns the display order.
 */
function orderedForView(list: readonly SessionChoice[]): SessionChoice[] {
  const ids = new Set(list.map(choice => choice.id))
  const roots = list.filter(choice => choice.id === choice.rootId || !ids.has(choice.rootId))
  const rootIds = new Set(roots.map(choice => choice.id))
  const children = new Map<string, SessionChoice[]>()
  for (const choice of list) {
    if (rootIds.has(choice.id)) continue
    const bucket = children.get(choice.rootId) ?? []
    bucket.push(choice)
    children.set(choice.rootId, bucket)
  }
  const out: SessionChoice[] = []
  for (const root of roots) {
    out.push(root)
    const kids = (children.get(root.id) ?? []).slice().sort((a, b) =>
      a.depth - b.depth || b.updatedAt - a.updatedAt || a.title.localeCompare(b.title))
    out.push(...kids)
  }
  return out
}

type ModeChoice = NotifyMode | undefined

/** Match the themed popovers used elsewhere in the plugin. */
function ModePicker({ mode, disabled, t, onChange }: {
  mode: ModeChoice
  disabled: boolean
  t: ExemptionManagerProps['t']
  onChange: (value: ModeChoice) => void
}): ReactElement {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(false)
  usePickerDismiss(open, root, close)
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  const label = (value: ModeChoice) => t(value === undefined ? 'settings.exemptions.follow' : `settings.mode.${value}`)
  return (
    <div ref={root} className="dsh_notify_picker dsh_notify_exemptMode"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close() }}
      onKeyDown={event => {
        if (open && event.key === 'Escape') {
          event.stopPropagation()
          close()
          trigger.current?.focus()
        }
      }}>
      <button type="button" ref={trigger} className="dsh_notify_pickerTrigger" disabled={disabled}
        aria-label={t('settings.mode.label') + ' · ' + label(mode)} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label(mode)}
        <span className="dsh_notify_pickerCaretSmall" data-open={open} aria-hidden="true" />
      </button>
      {open && <div className="dsh_notify_pickerPanel" role="group" aria-label={t('settings.mode.label')}>
        {[undefined, ...NOTIFY_MODES].map(value => (
          <button type="button" key={value ?? 'global'} aria-pressed={value === mode}
            className={'dsh_notify_pickerOption' + (value === mode ? ' is-selected' : '')}
            onClick={() => {
              onChange(value)
              close()
              trigger.current?.focus()
            }}>
            {label(value)}
          </button>
        ))}
      </div>}
    </div>
  )
}

function ModeField({ mode, disabled, t, onChange }: {
  mode: ModeChoice
  disabled: boolean
  t: ExemptionManagerProps['t']
  onChange: (value: ModeChoice) => void
}): ReactElement {
  return (
    <span className="dsh_notify_exemptModeField">
      <span className="dsh_notify_exemptModeLabel">{t('settings.mode.label')}</span>
      <ModePicker mode={mode} disabled={disabled} t={t} onChange={onChange} />
    </span>
  )
}

function ChildControls({ entry, disabled, t, onChange }: {
  entry: SessionExemption
  disabled: boolean
  t: ExemptionManagerProps['t']
  onChange: (next: SessionExemption) => void
}): ReactElement {
  const description = useId()
  const { children, ...self } = entry
  const all = children === 'all'
  return (
    <div className="dsh_notify_children">
      <div className="dsh_notify_exemptChildrenTitle">{t('settings.exemptions.childrenTitle')}</div>
      <label className="dsh_notify_childOption">
        <input type="checkbox" checked={children !== undefined} disabled={disabled} aria-describedby={description}
          onChange={event => onChange(event.target.checked ? { ...self, children: 'direct' } : self)} />
        {t('settings.exemptions.include')}
      </label>
      <div className="dsh_notify_childDetails">
        <div className="dsh_notify_rowDesc" id={description}>
          {t(children ? 'settings.exemptions.inherit' : 'settings.exemptions.includeOff')}
        </div>
        {children && <>
          <label className="dsh_notify_childOption">
            {t('settings.exemptions.depth')}
            <input type="checkbox" className="dsh_notify_switch" role="switch" checked={all} disabled={disabled}
              aria-describedby={description + '-depth'}
              onChange={event => onChange({ ...self, children: event.target.checked ? 'all' : 'direct' })} />
          </label>
          <div className="dsh_notify_rowDesc" id={description + '-depth'}>
            {t(all ? 'settings.exemptions.all' : 'settings.exemptions.direct')}
          </div>
        </>}
      </div>
    </div>
  )
}

/**
 * Render active exemptions and the add-session picker.
 * @param props - settings, setter, translator and live picker model.
 * @returns the block.
 */
export function ExemptionManager(props: ExemptionManagerProps): ReactElement {
  const t = props.t
  const disabled = props.disabled === true
  const data = useSyncExternalStore(props.subscribeSessionChoices, props.sessionChoices, props.sessionChoices)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  /** 'root' | 'ungrouped' | 'ws:<workspaceId>' */
  const [view, setView] = useState('root')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [draftMode, setDraftMode] = useState<ModeChoice>()
  const [rounds, setRounds] = useState(String(DEFAULT_EXEMPTION_ROUNDS))
  const root = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const addRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const resetPanel = (): void => {
    setQuery('')
    setView('root')
    setLimit(PAGE_SIZE)
    setRounds(String(DEFAULT_EXEMPTION_ROUNDS))
    setDraftMode(undefined)
  }
  const close = (): void => {
    setOpen(false)
    resetPanel()
  }

  useEffect(() => {
    if (disabled && open) {
      setOpen(false)
      resetPanel()
    }
  }, [disabled, open])

  useEffect(() => {
    if (open) searchRef.current?.focus()
  }, [open])
  usePickerDismiss(open, root, close)

  const byId = useMemo(() => new Map(data.all.map(choice => [choice.id, choice])), [data])
  const searching = query.trim() !== ''
  const results = searching ? filterSessionChoices(data, query) : []
  const workspaceId = view.startsWith('ws:') ? view.slice(3) : ''
  const viewWorkspace = workspaceId === '' ? undefined : data.workspaces.find(group => group.workspaceId === workspaceId)
  const rawViewSessions: readonly SessionChoice[] = view === 'ungrouped'
    ? data.ungrouped
    : view === 'root' ? [] : (viewWorkspace?.sessions ?? [])
  const viewSessions = useMemo(() => orderedForView(rawViewSessions), [rawViewSessions])
  const viewTitle = view === 'ungrouped' ? t('settings.exemptions.ungrouped') : (viewWorkspace?.title ?? '')

  useLayoutEffect(() => {
    if (!open) return undefined
    const place = (): void => {
      if (addRef.current !== null && panelRef.current !== null) positionExemptPanel(addRef.current, panelRef.current)
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, view, query, results.length, limit, disabled])

  const startView = (next: string): void => {
    setView(next)
    setQuery('')
    setLimit(PAGE_SIZE)
  }
  const onQuery = (value: string): void => {
    setQuery(value)
    setLimit(PAGE_SIZE)
  }
  /** Parse the rounds field: empty means the default, anything else clamps 1..99. */
  const parsedRounds = (): number => {
    const text = rounds.trim()
    return text === '' ? DEFAULT_EXEMPTION_ROUNDS : clampRounds(Number(text))
  }
  /** Short source label for one session row. */
  const metaOf = (choice: SessionChoice): string => {
    if (!choice.isSubagent) return choice.workspaceTitle ?? t('settings.exemptions.ungrouped')
    const parent = choice.parentTitle ?? choice.workspaceTitle
    return parent === undefined ? t('settings.exemptions.subagentBadge') : t('settings.exemptions.subagentOf', { parent })
  }
  const choose = (choice: SessionChoice): void => {
    const entries = addExemption(props.settings.exemptions, choice.id, parsedRounds(), draftMode)
    props.set({ exemptions: entries })
    close()
  }
  const replace = (next: SessionExemption): void => {
    props.set({ exemptions: props.settings.exemptions.map(entry => entry.sessionId === next.sessionId ? next : entry) })
  }
  const remove = (exemption: SessionExemption): void => {
    props.set({ exemptions: removeExemption(props.settings.exemptions, exemption.sessionId) })
  }
  const more = (total: number): ReactElement | null => total <= limit ? null : (
    <button
      type="button"
      className="dsh_notify_button dsh_notify_exemptMore"
      disabled={disabled}
      onClick={() => {
        setLimit(limit + PAGE_SIZE)
      }}
    >
      {t('settings.exemptions.showMore', { count: String(total - limit) })}
    </button>
  )
  const option = (choice: SessionChoice, context: boolean): ReactElement => {
    const existing = props.settings.exemptions.find(entry => entry.sessionId === choice.id)
    const depthClass = choice.isSubagent && choice.depth > 0
      ? (choice.depth > 1 ? ' dsh_notify_exemptOptionSub dsh_notify_exemptOptionSubDeep' : ' dsh_notify_exemptOptionSub')
      : ''
    const contextLabel = context ? (choice.workspaceTitle ?? t('settings.exemptions.ungrouped')) : undefined
    return (
      <li key={choice.id}>
        <button
          type="button"
          className={'dsh_notify_pickerOption dsh_notify_exemptOption' + (choice.isSubagent ? ' dsh_notify_exemptOptionAgent' : ' dsh_notify_exemptOptionMain') + depthClass}
          disabled={disabled}
          onClick={() => {
            choose(choice)
          }}
        >
          <span className="dsh_notify_exemptOptionBody">
            <span className="dsh_notify_exemptOptionTitleRow">
              {choice.isSubagent && choice.depth > 0 ? <span className="dsh_notify_exemptBranch" aria-hidden="true">↳</span> : null}
              <span className="dsh_notify_exemptOptionTitle">{choice.title}</span>
              {choice.isSubagent ? (
                <span className="dsh_notify_exemptBadge dsh_notify_exemptBadgeSubagent">{t('settings.exemptions.subagentBadge')}</span>
              ) : (
                <span className="dsh_notify_exemptBadge dsh_notify_exemptBadgeParent">{t('settings.exemptions.parentBadge')}</span>
              )}
              {existing === undefined ? null : (
                <span className="dsh_notify_exemptBadge dsh_notify_exemptBadgeActive">{t('settings.exemptions.already', { rounds: String(existing.roundsLeft) })}</span>
              )}
            </span>
            {choice.isSubagent && choice.parentTitle !== undefined ? (
              <span className="dsh_notify_exemptParent">{t('settings.exemptions.fromParent', { parent: choice.parentTitle })}</span>
            ) : null}
          </span>
          {contextLabel === undefined ? null : <span className="dsh_notify_exemptTag">{contextLabel}</span>}
        </button>
      </li>
    )
  }

  return (
    <div className="dsh_notify_scopeGroup">
      <div className="dsh_notify_scopeSubtitle">{t('settings.scope.exemptTitle')}</div>
      <div className="dsh_notify_rowDesc">{t('settings.scope.exemptDesc')}</div>
      {props.settings.exemptions.length === 0 ? (
        <div className="dsh_notify_exemptEmpty">{t('settings.exemptions.empty')}</div>
      ) : (
        <div className="dsh_notify_exemptList">
          {props.settings.exemptions.map(exemption => {
            const choice = byId.get(exemption.sessionId)
            return (
              <div className="dsh_notify_exemptRow" key={exemption.sessionId}>
                <span className="dsh_notify_exemptRowMain">
                  <span className="dsh_notify_exemptTitle">{choice?.title ?? t('settings.exemptions.unknown')}</span>
                  {choice === undefined ? null : (choice.isSubagent
                    ? <span className="dsh_notify_exemptBadge dsh_notify_exemptBadgeSubagent">{t('settings.exemptions.subagentBadge')}</span>
                    : <span className="dsh_notify_exemptBadge dsh_notify_exemptBadgeParent">{t('settings.exemptions.parentBadge')}</span>)}
                </span>
                {choice === undefined ? null : (
                  <span className="dsh_notify_exemptTag">{metaOf(choice)}</span>
                )}
                <span className="dsh_notify_exemptTag">{t('settings.exemptions.remaining', { rounds: String(exemption.roundsLeft) })}</span>
                <ModeField t={t} disabled={disabled} mode={exemption.mode} onChange={value => {
                  const { mode, ...rest } = exemption
                  replace(value === undefined ? rest : { ...rest, mode: value })
                }} />
                <button
                  type="button"
                  className="dsh_notify_iconButton dsh_notify_danger"
                  disabled={disabled}
                  aria-label={t('settings.exemptions.removeLabel', { title: choice?.title ?? t('settings.exemptions.unknown') })}
                  onClick={() => {
                    remove(exemption)
                  }}
                >
                  {t('settings.exemptions.remove')}
                </button>
                {choice?.isSubagent === false && <ChildControls
                  entry={exemption} t={t} disabled={disabled} onChange={replace} />}
              </div>
            )
          })}
        </div>
      )}
      <div className="dsh_notify_exemptAddWrap" ref={root}>
        <button
          ref={addRef}
          type="button"
          className="dsh_notify_button"
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => {
            if (open) close()
            else {
              resetPanel()
              setOpen(true)
            }
          }}
        >
          {t('settings.exemptions.add')}
        </button>
        {!open ? null : (
          <div ref={panelRef} className="dsh_notify_pickerPanel dsh_notify_exemptPicker" role="dialog" aria-label={t('settings.exemptions.pickerTitle')}>
            <div className="dsh_notify_exemptPanelHead">
              <span className="dsh_notify_exemptPanelTitle">{t('settings.exemptions.pickerTitle')}</span>
              <button
                type="button"
                className="dsh_notify_exemptClose"
                aria-label={t('settings.exemptions.close')}
                disabled={disabled}
                onClick={() => { close() }}
              >
                ×
              </button>
            </div>
            <div className="dsh_notify_exemptPickerHint">{t('settings.exemptions.pickerHint')}</div>
            <input
              ref={searchRef}
              className="dsh_notify_exemptSearch"
              type="search"
              disabled={disabled}
              value={query}
              placeholder={t('settings.exemptions.search')}
              aria-label={t('settings.exemptions.search')}
              onChange={event => {
                onQuery(event.target.value)
              }}
            />
            <div className="dsh_notify_exemptRoundsRow">
              <label className="dsh_notify_exemptRoundsLabel" htmlFor="dsh-notify-exempt-rounds">{t('settings.exemptions.roundsLabel')}</label>
              <input
                id="dsh-notify-exempt-rounds"
                className="dsh_notify_number"
                type="number"
                min={MIN_EXEMPTION_ROUNDS}
                max={MAX_EXEMPTION_ROUNDS}
                value={rounds}
                onChange={event => {
                  setRounds(event.target.value)
                }}
                disabled={disabled}
                onBlur={() => {
                  setRounds(String(parsedRounds()))
                }}
              />
              <span className="dsh_notify_exemptTag">{t('settings.exemptions.roundsUnit')}</span>
              <ModeField t={t} disabled={disabled} mode={draftMode} onChange={setDraftMode} />
            </div>
            {searching ? (
              <>
                {results.length === 0 ? <div className="dsh_notify_pickerEmpty">{t('settings.exemptions.searchEmpty')}</div> : (
                  <>
                    <div className="dsh_notify_exemptResultCount">{t('settings.exemptions.searchCount', { count: String(results.length) })}</div>
                    <ul className="dsh_notify_pickerList">{results.slice(0, limit).map(choice => option(choice, true))}</ul>
                  </>
                )}
                {more(results.length)}
              </>
            ) : view === 'root' ? (
              <>
                <div className="dsh_notify_pickerSection">
                  <button type="button" className="dsh_notify_pickerHeader dsh_notify_exemptNavRow" disabled={disabled}
                    onClick={() => { startView('ungrouped') }}>
                    <span className="dsh_notify_pickerHeaderLabel">{t('settings.exemptions.ungrouped')}</span>
                    <span className="dsh_notify_pickerCount">{t('settings.exemptions.ungroupedCount', { count: String(data.ungrouped.length) })}</span>
                    <span className="dsh_notify_exemptChevron" aria-hidden="true">›</span>
                  </button>
                </div>
                <div className="dsh_notify_pickerSection">
                  <div className="dsh_notify_pickerHeader dsh_notify_pickerHeaderStatic">
                    <span className="dsh_notify_pickerHeaderLabel">{t('settings.exemptions.workspaces')}</span>
                    <span className="dsh_notify_pickerCount">{t('settings.exemptions.workspaceCount', { count: String(data.workspaces.length) })}</span>
                  </div>
                  {data.workspaces.length === 0 ? <div className="dsh_notify_pickerEmpty">{t('settings.exemptions.workspacesEmpty')}</div> : (
                    <ul className="dsh_notify_pickerList">
                      {data.workspaces.slice(0, limit).map(group => (
                        <li key={group.workspaceId}>
                          <button
                            type="button"
                            className="dsh_notify_pickerOption dsh_notify_exemptOption dsh_notify_exemptWorkspaceRow"
                            title={group.path}
                            disabled={disabled}
                            onClick={() => { startView('ws:' + group.workspaceId) }}
                          >
                            <span className="dsh_notify_exemptOptionTitle">{group.title}</span>
                            <span className="dsh_notify_exemptTag">{t('settings.exemptions.sessionCount', { count: String(group.sessions.length) })}</span>
                            <span className="dsh_notify_exemptChevron" aria-hidden="true">›</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {more(data.workspaces.length)}
                </div>
              </>
            ) : (
              <>
                <div className="dsh_notify_pickerSection">
                  <button type="button" className="dsh_notify_pickerHeader dsh_notify_exemptNavRow" disabled={disabled}
                    onClick={() => { startView('root') }}>
                    <span className="dsh_notify_pickerHeaderLabel">← {viewTitle}</span>
                    <span className="dsh_notify_pickerCount">{t('settings.exemptions.sessionCount', { count: String(viewSessions.length) })}</span>
                  </button>
                  {viewSessions.length === 0 ? <div className="dsh_notify_pickerEmpty">{t('settings.exemptions.sessionsEmpty')}</div> : (
                    <ul className="dsh_notify_pickerList">{viewSessions.slice(0, limit).map(choice => option(choice, false))}</ul>
                  )}
                </div>
                {more(viewSessions.length)}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
