import { execFile } from 'node:child_process';
export type ActivationStatus = 'disabled' | 'pending' | 'ready' | 'fallback';
export declare function shouldRegisterActivation(env: NodeJS.ProcessEnv, enabled: boolean): boolean;
/** The host writes only fixed, plugin-owned values. No registry command comes
 * from URI input, child output or a shell. Verify the effective handler last. */
export declare function registerActivation(signal: AbortSignal, desktop?: string, run?: typeof execFile, report?: (reason: string) => void): Promise<ActivationStatus>;
