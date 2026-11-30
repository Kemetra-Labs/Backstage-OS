// SIM-01: Pure event-sourced Software Factory simulation types. Zero React, DOM, Three.js, or WebGL imports.
import type { EvidenceReference, Health } from '../contract/types';
import type { AgentStatus, EdgeKind } from '../contract/world';
import type { DraftState } from '../view/githubReadView';

export type SimProvenance = 'simulated' | 'observed';
export type StationId = 'dev' | 'review' | 'verify' | 'gate';
export type SimCheckState = 'passing' | 'failing' | 'pending' | 'not_read';
export type SimReviewState = 'reviewed_ok' | 'changes_needed' | 'pending' | 'not_read';
export type SimTaskState = 'done' | 'ready' | 'blocked' | 'unknown';
export type SimVerification = 'not_verified' | 'independently_verified' | 'unknown';
export type SimSourceState = 'current' | 'stale' | 'down' | 'unknown';

export type SimBeatKey =
  | 'intake'
  | 'depBlocked'
  | 'readyReview'
  | 'checkFailed'
  | 'verifiedGate'
  | 'sourceStale';

export type SimEventKind =
  | 'pr.opened_draft'
  | 'dep.evaluated'
  | 'pr.ready_for_review'
  | 'check.failed'
  | 'check.passed_reviewed'
  | 'source.stale';

export interface SimEvent {
  readonly seq: number;
  readonly id: string;
  readonly provenance: SimProvenance;
  readonly kind: SimEventKind;
  readonly beat: SimBeatKey;
  readonly itemId: string;
  readonly prNumber: number;
  readonly title: string;
  readonly repo: string;
  readonly citation: string;
  /** Persona non-disclosure gate matching contract/types `EvidenceReference['visibility']`. */
  readonly visibility: EvidenceReference['visibility'];
  readonly station?: StationId;
  readonly draft?: DraftState;
  readonly checks?: SimCheckState;
  readonly review?: SimReviewState;
  readonly taskState?: SimTaskState;
  readonly verification?: SimVerification;
  readonly sourceState?: SimSourceState;
  readonly agent?: {
    readonly id: string;
    readonly name: string;
    readonly status: AgentStatus;
    readonly station: StationId;
  };
  readonly dependency?: {
    readonly blockerKey: string;
    readonly kind: EdgeKind;
    readonly outcome: 'satisfied' | 'unsatisfied' | 'unknown';
  };
  readonly reworkFrom?: StationId;
  readonly reworkTo?: StationId;
}

export interface SimDependency {
  readonly itemId: string;
  readonly blockerKey: string;
  readonly kind: EdgeKind;
  readonly outcome: 'satisfied' | 'unsatisfied' | 'unknown';
  readonly citation: string;
}

export interface SimItem {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly repo: string;
  readonly station: StationId;
  readonly draft: DraftState;
  readonly checks: SimCheckState;
  readonly review: SimReviewState;
  readonly taskState: SimTaskState;
  readonly verification: SimVerification;
  readonly health: Health;
  readonly reworkArc: { readonly from: StationId; readonly to: StationId } | null;
  readonly lastCitation: string;
}

export interface SimAgent {
  readonly id: string;
  readonly name: string;
  readonly status: AgentStatus;
  readonly station: StationId;
  readonly targetItemId: string;
  /** Independent outcome verification — agent self-report alone stays `not_verified`. */
  readonly outcomeVerification: SimVerification;
}

export interface SimSnapshot {
  readonly provenance: SimProvenance;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly sourceState: SimSourceState;
  readonly currentEvent: SimEvent | null;
  readonly items: readonly SimItem[];
  readonly agents: readonly SimAgent[];
  readonly dependencies: readonly SimDependency[];
  readonly eventsSeen: readonly SimEvent[];
}
