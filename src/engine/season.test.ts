import { describe, expect, it } from 'vitest';
import { DEFAULT_EDIT, needsAnalysis, upgradeEdit, type Edit } from './edit';
import { checkSeasonConfig, MAX_FALL_COLORS, MAX_PALETTE, NO_SEASON, SEASON_CONFIGS, SEASON_HINT, SEASON_KINDS, SEASON_SCHEMA, SEASONS, seasonIndex, seasonUniforms } from './season';

describe('seasons', () => {
  it('numbers the seasons in the order the shader reads them', () => {
    expect(seasonIndex('none')).toBe(0);
    expect(SEASON_KINDS.map(seasonIndex)).toEqual([1, 2, 3, 4]);
    expect(SEASON_KINDS).toEqual(['spring', 'summer', 'autumn', 'winter']);
  });

  it('has words, colours and a camera hint for every season', () => {
    for (const kind of SEASON_KINDS) {
      expect(SEASONS[kind].label).toBeTruthy();
      expect(SEASONS[kind].colors).toHaveLength(3);
      expect(SEASON_HINT[kind]).toMatch(/\w+\(/);
    }
  });

  it('gives edits saved before the seasons none', () => {
    const { season: _, ...old } = DEFAULT_EDIT;
    expect(upgradeEdit(old as Edit).season).toEqual(NO_SEASON);
    const kept = upgradeEdit({ ...DEFAULT_EDIT, season: { ...NO_SEASON, kind: 'winter', amount: 40 } });
    expect(kept.season).toMatchObject({ kind: 'winter', amount: 40, fall: NO_SEASON.fall });
  });

  it('needs the AI to find people and sky only once a season is chosen', () => {
    expect(needsAnalysis(DEFAULT_EDIT)).toBe(false);
    expect(needsAnalysis({ ...DEFAULT_EDIT, season: { ...NO_SEASON, kind: 'autumn' } })).toBe(true);
  });

  it('keeps edits saved before hand-painted protection working, with nothing painted', () => {
    const { keep: _, ...before } = NO_SEASON;
    const kept = upgradeEdit({ ...DEFAULT_EDIT, season: { ...before, kind: 'spring' } as typeof NO_SEASON });
    expect(kept.season.keep).toEqual([]);
  });
});

describe('season configs', () => {
  it('has a valid config of the current version for every season', () => {
    for (const kind of SEASON_KINDS) {
      const config = SEASON_CONFIGS[kind];
      expect(config.id).toBe(kind);
      expect(config.schemaVersion).toBe(SEASON_SCHEMA);
      expect(checkSeasonConfig(config)).toEqual([]);
    }
  });

  it('gives every season its own look, not just another hue', () => {
    const looks = SEASON_KINDS.map((k) => JSON.stringify([SEASON_CONFIGS[k].grade, SEASON_CONFIGS[k].sky, SEASON_CONFIGS[k].palette]));
    expect(new Set(looks).size).toBe(4);
    expect(new Set(SEASON_KINDS.map((k) => SEASON_CONFIGS[k].fall.shape)).size).toBe(4);
  });

  it('refuses a config of another version or with broken colours', () => {
    const autumn = SEASON_CONFIGS.autumn;
    expect(checkSeasonConfig({ ...autumn, schemaVersion: 2 as 1 })).toHaveLength(1);
    expect(checkSeasonConfig({ ...autumn, sky: { ...autumn.sky, color: [1, 2] as unknown as [number, number, number] } })).toHaveLength(1);
    expect(checkSeasonConfig({ ...autumn, share: 1.5 })).toHaveLength(1);
    expect(checkSeasonConfig({ ...autumn, palette: Array(MAX_PALETTE + 1).fill([0, 0, 0]) })).toHaveLength(1);
  });

  it('hands the shader arrays of the sizes it declares', () => {
    for (const kind of SEASON_KINDS) {
      const u = seasonUniforms(SEASON_CONFIGS[kind]);
      expect(u.u_palette).toHaveLength(MAX_PALETTE * 3);
      expect(u.u_fallColors).toHaveLength(MAX_FALL_COLORS * 3);
      expect(u.u_light).toHaveLength(4);
      expect(u.u_green[0]).toBeCloseTo(SEASON_CONFIGS[kind].green.hue / 360);
    }
  });
});
