import { describe, expect, it } from 'vitest';
import { DEFAULT_CROP, DEFAULT_PARAMS, LINEAR_CURVE, type Crop, type Point } from './edit';
import {
  autoTone,
  blobBoxes,
  boxBlur,
  buildWarps,
  centredCrop,
  curveTable,
  findHealSource,
  guidedFilter,
  outputSize,
  outputToSource,
  outputToSourceMatrix,
  resizePlane,
  rimWeights,
  strokeDabs,
  warpPoint,
  type Plane,
} from './math';

const crop = (patch: Partial<Crop>): Crop => ({ ...DEFAULT_CROP, ...patch });
const close = (a: Point, b: Point) => {
  expect(a[0]).toBeCloseTo(b[0], 5);
  expect(a[1]).toBeCloseTo(b[1], 5);
};

describe('geometry', () => {
  it('is the identity without a crop', () => {
    close(outputToSource(0.2, 0.7, 300, 200, DEFAULT_CROP), [0.2, 0.7]);
  });

  it('turns clockwise: the top-left of the result was the bottom-left of the photo', () => {
    close(outputToSource(0, 0, 300, 200, crop({ turns: 1 })), [0, 1]);
    close(outputToSource(0, 0, 300, 200, crop({ turns: 2 })), [1, 1]);
    expect(outputSize(300, 200, crop({ turns: 1 }))).toEqual([200, 300]);
  });

  it('mirrors what is on screen even after a quarter turn', () => {
    close(outputToSource(1, 0, 300, 200, crop({ turns: 1, flipH: true })), [0, 1]);
  });

  it('never samples outside the photo when straightening', () => {
    for (const angle of [-45, -12, 3, 30]) {
      for (const turns of [0, 1]) {
        for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const [x, y] = outputToSource(u, v, 400, 250, crop({ angle, turns }));
          expect(Math.min(x, y)).toBeGreaterThanOrEqual(-1e-6);
          expect(Math.max(x, y)).toBeLessThanOrEqual(1 + 1e-6);
        }
      }
    }
  });

  it('matrix agrees with the function', () => {
    const c = crop({ turns: 3, angle: 7, flipV: true, x: 0.1, y: 0.2, w: 0.5, h: 0.6 });
    const m = outputToSourceMatrix(640, 480, c);
    const [u, v] = [0.3, 0.8];
    close([m[0] * u + m[3] * v + m[6], m[1] * u + m[4] * v + m[7]], outputToSource(u, v, 640, 480, c));
  });

  it('centres a crop with the requested pixel ratio', () => {
    const c = centredCrop(3000, 2000, DEFAULT_CROP, 1);
    const [w, h] = outputSize(3000, 2000, c);
    expect(w).toBe(h);
    expect(c.x).toBeCloseTo((1 - c.w) / 2);
  });
});

describe('curve', () => {
  it('is linear by default and monotone through steep points', () => {
    const linear = curveTable(LINEAR_CURVE);
    expect(linear[0]).toBe(0);
    expect(linear[128]).toBeCloseTo(128 / 255, 5);
    const steep = curveTable([[0, 0], [0.4, 0.1], [0.5, 0.9], [1, 1]]);
    for (let i = 1; i < steep.length; i++) expect(steep[i]).toBeGreaterThanOrEqual(steep[i - 1] - 1e-6);
  });
});

describe('warps', () => {
  const points = Array.from({ length: 478 }, (): Point => [0.5, 0.5]);
  points[234] = [0.4, 0.5];
  points[454] = [0.6, 0.5];
  const faces = [{ points, width: 0.2 }];

  it('does nothing at default settings or without faces', () => {
    expect(buildWarps(faces, DEFAULT_PARAMS)).toEqual([]);
    expect(buildWarps([], { ...DEFAULT_PARAMS, faceSlim: 100 })).toEqual([]);
  });

  it('slims symmetrically', () => {
    const warps = buildWarps(faces, { ...DEFAULT_PARAMS, faceSlim: 100 });
    expect(warps[0].dx).toBeGreaterThan(0);
    expect(warps[0].dx + warps[1].dx).toBeCloseTo(0);
  });

  it('never folds the image: displacement stays below what the falloff allows', () => {
    const all = { faceSlim: 100, jaw: 100, chin: 100, eyeSize: 100, noseSlim: 100, smile: 100 };
    for (const w of buildWarps(faces, { ...DEFAULT_PARAMS, ...all })) {
      // steepest slope of (1 - r^2)^2 is about 1.54 per radius
      expect((Math.hypot(w.dx, w.dy) * 1.54) / w.radius).toBeLessThan(0.5);
    }
  });
});

describe('planes', () => {
  const plane = (w: number, h: number, f: (x: number, y: number) => number): Plane => ({
    w,
    h,
    data: Float32Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))),
  });

  it('keeps constant images constant', () => {
    const flat = plane(20, 10, () => 0.4);
    for (const v of boxBlur(flat, 3).data) expect(v).toBeCloseTo(0.4, 5);
    for (const v of resizePlane(flat, 33, 7).data) expect(v).toBeCloseTo(0.4, 5);
  });

  it('snaps a blurry mask to the edge in the guide', () => {
    const guide = plane(60, 20, (x) => (x < 30 ? 0.1 : 0.9));
    const coarse = plane(60, 20, (x) => Math.min(1, Math.max(0, (x - 20) / 20)));
    const fine = guidedFilter(guide, coarse, 8, 1e-4);
    const jump = (p: Plane) => p.data[10 * 60 + 30] - p.data[10 * 60 + 29];
    expect(jump(fine)).toBeGreaterThan(jump(coarse) * 5);
  });

  it('finds separate blobs, largest first', () => {
    const img = plane(20, 10, (x, y) => (x < 3 && y < 3) || (x >= 10 && x < 16 && y >= 2 && y < 8) ? 1 : 0);
    const boxes = blobBoxes(img, 0.5, 2);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toEqual([0.5, 0.2, 0.8, 0.8]);
  });
});

describe('autoTone', () => {
  const fill = (r: number, g: number, b: number) =>
    new Uint8ClampedArray(Array.from({ length: 400 }, () => [r, g, b, 255]).flat());

  it('brightens dark photos and cools warm light', () => {
    expect(autoTone(fill(50, 48, 46)).exposure).toBeGreaterThan(0);
    expect(autoTone(fill(130, 120, 110)).temp).toBeLessThan(0);
  });

  it('does not darken a well lit subject on a white backdrop', () => {
    const photo = new Uint8ClampedArray([...fill(255, 255, 255), ...fill(255, 255, 255), ...fill(120, 118, 119)]);
    expect(Math.abs(autoTone(photo).exposure!)).toBeLessThanOrEqual(3);
  });

  it('handles an empty image', () => {
    expect(autoTone(new Uint8ClampedArray())).toEqual({});
  });
});

describe('healing brush', () => {
  const photo = (f: (x: number, y: number) => number) => {
    const [width, height] = [160, 160];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < width * height; i++) {
      data.fill(f(i % width, Math.floor(i / width)), i * 4, i * 4 + 3);
    }
    return { data, width, height };
  };
  const spot = (x: number, y: number, cx: number, cy: number, r: number) =>
    Math.hypot(x - cx, y - cy) < r;

  it('copies from skin without spots or edges', () => {
    const img = photo((x, y) => {
      if (spot(x, y, 80, 80, 6) || spot(x, y, 104, 80, 5) || spot(x, y, 80, 56, 5)) return 60;
      return y > 110 ? 20 : 150 + x * 0.3;
    });
    const [x, y] = findHealSource(img, 80, 80, 10, [[80, 80]])!;
    expect(Math.hypot(x - 80, y - 80)).toBeGreaterThan(19);
    expect(Math.hypot(x - 104, y - 80)).toBeGreaterThan(14);
    expect(Math.hypot(x - 80, y - 56)).toBeGreaterThan(14);
    expect(y).toBeLessThan(101);
  });

  it('never copies from the stroke itself, and gives up when there is no room', () => {
    const stroke: Point[] = [[60, 80], [66, 80], [72, 80], [78, 80], [84, 80]];
    const [x, y] = findHealSource(photo(() => 150), 72, 80, 10, stroke)!;
    for (const [sx, sy] of stroke) expect(Math.hypot(x - sx, y - sy)).toBeGreaterThanOrEqual(19);
    expect(findHealSource(photo(() => 150), 80, 80, 79, [])).toBeNull();
  });

  it('covers a stroke without gaps and ignores the rim where it is not healed yet', () => {
    const dabs = strokeDabs([[0, 0], [1, 0]], 0.1);
    expect(dabs.length).toBeGreaterThan(15);
    expect(strokeDabs([[0.5, 0.5]], 0.1)).toEqual([[0.5, 0.5]]);
    const heal = { r: 0.1, dabs: dabs.map(([x, y]) => ({ x, y, sx: x, sy: 0.5 })) };
    expect(rimWeights(heal, 0)[0]).toBe(0);
    expect(rimWeights(heal, 0)[16]).toBe(1);
    expect(Math.min(...rimWeights(heal, dabs.length - 1))).toBe(1);
  });
});

it('warpPoint leaves pixels alone outside the warp and moves its centre by the full amount', () => {
  const warp = { x: 0.5, y: 0.5, radius: 0.1, dx: 0.02, dy: 0, scale: 0 };
  expect(warpPoint([0.7, 0.5], [warp])).toEqual([0.7, 0.5]);
  expect(warpPoint([0.5, 0.5], [warp])[0]).toBeCloseTo(0.48);
});
