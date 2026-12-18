// The complete, serialisable description of what was done to a photo.

import { NO_SEASON, type Season } from './season';
import { NO_SKY, type Sky } from './sky';
export type { Season } from './season';
export type { Sky } from './sky';

export type ParamGroup =
  | 'skin'
  | 'features'
  | 'makeup'
  | 'shape'
  | 'light'
  | 'color'
  | 'look'
  | 'effects'
  | 'hsl';

interface ParamDef {
  label: string;
  group: ParamGroup;
  min: number;
  max: number;
  def: number;
}

const p = (group: ParamGroup, label: string, min = 0, max = 100, def = 0): ParamDef => ({
  label,
  group,
  min,
  max,
  def,
});

const BASE_PARAMS = {
  smooth: p('skin', 'Làm mịn da'),
  texture: p('skin', 'Giữ kết cấu da', 0, 100, 70),
  blemish: p('skin', 'Xóa mụn, vết thâm'),
  evenTone: p('skin', 'Đều màu da'),
  shine: p('skin', 'Giảm bóng dầu'),
  whiten: p('skin', 'Sáng da'),
  skinWarm: p('skin', 'Tông da lạnh / ấm', -100),

  darkCircle: p('features', 'Giảm quầng thâm mắt'),
  eyeBright: p('features', 'Sáng mắt'),
  eyeClarity: p('features', 'Nét mắt'),
  teeth: p('features', 'Trắng răng'),

  // Each of these has its colour in `Edit.makeup`.
  lips: p('makeup', 'Độ đậm son'),
  blush: p('makeup', 'Độ đậm má hồng'),
  eyeShadow: p('makeup', 'Độ đậm phấn mắt'),
  brows: p('makeup', 'Đậm chân mày'),
  lens: p('makeup', 'Độ rõ lens'),
  hairColor: p('makeup', 'Độ đậm màu nhuộm'),

  faceSlim: p('shape', 'Thon mặt'),
  jaw: p('shape', 'Gọt hàm V-line'),
  chin: p('shape', 'Cằm ngắn / dài', -100),
  eyeSize: p('shape', 'Mắt to'),
  noseSlim: p('shape', 'Thon mũi'),
  smile: p('shape', 'Nâng khóe môi'),

  exposure: p('light', 'Phơi sáng', -100),
  contrast: p('light', 'Tương phản', -100),
  highlights: p('light', 'Vùng sáng', -100),
  shadows: p('light', 'Vùng tối', -100),
  whites: p('light', 'Điểm trắng', -100),
  blacks: p('light', 'Điểm đen', -100),

  temp: p('color', 'Nhiệt độ màu', -100),
  tint: p('color', 'Sắc độ', -100),
  vibrance: p('color', 'Độ tươi', -100),
  saturation: p('color', 'Bão hòa', -100),

  // How far the colours move towards the reference photo in `Edit.look`.
  lookAmount: p('look', 'Mức độ giống ảnh mẫu', 0, 100, 75),

  clarity: p('effects', 'Độ rõ', -100),
  sharpen: p('effects', 'Độ nét'),
  fade: p('effects', 'Phai màu'),
  vignette: p('effects', 'Tối góc / sáng góc', -100),
  grain: p('effects', 'Hạt film'),
  shadowHue: p('effects', 'Màu vùng tối', 0, 360, 220),
  shadowTint: p('effects', 'Đậm vùng tối'),
  highHue: p('effects', 'Màu vùng sáng', 0, 360, 40),
  highTint: p('effects', 'Đậm vùng sáng'),
};

export const HSL_COLORS = [
  { id: 'red', label: 'Đỏ', hue: 0 },
  { id: 'orange', label: 'Cam', hue: 30 },
  { id: 'yellow', label: 'Vàng', hue: 60 },
  { id: 'green', label: 'Lục', hue: 120 },
  { id: 'aqua', label: 'Lơ', hue: 180 },
  { id: 'blue', label: 'Lam', hue: 240 },
  { id: 'purple', label: 'Tím', hue: 280 },
  { id: 'magenta', label: 'Hồng', hue: 320 },
] as const;

export type HslColor = (typeof HSL_COLORS)[number]['id'];
export type HslKey = `${HslColor}${'Hue' | 'Sat' | 'Lum'}`;
export type ParamKey = keyof typeof BASE_PARAMS | HslKey;
export type Params = Record<ParamKey, number>;

const hslParams = Object.fromEntries(
  HSL_COLORS.flatMap(({ id }) => [
    [`${id}Hue`, p('hsl', 'Sắc màu', -100)],
    [`${id}Sat`, p('hsl', 'Bão hòa', -100)],
    [`${id}Lum`, p('hsl', 'Độ sáng', -100)],
  ]),
) as Record<HslKey, ParamDef>;

export const PARAMS: Record<ParamKey, ParamDef> = { ...BASE_PARAMS, ...hslParams };
export const PARAM_KEYS = Object.keys(PARAMS) as ParamKey[];
export const keysOf = (...groups: ParamGroup[]) =>
  PARAM_KEYS.filter((k) => groups.includes(PARAMS[k].group));

export const PORTRAIT_GROUPS: ParamGroup[] = ['skin', 'features', 'makeup', 'shape'];
/** Drawn in the retouching pass, before faces are reshaped. */
export const RETOUCH_GROUPS: ParamGroup[] = ['skin', 'features', 'makeup'];
export const COLOR_GROUPS: ParamGroup[] = ['light', 'color', 'effects', 'hsl'];

export const DEFAULT_PARAMS = Object.fromEntries(
  PARAM_KEYS.map((k) => [k, PARAMS[k].def]),
) as Params;

export type Point = [number, number];
export const LINEAR_CURVE: Point[] = [
  [0, 0],
  [1, 1],
];

export type BackgroundMode = 'none' | 'blur' | 'color' | 'image' | 'transparent';
export interface Background {
  mode: BackgroundMode;
  blur: number;
  color: string;
  imageId: string | null;
}

/** Rectangle is normalised to the photo after quarter turns and straightening. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
  turns: number;
  angle: number;
  flipH: boolean;
  flipV: boolean;
  /** Locked width / height ratio in pixels, or null when free. */
  aspect: number | null;
}

export const LIP_STYLES = ['natural', 'matte', 'gloss', 'ombre', 'liner', 'full'] as const;
export const BROW_STYLES = ['natural', 'straight', 'arched', 'sharp', 'thick', 'thin'] as const;
export const LENS_STYLES = ['natural', 'ring', 'glow', 'blend'] as const;
export type LipStyle = (typeof LIP_STYLES)[number];
export type BrowStyle = (typeof BROW_STYLES)[number];
export type LensStyle = (typeof LENS_STYLES)[number];

/** Hex colours and styles; how strongly each shows is the matching parameter in the `makeup` group. */
export interface Makeup {
  lip: string;
  blush: string;
  shadow: string;
  lens: string;
  hair: string;
  brow: string;
  lipStyle: LipStyle;
  browStyle: BrowStyle;
  lensStyle: LensStyle;
}
export const DEFAULT_MAKEUP: Makeup = {
  lip: '#c73347',
  blush: '#d96166',
  shadow: '#7a5240',
  lens: '#3f78b5',
  hair: '#6b3f26',
  brow: '#35261d',
  lipStyle: 'natural',
  browStyle: 'natural',
  lensStyle: 'natural',
};

/**
 * One touch of the healing brush: overlapping discs, each covered with the disc at (sx, sy).
 * Everything is in units of the photo's long side.
 */
export interface Heal {
  r: number;
  dabs: { x: number; y: number; sx: number; sy: number }[];
}

/**
 * The colours of a reference photo, cloned onto this one: brightness and the two colour
 * axes (blue - luma, red - luma) are shifted and stretched from this photo's own average
 * and spread to the reference's. `from`, `scale` and `to` are in that order of axes.
 */
export interface Look {
  name: string;
  from: number[];
  scale: number[];
  to: number[];
  /** The reference's main colours as hex, to show what was cloned. */
  swatches: string[];
}

/** The colour settings an area can have of its own, added to those of the whole photo. */
export const LOCAL_KEYS = [
  'exposure', 'contrast', 'highlights',
  'shadows', 'temp', 'tint',
  'saturation', 'clarity', 'sharpen',
] as const satisfies readonly ParamKey[];
export type LocalKey = (typeof LOCAL_KEYS)[number];
export type LocalParams = Record<LocalKey, number>;

/** In the order of `u_kind` in the REGION shader. */
export const REGION_KINDS = ['brush', 'linear', 'radial', 'person', 'background', 'skin', 'hair', 'clothes', 'sky', 'scene'] as const;
export type RegionKind = (typeof REGION_KINDS)[number];

/** One pull of the area brush. */
export interface Stroke {
  r: number;
  erase: boolean;
  points: Point[];
}

/** Part of the photo with colour settings of its own. Places are in units of the photo's long side. */
export interface Region {
  id: string;
  kind: RegionKind;
  off: boolean;
  invert: boolean;
  /** Softness of the edge of strokes and round areas, 0..100. */
  feather: number;
  /** Linear: where it is at full strength and where it ends. Radial: centre and the two radii. */
  a: Point;
  b: Point;
  /** Of the first radius, in radians. */
  angle: number;
  /** Limits an area the AI found to the person here. */
  who: Point | null;
  /** Painted on top of any kind of area, to add to it or take away. */
  strokes: Stroke[];
  params: LocalParams;
}

/** What differs for one person in a group photo; everything else follows the photo's settings. */
export interface PersonEdit {
  /** Their nose, which tells who it is. */
  at: Point;
  params: Partial<Params>;
  makeup: Partial<Makeup>;
}

export interface Edit {
  params: Params;
  look: Look | null;
  curve: Point[];
  bg: Background;
  crop: Crop;
  makeup: Makeup;
  heals: Heal[];
  regions: Region[];
  people: PersonEdit[];
  sky: Sky;
  season: Season;
}

export const DEFAULT_CROP: Crop = {
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  turns: 0,
  angle: 0,
  flipH: false,
  flipV: false,
  aspect: null,
};

export const DEFAULT_EDIT: Edit = {
  params: DEFAULT_PARAMS,
  look: null,
  curve: LINEAR_CURVE,
  bg: { mode: 'none', blur: 50, color: '#d9d4cc', imageId: null },
  crop: DEFAULT_CROP,
  makeup: DEFAULT_MAKEUP,
  heals: [],
  regions: [],
  people: [],
  sky: NO_SKY,
  season: NO_SEASON,
};

/** Fills in what an edit saved by an older version does not have yet. */
export const upgradeEdit = (edit: Edit): Edit => ({
  ...DEFAULT_EDIT,
  ...edit,
  params: { ...DEFAULT_PARAMS, ...edit.params },
  makeup: { ...DEFAULT_MAKEUP, ...edit.makeup },
  sky: { ...NO_SKY, ...edit.sky },
  season: { ...NO_SEASON, ...edit.season },
});

/** True when the edit needs face landmarks or segmentation to render correctly. */
export const needsAnalysis = ({ params, bg, regions, people, sky, season }: Edit) =>
  bg.mode !== 'none' ||
  (sky ?? NO_SKY).kind !== 'none' ||
  (season ?? NO_SEASON).kind !== 'none' ||
  people.length > 0 ||
  regions.some((r) => !['brush', 'linear', 'radial'].includes(r.kind)) ||
  keysOf(...PORTRAIT_GROUPS).some((k) => k !== 'texture' && params[k] !== 0);

export const isEdited = (edit: Edit) => JSON.stringify(edit) !== JSON.stringify(DEFAULT_EDIT);

export function resetGroups(params: Params, groups: ParamGroup[]): Params {
  const next = { ...params };
  for (const k of keysOf(...groups)) next[k] = PARAMS[k].def;
  return next;
}
