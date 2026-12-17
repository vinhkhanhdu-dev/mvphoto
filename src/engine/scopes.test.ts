import { describe, expect, it } from 'vitest';
import { LEVELS, VECTOR_SIZE, histogramPeak, measure, percentile, vectorPoint, zones } from './scopes';

/** A frame of `w` columns, each one flat colour. */
const columns = (colors: number[][], h = 4) => {
  const w = colors.length;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) colors.forEach((c, x) => data.set([...c, 255], (y * w + x) * 4));
  return { data, w, h };
};

describe('measure', () => {
  const scope = measure(columns([[0, 0, 0], [255, 255, 255], [255, 0, 0], [128, 128, 128]]));

  it('builds histograms that sum to one', () => {
    for (const c of ['r', 'g', 'b', 'l'] as const) {
      expect(scope.hist[c].reduce((a, b) => a + b)).toBeCloseTo(1);
    }
    expect(scope.hist.r[255]).toBeCloseTo(0.5);
    expect(scope.hist.g[0]).toBeCloseTo(0.5);
  });

  it('keeps each column apart in the waveform', () => {
    expect(scope.wave.l[0 * LEVELS + 0]).toBe(4);
    expect(scope.wave.l[1 * LEVELS + 255]).toBe(4);
    expect(scope.wave.r[2 * LEVELS + 255]).toBe(4);
    expect(scope.wave.g[2 * LEVELS + 0]).toBe(4);
  });

  it('counts clipping at both ends', () => {
    expect(scope.stats.clippedLow).toBeCloseTo(25);
    expect(scope.stats.clippedHigh).toBeCloseTo(50); // white and pure red
  });

  it('puts greys at the centre of the vectorscope and red towards the top left', () => {
    // The centre falls between two cells, so rounding may pick either.
    let centre = 0;
    for (const y of [79, 80]) for (const x of [79, 80]) centre += scope.vector[y * VECTOR_SIZE + x];
    expect(centre).toBe(12);
    const [x, y] = vectorPoint(1, 0, 0);
    expect(x).toBeLessThan(0.5);
    expect(y).toBeGreaterThan(0.5);
  });

  it('gives all the hue to red and finds the four colours', () => {
    expect(scope.hues[0]).toBeCloseTo(1);
    expect(scope.colors.map((c) => c.hex).sort()).toEqual(['#000000', '#808080', '#ff0000', '#ffffff']);
    expect(scope.colors.reduce((a, c) => a + c.share, 0)).toBeCloseTo(1);
  });

  it('ignores cut-out pixels', () => {
    const frame = columns([[255, 255, 255], [0, 0, 0]]);
    for (let i = 3; i < frame.data.length; i += 8) frame.data[i] = 0; // first column transparent
    expect(measure(frame).stats.mean).toBeCloseTo(0);
  });
});

describe('histogram helpers', () => {
  const l = new Float32Array(LEVELS);
  l[10] = 0.5;
  l[200] = 0.5;

  it('splits tones into zones', () => {
    expect(zones(l)).toEqual([0.5, 0, 0, 0.5, 0]);
  });
  it('finds percentiles', () => {
    expect(percentile(l, 0.25)).toBe(10);
    expect(percentile(l, 0.75)).toBe(200);
  });
  it('does not let clipped ends set the scale', () => {
    const clipped = new Float32Array(LEVELS);
    clipped[0] = 0.9;
    clipped[100] = 0.1;
    expect(histogramPeak(clipped)).toBeCloseTo(0.108);
  });
});
