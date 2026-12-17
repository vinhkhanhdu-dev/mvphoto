import { describe, expect, it } from 'vitest';
import { DEFAULT_CROP, DEFAULT_EDIT, upgradeEdit, type Crop, type Edit, type Point, type Region, type Stroke } from './edit';
import { buildWarps, type Face } from './math';
import {
  MAX_REGIONS,
  changePerson,
  frameSpan,
  frameToPhoto,
  newRegion,
  onEllipse,
  photoToFrame,
  regionUniforms,
  releasePerson,
  settingsOf,
  settled,
  shareRegions,
  strokeRuns,
  strokesToAdd,
} from './regions';

const left = { at: [0.2, 0.3] as Point, width: 0.1 };
const right = { at: [0.6, 0.3] as Point, width: 0.1 };
const region = (patch: Partial<Region>): Region => ({ ...newRegion('brush', 300, 200, DEFAULT_CROP, []), ...patch });
const stroke = (...points: Point[]): Stroke => ({ r: 0.05, erase: false, points });

describe('people', () => {
  const base: Edit = { ...DEFAULT_EDIT, params: { ...DEFAULT_EDIT.params, smooth: 30, whiten: 10 } };

  it('changes one person and leaves the others on the shared settings', () => {
    const edit = changePerson(base, left, { params: { smooth: 80 }, makeup: { lip: '#112233' } });
    expect(settled(edit, left).params).toMatchObject({ smooth: 80, whiten: 10 });
    expect(settled(edit, left).makeup.lip).toBe('#112233');
    expect(settled(edit, right)).toBe(edit);
    expect(edit.params.smooth).toBe(30);
  });

  it('still follows the shared settings in all that was not changed', () => {
    const edit = changePerson(base, left, { params: { smooth: 80 } });
    expect(settled({ ...edit, params: { ...edit.params, whiten: 55 } }, left).params.whiten).toBe(55);
  });

  it('collects changes to the same person, found again a little off', () => {
    const once = changePerson(base, left, { params: { smooth: 80 } });
    const twice = changePerson(once, { at: [0.21, 0.31], width: 0.1 }, { params: { teeth: 40 } });
    expect(twice.people).toHaveLength(1);
    expect(settingsOf(twice, left)?.params).toEqual({ smooth: 80, teeth: 40 });
  });

  it('lets go of some settings or of the whole person', () => {
    const edit = changePerson(base, left, { params: { smooth: 80, teeth: 40 } });
    expect(settingsOf(releasePerson(edit, left, ['smooth']), left)?.params).toEqual({ teeth: 40 });
    expect(releasePerson(edit, left, ['smooth', 'teeth']).people).toEqual([]);
    expect(releasePerson(edit, left).people).toEqual([]);
  });

  it('reshapes only the face it is meant for', () => {
    const face = ({ at, width }: typeof left): Face => ({ width, points: Array.from({ length: 478 }, (_, i): Point => [at[0] + (i % 20) * 0.004, at[1] + i * 0.0001]) });
    const faces = [face(left), face(right)];
    const own = { at: right.at, params: { eyeSize: 50 }, makeup: {} };
    const warps = buildWarps(faces, DEFAULT_EDIT.params, [undefined, own]);
    expect(warps).toHaveLength(2);
    expect(warps.every((w) => w.x > 0.5)).toBe(true);
    expect(buildWarps(faces, DEFAULT_EDIT.params)).toEqual([]);
  });

  it('opens an edit saved before there were areas and people', () => {
    const { regions: _r, people: _p, ...old } = DEFAULT_EDIT;
    expect(upgradeEdit(old as Edit)).toEqual(DEFAULT_EDIT);
  });
});

describe('areas', () => {
  it('finds its way between photo and frame, however the photo is cropped and turned', () => {
    const crop: Crop = { ...DEFAULT_CROP, turns: 1, angle: 8, flipH: true, x: 0.1, y: 0.2, w: 0.6, h: 0.5 };
    const back = photoToFrame(frameToPhoto([0.3, 0.8], 640, 480, crop), 640, 480, crop);
    expect(back[0]).toBeCloseTo(0.3, 6);
    expect(back[1]).toBeCloseTo(0.8, 6);
    expect(frameSpan(640, 480, DEFAULT_CROP)).toBeCloseTo(1, 6);
    expect(frameSpan(480, 640, DEFAULT_CROP)).toBeCloseTo(0.75, 6);
  });

  it('puts a round area on the largest face', () => {
    const r = newRegion('radial', 300, 200, DEFAULT_CROP, [left, { at: [0.7, 0.4], width: 0.2 }]);
    expect(r.a).toEqual([0.7, 0.4]);
    expect(onEllipse({ ...r, angle: Math.PI / 2 }, 0)[1]).toBeCloseTo(0.4 + r.b[0], 6);
  });

  it('hands the settings to the shader three by three, and nothing of an area switched off', () => {
    const params = { ...region({}).params, exposure: 50, temp: -20, sharpen: 100 };
    const [a, b, c] = regionUniforms([region({ off: true, params }), region({ params })], () => true);
    expect([...a.slice(0, 6)]).toEqual([0, 0, 0, 0.5, 0, 0]);
    expect(b[4]).toBeCloseTo(-0.2, 6);
    expect(c[5]).toBe(1);
  });

  it('draws only what is new while a stroke grows', () => {
    const [p, q, r]: Point[] = [[0, 0], [0.1, 0], [0.2, 0]];
    const first = stroke(p);
    expect(strokesToAdd([], [first])).toEqual([first]);
    expect(strokesToAdd([first], [first])).toEqual([]);
    expect(strokesToAdd([first, stroke(p, q)], [first, stroke(p, q, r)])).toEqual([stroke(q, r)]);
    expect(strokesToAdd([first, stroke(q)], [first])).toBeNull(); // undone
    expect(strokesToAdd([first], [stroke(r, q)])).toBeNull();
  });

  it('cuts long strokes without a gap', () => {
    const points = Array.from({ length: 100 }, (_, i): Point => [i, 0]);
    const runs = strokeRuns(points, 48);
    expect(runs.every((run) => run.length <= 48 && run.length > 1)).toBe(true);
    runs.slice(1).forEach((run, i) => expect(run[0]).toBe(runs[i].at(-1)));
    expect(runs.at(-1)!.at(-1)).toBe(points[99]);
  });

  it('copies to other photos only what the AI can find there', () => {
    const sky = region({ id: 'sky', kind: 'linear' });
    const skin = region({ id: 'skin', kind: 'skin' });
    const hers = region({ id: 'hers', kind: 'hair', who: [0.1, 0.1] });
    const painted = region({ id: 'mine' });
    expect(shareRegions([sky, skin, hers], [painted, region({ id: 'old', kind: 'person' })]).map((r) => r.id)).toEqual(['skin', 'mine']);
    expect(shareRegions([skin], Array.from({ length: 8 }, (_, i) => region({ id: `${i}` })))).toHaveLength(MAX_REGIONS);
  });
});
