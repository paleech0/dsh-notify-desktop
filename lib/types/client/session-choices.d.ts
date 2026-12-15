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
    readonly id?: unknown;
    readonly displayTitle?: unknown;
    readonly title?: unknown;
    readonly cwd?: unknown;
    readonly parentId?: unknown;
    readonly origin?: unknown;
    readonly blank?: unknown;
    readonly running?: unknown;
    readonly updatedAt?: unknown;
}
/** The slice of a WorkspaceView this model reads. */
export interface WorkspaceViewLike {
    readonly workspaceId?: unknown;
    readonly title?: unknown;
    readonly path?: unknown;
    readonly sessionIds?: unknown;
}
/** The slice of a WorkspaceSnapshot this model reads. */
export interface WorkspaceSnapshotLike {
    readonly items?: unknown;
    readonly archivedSessionIds?: unknown;
}
/** The slice of a SessionListState this model reads. */
export interface SessionListLike {
    readonly byId?: unknown;
}
/** One offered session in the picker. */
export interface SessionChoice {
    readonly id: string;
    readonly title: string;
    /** True for a delegated child (origin === 'subagent'). */
    readonly isSubagent: boolean;
    /** Top-level ancestor that this row belongs under (self for a root/orphan). */
    readonly rootId: string;
    /** Number of subagent ancestors (0 for a top-level session or an orphan). */
    readonly depth: number;
    /** Direct parent's id and label, when present. */
    readonly parentId?: string;
    readonly parentTitle?: string;
    /** Owning workspace, absent when the session is ungrouped. */
    readonly workspaceId?: string;
    readonly workspaceTitle?: string;
    readonly running: boolean;
    readonly updatedAt: number;
}
/** One workspace group in the picker. */
export interface WorkspaceSessionGroup {
    readonly workspaceId: string;
    readonly title: string;
    readonly path: string;
    readonly sessions: readonly SessionChoice[];
}
/** Grouped data for the exemption picker. */
export interface SessionChoiceData {
    readonly ungrouped: readonly SessionChoice[];
    readonly workspaces: readonly WorkspaceSessionGroup[];
    /** Every offered session, sorted: running first, then most recently active. */
    readonly all: readonly SessionChoice[];
}
/** An empty picker model (used before sessions/workspaces have loaded and in tests). */
export declare const EMPTY_SESSION_CHOICES: SessionChoiceData;
/**
 * Build the picker model from the live session and workspace snapshots.
 * @param list - the sessions.list snapshot.
 * @param workspaceSnapshot - the workspaces.list snapshot, when available.
 * @returns the grouped and flat views of the offered sessions.
 */
export declare function buildSessionChoices(list: SessionListLike, workspaceSnapshot?: WorkspaceSnapshotLike): SessionChoiceData;
/**
 * Case-insensitive, token-AND search over title, parent, workspace and id.
 * @param data - the picker model.
 * @param query - raw search text.
 * @returns matching choices in the model's sorted order.
 */
export declare function filterSessionChoices(data: SessionChoiceData, query: string): SessionChoice[];
