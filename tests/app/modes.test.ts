import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app/App';
import { MapChoice } from '../../src/app/MapChoice';
import { createModes } from '../../src/app/Modes';
import { NetBanner } from '../../src/app/NetBanner';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import type { MatchConfig } from '../../src/sim/game/Types';
import { recordFinishedMatch } from '../../src/storage/SkinProgress';

// The modes are under test, not the engine: a match is whatever view the test says it is.
const view = vi.hoisted(() => ({ current: null as any, dispose: null as any }));
vi.mock('../../src/sim/game/MatchEngine', () => ({
  MatchEngine: class {
    grid = { markAllDirty() {}, strip: false };
  },
}));
vi.mock('../../src/net/MatchSession', () => ({
  LocalMatchSession: class {
    mode = 'local';
    view = view.current;
    dispose = view.dispose;
  },
  OnlineMatchSession: class {},
}));
vi.mock('../../src/storage/SkinProgress', () => ({
  playedTeams: () => [0],
  recordFinishedMatch: vi.fn(() => []),
}));

/** Stands for any part of the app: reads and calls do nothing, except what `real` names. */
function stub(real: object = {}): any {
  return new Proxy(function () {}, {
    get: (_, key) => (key in real ? (real as any)[key] : key === Symbol.toPrimitive ? () => 0 : stub()),
    apply: () => stub(),
  });
}

const config = { seed: 's', gameMode: 'classic', preset: 'island', biome: 'grass', teams: [] } as unknown as MatchConfig;

function setup() {
  view.current = {
    phase: 'ACTING',
    config,
    units: [],
    grid: { strip: false },
    forts: null,
    fog: { isUnitVisibleToTeam: () => true },
    getViewerTeamIndex: () => null,
    getActiveUnit: () => null,
    getLocalTeamIndex: () => null,
  };
  view.dispose = vi.fn();
  const cancelRejoin = vi.fn();
  const app = stub({
    mapChoice: new MapChoice(),
    banner: new NetBanner(),
    lobby: stub({ cancelRejoin }),
    editorFiles: stub({ offerDraft: () => false }),
    endOverlay: stub({ isOpen: () => false }),
  }) as App;
  const modes = createModes(app);
  return { modes, cancelRejoin };
}

describe('modes', () => {
  beforeEach(() => vi.mocked(recordFinishedMatch).mockClear());

  it('a finished playtest earns no skin progress on the way back to the editor', () => {
    const { modes } = setup();
    modes.playtest(config, new VoxelGrid());
    view.current.phase = 'MATCH_OVER'; // over, but the end screen has not counted it
    modes.toEditor();
    expect(modes.mode).toBe('editor');
    expect(modes.session).toBeNull();
    expect(recordFinishedMatch).not.toHaveBeenCalled();

    // the same way out of a match that was not a playtest does count it
    view.current.phase = 'ACTING';
    modes.startMatch(config);
    view.current.phase = 'MATCH_OVER';
    modes.toEditor();
    expect(recordFinishedMatch).toHaveBeenCalledTimes(1);
  });

  it('leaving a paused match for setup unpauses and disposes the session', () => {
    const { modes } = setup();
    modes.startMatch(config);
    modes.pause();
    expect(modes.paused).toBe(true);
    modes.toSetup();
    expect(modes.paused).toBe(false);
    expect(modes.session).toBeNull();
    expect(view.dispose).toHaveBeenCalledTimes(1);
    expect(modes.mode).toBe('setup');
  });

  it('going to the lobby cancels a silent rejoin, coming back after a match does not', () => {
    const { modes, cancelRejoin } = setup();
    modes.backToLobby({ teamSlots: [] } as never);
    expect(modes.mode).toBe('lobby');
    expect(cancelRejoin).not.toHaveBeenCalled();
    modes.toLobby();
    expect(cancelRejoin).toHaveBeenCalledTimes(1);
  });
});
