import { describe, expect, it } from 'vitest';
import { DEFAULT_EDIT, needsAnalysis, upgradeEdit, type Edit } from './edit';
import { NO_SEASON, SEASON_HINT, SEASON_KINDS, SEASONS, seasonIndex } from './season';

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
});
