// What the engine modules may use of the match. A `Pick`, so each signature lives in one place.
import type { MatchEngine } from '../MatchEngine';

export type EngineCore = Pick<
  MatchEngine,
  | 'resolveIdleTimer'
  | 'damageMultiplier'
  | 'grid'
  | 'units'
  | 'fortSystem'
  | 'events'
  | 'mines'
  | 'crates'
  | 'fog'
  | 'teams'
  | 'stats'
  | 'activeUnitId'
  | 'activeUnitDamagedThisTurn'
  | 'emitQuip'
  | 'deathHoldTimer'
  | 'fortCollapseDepth'
  | 'updateFog'
  | 'lowGravityActive'
  | 'waterLevel'
  | 'activeTool'
  | 'isCharging'
  | 'leap'
  | 'earlyLong'
  | 'earlyJump'
  | 'ropeFlight'
>;
