import { describe, expect, it } from 'vitest';
import { checkKeep, KEEP_HIGH, KEEP_LOW, paintKeep, peopleMask, protectionOf, type PeopleMasks } from './protect';

/** A w×h analysis with a person (blue of maskB) and hair (alpha of maskC) where the callbacks say. */
function masks(w: number, h: number, person: (x: number, y: number) => number, hair = (_x: number, _y: number) => 0): PeopleMasks {
  const maskB = new Uint8Array(w * h * 4);
  const maskC = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      maskB[(y * w + x) * 4 + 2] = Math.round(person(x, y) * 255);
      maskC[(y * w + x) * 4 + 3] = Math.round(hair(x, y) * 255);
    }
  }
  return { w, h, maskB, maskC };
}

describe('people mask', () => {
  it('keeps a sure person whole and leaves sure background free', () => {
    const keep = peopleMask(masks(4, 1, (x) => [0, KEEP_LOW, KEEP_HIGH + 0.01, 1][x]));
    expect([...keep]).toEqual([0, 0, 255, 255]);
  });

  it('keeps a soft edge between the two', () => {
    const [v] = peopleMask(masks(1, 1, () => (KEEP_LOW + KEEP_HIGH) / 2));
    expect(v).toBeGreaterThan(100);
    expect(v).toBeLessThan(155);
  });

  it('adds hair the person mask misses', () => {
    const keep = peopleMask(masks(2, 1, () => 0, (x) => x));
    expect([...keep]).toEqual([0, 255]);
  });
});

describe('painting the kept part by hand', () => {
  const free = () => masks(20, 10, () => 0);

  it('keeps what a stroke covers, in units of the long side', () => {
    const keep = new Uint8Array(200);
    paintKeep(keep, 20, 10, { r: 0.1, erase: false, points: [[0.5, 0.25]] }); // pixel (10, 5), radius 2
    expect(keep[5 * 20 + 10]).toBe(255);
    expect(keep[5 * 20 + 9]).toBe(255);
    expect(keep[5 * 20 + 14]).toBe(0);
    expect(keep[0]).toBe(0);
  });

  it('covers the whole line between points, not only the points', () => {
    const keep = new Uint8Array(200);
    paintKeep(keep, 20, 10, { r: 0.05, erase: false, points: [[0.1, 0.25], [0.9, 0.25]] });
    for (let x = 2; x < 18; x++) expect(keep[5 * 20 + x]).toBe(255);
    expect(keep[0]).toBe(0);
  });

  it('lets the season through where the user erases, even on a person', () => {
    const person = masks(20, 10, () => 1);
    const { keep } = protectionOf(person, [{ r: 0.1, erase: true, points: [[0.5, 0.25]] }]);
    expect(keep[5 * 20 + 10]).toBe(0);
    expect(keep[0]).toBe(255);
  });

  it('applies strokes in order', () => {
    const point: [number, number][] = [[0.5, 0.25]];
    const kept = protectionOf(free(), [{ r: 0.1, erase: true, points: point }, { r: 0.1, erase: false, points: point }]);
    const erased = protectionOf(free(), [{ r: 0.1, erase: false, points: point }, { r: 0.1, erase: true, points: point }]);
    expect(kept.keep[5 * 20 + 10]).toBe(255);
    expect(erased.keep[5 * 20 + 10]).toBe(0);
  });

  it('does not change the mask it started from', () => {
    const base = peopleMask(free());
    protectionOf(free(), [{ r: 0.2, erase: false, points: [[0.5, 0.25]] }], base);
    expect(base.every((v) => v === 0)).toBe(true);
  });

  it('measures the share kept', () => {
    expect(protectionOf(masks(4, 1, (x) => (x < 1 ? 1 : 0)), []).share).toBeCloseTo(0.25);
  });
});

describe('checking the kept part', () => {
  it('trusts an ordinary portrait', () => expect(checkKeep({ share: 0.3 }, 1)).toBe('ok'));
  it('says so when there are no people', () => expect(checkKeep({ share: 0 }, 0)).toBe('no-people'));
  it('warns when faces were found but no one is kept', () => expect(checkKeep({ share: 0.0005 }, 2)).toBe('empty'));
  it('warns when nearly the whole photo is kept', () => expect(checkKeep({ share: 0.95 }, 1)).toBe('nearly-all'));
  it('asks to look when something is kept but no face was found', () => expect(checkKeep({ share: 0.04 }, 0)).toBe('no-faces'));
});
