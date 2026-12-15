/**
 * Session-picker model for temporary exemptions: joins the session list with
 * the workspace list using DSH's own grouping rules and keeps the UI free of
 * Cordis service types. Pure and synchronous, so it is easy to test.
 *
 * A session belongs to a workspace only through the workspace's sessionIds
 * (the same rule the sidebar's Ungrouped bucket uses). Subagents are not
 * workspace members; they follow their parent chain to the owning workspace
 * and are marked as subagents. Blank and archived sessions are not offered:
 * they cannot produce new notifications.
 */

/** The slice of a SessionListState row this model reads. */
export interface SessionRowLike {
  readonly id?: unknown
  readonly displayTitle?: unknown
  readonly title?: unknown
  readonly cwd?: unknown
  readonly parentId?: unknown
  readonly origin?: unknown
  readonly blank?: unknown
  readonly running?: unknown
  readonly updatedAt?: unknown
}

/** The slice of a WorkspaceView this model reads. */
export interface WorkspaceViewLike {
  readonly workspaceId?: unknown
  readonly title?: unknown
  readonly path?: unknown
  readonly sessionIds?: unknown
}

/** The slice of a WorkspaceSnapshot this model reads. */
export interface WorkspaceSnapshotLike {
  readonly items?: unknown
  readonly archivedSessionIds?: unknown
}

/** The slice of a SessionListState this model reads. */
export interface SessionListLike {
  readonly byId?: unknown
}

/** One offered session in the picker. */
export interface SessionChoice {
  readonly id: string
  readonly title: string
  /** True for a delegated child (origin === 'subagent'). */
  readonly isSubagent: boolean
  /** Top-level ancestor that this row belongs under (self for a root/orphan). */
  readonly rootId: string
  /** Number of subagent ancestors (0 for a top-level session or an orphan). */
  readonly depth: number
  /** Direct parent's id and label, when present. */
  readonly parentId?: string
  readonly parentTitle?: string
  /** Owning workspace, absent when the session is ungrouped. */
  readonly workspaceId?: string
  readonly workspaceTitle?: string
  readonly running: boolean
  readonly updatedAt: number
}

/** One workspace group in the picker. */
export interface WorkspaceSessionGroup {
  readonly workspaceId: string
  readonly title: string
  readonly path: string
  readonly sessions: readonly SessionChoice[]
}

/** Grouped data for the exemption picker. */
export interface SessionChoiceData {
  readonly ungrouped: readonly SessionChoice[]
  readonly workspaces: readonly WorkspaceSessionGroup[]
  /** Every offered session, sorted: running first, then most recently active. */
  readonly all: readonly SessionChoice[]
}

/** An empty picker model (used before sessions/workspaces have loaded and in tests). */
export const EMPTY_SESSION_CHOICES: SessionChoiceData = Object.freeze({
  ungrouped: Object.freeze([]),
  workspaces: Object.freeze([]),
  all: Object.freeze([]),
})

/** A trimmed non-empty string, or undefined. */
function str(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** Running first, then most recently active, then title. */
function compareChoices(a: SessionChoice, b: SessionChoice): number {
  if (a.running !== b.running) return a.running ? -1 : 1
  if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt
  return a.title.localeCompare(b.title)
}

/**
 * Build the picker model from the live session and workspace snapshots.
 * @param list - the sessions.list snapshot.
 * @param workspaceSnapshot - the workspaces.list snapshot, when available.
 * @returns the grouped and flat views of the offered sessions.
 */
export function buildSessionChoices(list: SessionListLike, workspaceSnapshot?: WorkspaceSnapshotLike): SessionChoiceData {
  const byId = (list.byId !== null && typeof list.byId === 'object' ? list.byId : {}) as Record<string, unknown>
  const wsRaw = workspaceSnapshot !== undefined && workspaceSnapshot !== null && Array.isArray(workspaceSnapshot.items)
    ? workspaceSnapshot.items as WorkspaceViewLike[]
    : []
  const archived = new Set<string>(
    workspaceSnapshot !== undefined && workspaceSnapshot !== null && Array.isArray(workspaceSnapshot.archivedSessionIds)
      ? (workspaceSnapshot.archivedSessionIds as unknown[]).filter((id): id is string => typeof id === 'string')
      : [],
  )
  const rowOf = (id: string): SessionRowLike | undefined => {
    const raw = byId[id]
    return raw !== null && typeof raw === 'object' ? raw as SessionRowLike : undefined
  }
  const titleOf = (id: string, row: SessionRowLike | undefined): string =>
    str(row?.displayTitle) ?? str(row?.title) ?? id
  const workspaces = wsRaw
    .map(item => ({
      workspaceId: str(String(item?.workspaceId ?? '')) ?? '',
      title: str(item?.title) ?? str(item?.path) ?? str(String(item?.workspaceId ?? '')) ?? '',
      path: typeof item?.path === 'string' ? item.path : '',
      sessionIds: Array.isArray(item?.sessionIds) ? (item.sessionIds as unknown[]).filter((v): v is string => typeof v === 'string') : [],
    }))
    .filter(item => item.workspaceId !== '')
  const memberOf = new Map<string, typeof workspaces[number]>()
  for (const ws of workspaces) for (const id of ws.sessionIds) memberOf.set(id, ws)
  /** Follow the parent chain until a workspace member is reached. */
  const workspaceFor = (sessionId: string): typeof workspaces[number] | undefined => {
    let current: string | undefined = sessionId
    const seen = new Set<string>()
    while (current !== undefined && current !== '' && !seen.has(current)) {
      seen.add(current)
      const member = memberOf.get(current)
      if (member !== undefined) return member
      const parent = str(rowOf(current)?.parentId)
      current = parent
    }
    return undefined
  }
  /** Follow subagent parents to the top-level session for hierarchy display. */
  const lineageOf = (sessionId: string): { rootId: string; depth: number } => {
    let current = sessionId
    let depth = 0
    const seen = new Set<string>()
    while (!seen.has(current)) {
      seen.add(current)
      const row = rowOf(current)
      if (row?.origin !== 'subagent') break
      const parent = str(row.parentId)
      if (parent === undefined || rowOf(parent) === undefined) break
      depth += 1
      current = parent
    }
    return { rootId: current, depth }
  }
  const ungrouped: SessionChoice[] = []
  const byWorkspace = new Map<string, SessionChoice[]>()
  const all: SessionChoice[] = []
  for (const [key, raw] of Object.entries(byId)) {
    if (raw === null || typeof raw !== 'object') continue
    const row = raw as SessionRowLike
    const id = typeof row.id === 'string' && row.id !== '' ? row.id : key
    if (row.blank === true || archived.has(id)) continue
    const parentId = str(row.parentId)
    const parentRow = parentId === undefined ? undefined : rowOf(parentId)
    const ws = workspaceFor(id)
    const lineage = lineageOf(id)
    const choice: SessionChoice = {
      id,
      title: titleOf(id, row),
      isSubagent: row.origin === 'subagent',
      rootId: lineage.rootId,
      depth: lineage.depth,
      running: row.running === true,
      updatedAt: typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
      ...(parentId === undefined ? {} : { parentId }),
      ...(parentId === undefined || parentRow === undefined ? {} : { parentTitle: titleOf(parentId, parentRow) }),
      ...(ws === undefined ? {} : { workspaceId: ws.workspaceId, workspaceTitle: ws.title }),
    }
    all.push(choice)
    if (ws === undefined) ungrouped.push(choice)
    else {
      const bucket = byWorkspace.get(ws.workspaceId) ?? []
      bucket.push(choice)
      byWorkspace.set(ws.workspaceId, bucket)
    }
  }
  all.sort(compareChoices)
  ungrouped.sort(compareChoices)
  const groups: WorkspaceSessionGroup[] = []
  for (const ws of workspaces) {
    const sessions = (byWorkspace.get(ws.workspaceId) ?? []).sort(compareChoices)
    if (sessions.length === 0) continue
    groups.push({ workspaceId: ws.workspaceId, title: ws.title, path: ws.path, sessions })
  }
  return { ungrouped, workspaces: groups, all }
}

/**
 * Case-insensitive, token-AND search over title, parent, workspace and id.
 * @param data - the picker model.
 * @param query - raw search text.
 * @returns matching choices in the model's sorted order.
 */
export function filterSessionChoices(data: SessionChoiceData, query: string): SessionChoice[] {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(token => token !== '')
  if (tokens.length === 0) return [...data.all]
  return data.all.filter(choice => {
    const haystack = [choice.title, choice.parentTitle ?? '', choice.workspaceTitle ?? '', choice.id].join(' ').toLocaleLowerCase()
    return tokens.every(token => haystack.includes(token))
  })
}
