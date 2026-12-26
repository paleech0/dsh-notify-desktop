import { type NotifyScenario } from '../scenarios.ts';
import type { PendingKind, NotifyReason } from '../types.ts';
import type { NotifyKey } from './locales.ts';
export declare const SCENARIOS: {
    readonly completed: {
        readonly group: "turn";
        readonly field: "notifyCompleted";
        readonly title: "notify.shortCompleted";
        readonly label: "settings.scenario.completed";
        readonly example: "settings.scenario.completedExample";
    };
    readonly error: {
        readonly group: "turn";
        readonly field: "notifyError";
        readonly title: "notify.shortError";
        readonly label: "settings.scenario.error";
        readonly example: "settings.scenario.errorExample";
    };
    readonly aborted: {
        readonly group: "turn";
        readonly field: "notifyAborted";
        readonly title: "notify.shortAborted";
        readonly label: "settings.scenario.aborted";
        readonly example: "settings.scenario.abortedExample";
    };
    readonly blocked: {
        readonly group: "turn";
        readonly field: "notifyBlocked";
        readonly title: "notify.shortBlocked";
        readonly label: "settings.scenario.blocked";
        readonly example: "settings.scenario.blockedExample";
    };
    readonly 'max-tokens': {
        readonly group: "turn";
        readonly field: "notifyMaxTokens";
        readonly title: "notify.shortMaxTokens";
        readonly label: "settings.scenario.maxTokens";
        readonly example: "settings.scenario.maxTokensExample";
    };
    readonly approval: {
        readonly group: "pending";
        readonly field: "notifyApproval";
        readonly title: "notify.shortApproval";
        readonly label: "settings.scenario.approval";
        readonly example: "settings.scenario.approvalExample";
    };
    readonly question: {
        readonly group: "pending";
        readonly field: "notifyQuestion";
        readonly title: "notify.shortQuestion";
        readonly label: "settings.scenario.question";
        readonly example: "settings.scenario.questionExample";
    };
    readonly 'plan-review': {
        readonly group: "pending";
        readonly field: "notifyPlanReview";
        readonly title: "notify.shortPlanReview";
        readonly label: "settings.scenario.planReview";
        readonly example: "settings.scenario.planReviewExample";
    };
    readonly reminder: {
        readonly group: "reminder";
        readonly title: "notify.shortReminder";
        readonly label: "settings.scenario.reminder";
    };
};
export declare const OUTCOMES: NotifyReason[];
export declare const PENDING: PendingKind[];
export declare function fallbackBody(scenario: NotifyScenario, t: (key: NotifyKey, params?: Record<string, string>) => string, minutes: number): string;
