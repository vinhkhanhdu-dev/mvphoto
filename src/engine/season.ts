// The four seasons: the photo's trees, sky and light turned to spring, summer, autumn or winter.
// Drawn by the SEASON shader on the photo's own pixels; the kept part (people, see protect.ts)
// stays exactly as it is. The shader has its own way of drawing each season; the colours and
// strengths it draws with come from the configs below. No DOM, no WebGL.
import type { Stroke } from './edit';

export type SeasonKind = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASON_KINDS: SeasonKind[] = ['spring', 'summer', 'autumn', 'winter'];

type RGB = [number, number, number];

/** Raise when a field changes meaning; `checkSeasonConfig` refuses configs of another version. */
export const SEASON_SCHEMA = 1;

export interface SeasonConfig {
  schemaVersion: typeof SEASON_SCHEMA;
  id: SeasonKind;
  label: string;
  /** What the second slider does. */
  fallLabel: string;
  note: string;
  /** Three colours for the button before the small preview is ready. */
  swatch: [string, string, string];
  /** The season's look over the whole scene: saturation, contrast, then × multiply + add. */
  grade: { saturation: number; contrast: number; multiply: RGB; add: RGB };
  /** Light from the upper right, where the summer sun is. */
  light: { color: RGB; amount: number };
  /** Sky colour, how much of it, and how much it follows the sky's own brightness. */
  sky: { color: RGB; amount: number; base: number; slope: number };
  water: { color: RGB; amount: number };
  /** Green leaves: hue they turn towards (degrees), how far, saturation and value factors. */
  green: { hue: number; amount: number; saturation: number; value: number };
  /** The season's own colours: blossom, autumn leaves, snow, sun, by season (see the shader). */
  palette: RGB[];
  /** Share of trees that turn (blossom, autumn colour). */
  share: number;
  /** Pale air further up the frame: amount near and far. */
  haze: { color: RGB; near: number; far: number };
  /** What falls: petals, leaves or snow; summer has sun glare instead. */
  fall: { shape: 'petal' | 'leaf' | 'snow' | 'sun'; colors: RGB[] };
}

const NONE: RGB = [0, 0, 0];
const WHITE: RGB = [1, 1, 1];

export const SEASON_CONFIGS: Record<SeasonKind, SeasonConfig> = {
  spring: {
    schemaVersion: 1,
    id: 'spring',
    label: 'Xuân',
    fallLabel: 'Cánh hoa rơi',
    note: 'Cây trổ hoa anh đào hồng, nắng dịu, tông pastel.',
    swatch: ['#f7c6d6', '#e98fb0', '#b8e08a'],
    grade: { saturation: 0.9, contrast: 0.92, multiply: [1.02, 1.0, 1.01], add: [0.04, 0.03, 0.04] },
    light: { color: [1.0, 0.9, 0.94], amount: 0.16 },
    sky: { color: [0.8, 0.87, 0.97], amount: 0.3, base: 1, slope: 0 },
    water: { color: NONE, amount: 0.08 }, // takes the blossom's pink
    green: { hue: 95, amount: 0.5, saturation: 0.9, value: 1.12 },
    palette: [
      [0.9, 0.58, 0.68],
      [0.98, 0.78, 0.84],
      [1.0, 0.94, 0.95],
    ],
    share: 0.55,
    haze: { color: WHITE, near: 0, far: 0 },
    fall: {
      shape: 'petal',
      colors: [
        [1.0, 0.72, 0.82],
        [1.0, 0.93, 0.95],
      ],
    },
  },
  summer: {
    schemaVersion: 1,
    id: 'summer',
    label: 'Hạ',
    fallLabel: 'Nắng lóe',
    note: 'Lá xanh đậm, trời xanh trong, nắng vàng rực.',
    swatch: ['#2f8f3a', '#2f7fd8', '#ffd25a'],
    grade: { saturation: 1.12, contrast: 1.08, multiply: [1.04, 1.01, 0.94], add: NONE },
    light: { color: [1.08, 1.03, 0.9], amount: 0.5 },
    sky: { color: [0.2, 0.46, 0.9], amount: 0.24, base: 0.55, slope: 0.7 },
    water: { color: [0.92, 1.0, 1.08], amount: 0.4 },
    green: { hue: 112, amount: 0.4, saturation: 1.35, value: 0.98 },
    palette: [
      [1.0, 0.84, 0.52], // the sun's glow
      [1.0, 0.98, 0.9], // its core
    ],
    share: 1,
    haze: { color: WHITE, near: 0, far: 0 },
    fall: { shape: 'sun', colors: [] },
  },
  autumn: {
    schemaVersion: 1,
    id: 'autumn',
    label: 'Thu',
    fallLabel: 'Lá rơi',
    note: 'Lá chuyển vàng, cam, đỏ, ánh chiều ấm.',
    swatch: ['#e8b23a', '#e0761f', '#b8321e'],
    grade: { saturation: 1.05, contrast: 1.04, multiply: [1.06, 1.0, 0.86], add: [0.015, 0.005, 0.0] },
    light: { color: [1.18, 0.98, 0.72], amount: 0.55 },
    sky: { color: [0.98, 0.84, 0.66], amount: 0.25, base: 0.7, slope: 0.4 },
    water: { color: [1.25, 0.95, 0.62], amount: 0.35 },
    green: { hue: 0, amount: 0, saturation: 1, value: 1 },
    // From deep red through orange to gold, in pairs that each tree picks between.
    palette: [
      [0.6, 0.1, 0.05],
      [0.78, 0.2, 0.07],
      [0.82, 0.3, 0.08],
      [0.9, 0.48, 0.1],
      [0.9, 0.6, 0.14],
      [0.94, 0.74, 0.24],
    ],
    share: 0.9,
    haze: { color: WHITE, near: 0, far: 0 },
    fall: {
      shape: 'leaf',
      colors: [
        [0.72, 0.16, 0.07],
        [0.86, 0.36, 0.08],
        [0.92, 0.62, 0.14],
        [0.55, 0.3, 0.12],
      ],
    },
  },
  winter: {
    schemaVersion: 1,
    id: 'winter',
    label: 'Đông',
    fallLabel: 'Tuyết rơi',
    note: 'Cây phủ tuyết, trời xám bạc, tông lạnh.',
    swatch: ['#f2f6fb', '#a9bfd6', '#5f7a96'],
    grade: { saturation: 0.55, contrast: 0.9, multiply: [0.95, 1.0, 1.07], add: [0.03, 0.04, 0.06] },
    light: { color: WHITE, amount: 0 },
    sky: { color: [0.8, 0.84, 0.89], amount: 0.7, base: 0.85, slope: 0.25 },
    water: { color: [0.9, 0.97, 1.06], amount: 0.6 },
    green: { hue: 0, amount: 0, saturation: 1, value: 1 },
    palette: [
      [0.93, 0.96, 1.0], // snow
      [0.68, 0.72, 0.8], // bare trees under it
    ],
    share: 1,
    haze: { color: [0.88, 0.92, 0.97], near: 0.06, far: 0.2 },
    fall: { shape: 'snow', colors: [[0.97, 0.98, 1.0]] },
  },
};

/** The words and colours the panels show. */
export const SEASONS = Object.fromEntries(
  SEASON_KINDS.map((kind) => {
    const { label, fallLabel, note, swatch } = SEASON_CONFIGS[kind];
    return [kind, { label, fall: fallLabel, note, colors: swatch }];
  }),
) as Record<SeasonKind, { label: string; fall: string; note: string; colors: [string, string, string] }>;

/** The most colours the shader takes in a palette, and in the colours of what falls. */
export const MAX_PALETTE = 6;
export const MAX_FALL_COLORS = 4;

/** What is wrong with a config, if anything; for configs written by hand or loaded from elsewhere. */
export function checkSeasonConfig(config: SeasonConfig): string[] {
  const wrong: string[] = [];
  const rgb = (name: string, c: unknown) => {
    if (!Array.isArray(c) || c.length !== 3 || c.some((v) => typeof v !== 'number' || !(v >= 0 && v <= 2))) wrong.push(`${name}: không phải màu RGB`);
  };
  const share = (name: string, v: number) => {
    if (!(v >= 0 && v <= 1)) wrong.push(`${name}: phải từ 0 đến 1`);
  };
  if (config.schemaVersion !== SEASON_SCHEMA) wrong.push(`schemaVersion ${config.schemaVersion}, cần ${SEASON_SCHEMA}`);
  if (!SEASON_KINDS.includes(config.id)) wrong.push(`id ${config.id}`);
  rgb('grade.multiply', config.grade.multiply);
  rgb('grade.add', config.grade.add);
  rgb('light.color', config.light.color);
  rgb('sky.color', config.sky.color);
  rgb('water.color', config.water.color);
  rgb('haze.color', config.haze.color);
  share('light.amount', config.light.amount);
  share('sky.amount', config.sky.amount);
  share('water.amount', config.water.amount);
  share('green.amount', config.green.amount);
  share('share', config.share);
  share('haze.near', config.haze.near);
  share('haze.far', config.haze.far);
  if (config.palette.length > MAX_PALETTE) wrong.push(`palette: nhiều nhất ${MAX_PALETTE} màu`);
  config.palette.forEach((c, i) => rgb(`palette[${i}]`, c));
  if (config.fall.colors.length > MAX_FALL_COLORS) wrong.push(`fall.colors: nhiều nhất ${MAX_FALL_COLORS} màu`);
  config.fall.colors.forEach((c, i) => rgb(`fall.colors[${i}]`, c));
  return wrong;
}

export interface Season {
  kind: 'none' | SeasonKind;
  /** How far the photo turns, 0..100. */
  amount: number;
  /** How much falls through the air (petals, leaves, snow) or, in summer, how strong the sun is, 0..100. */
  fall: number;
  /** Which of the many ways the blossom, leaves and snow can lie. */
  seed: number;
  /**
   * Strokes painted over the photo: plain ones keep what they cover exactly as it is, `erase`
   * ones let the season through. On top of the people the AI found. See protect.ts.
   */
  keep: Stroke[];
}
export const NO_SEASON: Season = { kind: 'none', amount: 85, fall: 45, seed: 0, keep: [] };

/** In the order of `u_kind` in the SEASON shader. */
export const seasonIndex = (kind: Season['kind']) => (kind === 'none' ? 0 : SEASON_KINDS.indexOf(kind) + 1);

/** The config as the SEASON shader takes it. */
export function seasonUniforms(config: SeasonConfig) {
  const flat = (colors: RGB[], n: number) => {
    const out = new Float32Array(n * 3);
    colors.slice(0, n).forEach((c, i) => out.set(c, i * 3));
    return out;
  };
  const { grade, light, sky, water, green, haze } = config;
  return {
    u_grade: [grade.saturation, grade.contrast],
    u_gradeMul: grade.multiply,
    u_gradeAdd: grade.add,
    u_light: [...light.color, light.amount],
    u_sky: [...sky.color, sky.amount],
    u_skyLift: [sky.base, sky.slope],
    u_water: [...water.color, water.amount],
    u_green: [green.hue / 360, green.amount, green.saturation, green.value],
    u_palette: flat(config.palette, MAX_PALETTE),
    u_share: config.share,
    u_haze: [...haze.color, haze.near],
    u_hazeFar: haze.far,
    u_fallColors: flat(config.fall.colors, MAX_FALL_COLORS),
  };
}

/** A CSS filter that hints at the season over the live camera; the photo itself gets the real thing. */
export const SEASON_HINT: Record<SeasonKind, string> = {
  spring: 'brightness(1.06) saturate(0.9) sepia(0.12) hue-rotate(-12deg) contrast(0.94)',
  summer: 'saturate(1.35) contrast(1.08) brightness(1.03)',
  autumn: 'sepia(0.35) saturate(1.4) hue-rotate(-14deg) contrast(1.04)',
  winter: 'saturate(0.45) brightness(1.08) contrast(0.95) hue-rotate(8deg)',
};
