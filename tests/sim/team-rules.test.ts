import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { ballNames } from '../../src/sim/game/Roster';
import { capTeamRoster, teamSizeCap } from '../../src/sim/game/TeamRules';
import { VoxelMaterial, type MatchConfig, type TeamConfig } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function team(nations: string[], names?: string[]): TeamConfig {
  return { name: 'T', color: '#fff', isCpu: false, cpuDifficulty: 'normal', nations, ballNames: names };
}

function engineWith(extra: Partial<TeamConfig>): MatchEngine {
  const grid = new VoxelGrid();
  for (let z = 10; z <= 118; z++) {
    for (let x = 10; x <= 118; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y < 16; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
      grid.set(x, 16, z, VoxelMaterial.GRASS);
    }
  }
  const config: MatchConfig = {
    seed: 'team-rules',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    fogVisionRadius: 20,
    teams: [
      { ...team(['poland', 'usa']), ...extra },
      { ...team(['uk', 'france']), color: '#000' },
    ],
  };
  return new MatchEngine(config, grid);
}

describe('team size cap', () => {
  it('is 8 for 2-3 teams and 6 for 4', () => {
    expect(teamSizeCap(2)).toBe(8);
    expect(teamSizeCap(3)).toBe(8);
    expect(teamSizeCap(4)).toBe(6);
  });

  it('capTeamRoster slices skins with the nations', () => {
    const big = { ...team(Array(8).fill('poland')), ballSkins: Array<'camo'>(8).fill('camo') };
    expect(capTeamRoster(big, 4).ballSkins).toHaveLength(6);
    expect(big.ballSkins).toHaveLength(8);
  });

  it('a unit wears its own ball’s skin, and a classic one carries none', () => {
    const units = engineWith({ ballSkins: ['classic', 'tiger'] }).units.filter((u) => u.teamIndex === 0);
    expect(units.find((u) => u.nationId === 'usa')!.skin).toBe('tiger');
    expect(units.find((u) => u.nationId === 'poland')).not.toHaveProperty('skin');
  });

  it('capTeamRoster slices nations and names without mutating', () => {
    const big = team(Array(8).fill('poland'), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    const out = capTeamRoster(big, 4);
    expect(out.nations).toHaveLength(6);
    expect(out.ballNames).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(big.nations).toHaveLength(8);
    expect(big.ballNames).toHaveLength(8);
    const small = team(['poland', 'usa', 'uk']);
    expect(capTeamRoster(small, 4)).toEqual(small);
    expect(capTeamRoster(small, 4).ballNames).toBeUndefined();
  });
});

describe('ballNames', () => {
  it('numbers repeats of the same country', () => {
    expect(ballNames(['poland', 'usa', 'poland'])).toEqual(['Poland', 'USA', 'Poland 2']);
  });

  it('numbers only among unnamed balls', () => {
    expect(ballNames(['poland', 'poland', 'poland'], ['Bolek', '', ''])).toEqual([
      'Bolek',
      'Poland',
      'Poland 2',
    ]);
  });

  it('treats whitespace as blank, cuts to 14, ignores extra entries', () => {
    expect(ballNames(['usa'], ['   '])).toEqual(['USA']);
    expect(ballNames(['usa'], ['x'.repeat(20)])).toEqual(['x'.repeat(14)]);
    expect(ballNames(['usa'], ['A', 'B'])).toEqual(['A']);
  });
});

describe('MatchEngine unit names', () => {
  it('config without identity fields keeps default names', () => {
    const engine = engineWith({});
    const names = ballNames(['poland', 'usa']);
    expect(engine.units.find((u) => u.id === 't0_u0')!.name).toBe(names[0]);
    expect(engine.units.find((u) => u.id === 't0_u1')!.name).toBe(names[1]);
  });

  it('applies custom ball names', () => {
    const engine = engineWith({ ballNames: ['Bolek'] });
    expect(engine.units.find((u) => u.id === 't0_u0')!.name).toBe('Bolek');
    expect(engine.units.find((u) => u.id === 't0_u1')!.name).toBe('USA');
  });
});
