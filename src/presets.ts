import {
  COLOR_GROUPS,
  LINEAR_CURVE,
  PORTRAIT_GROUPS,
  resetGroups,
  type Edit,
  type Params,
  type Point,
} from './engine/edit';

export interface Preset {
  id: string;
  name: string;
  kind: 'portrait' | 'color' | 'full';
  params: Partial<Params>;
  curve?: Point[];
}

const portrait = (id: string, name: string, params: Partial<Params>): Preset => ({
  id,
  name,
  kind: 'portrait',
  params,
});
const color = (id: string, name: string, params: Partial<Params>, curve?: Point[]): Preset => ({
  id,
  name,
  kind: 'color',
  params,
  curve,
});

export const PORTRAIT_PRESETS: Preset[] = [
  portrait('p-none', 'Không retouch', {}),
  portrait('p-natural', 'Tự nhiên', {
    smooth: 35, texture: 85, blemish: 60, evenTone: 25, shine: 25, darkCircle: 35, eyeBright: 12, teeth: 25,
  }),
  portrait('p-wedding', 'Cô dâu', {
    smooth: 55, texture: 75, blemish: 80, evenTone: 45, shine: 40, whiten: 25, darkCircle: 55,
    eyeBright: 25, eyeClarity: 25, teeth: 45, lips: 25, blush: 25, faceSlim: 25, jaw: 20, eyeSize: 12,
  }),
  portrait('p-id', 'Ảnh thẻ, doanh nhân', {
    smooth: 40, texture: 80, blemish: 75, evenTone: 40, shine: 60, whiten: 10, darkCircle: 45, eyeClarity: 20, teeth: 30,
  }),
  portrait('p-beauty', 'Beauty', {
    smooth: 70, texture: 60, blemish: 90, evenTone: 60, shine: 45, whiten: 30, darkCircle: 70,
    eyeBright: 35, eyeClarity: 40, teeth: 55, lips: 40, blush: 35, faceSlim: 40, jaw: 35, eyeSize: 22, noseSlim: 25,
  }),
];

export const COLOR_PRESETS: Preset[] = [
  color('c-none', 'Gốc', {}),
  color('c-clean', 'Trong trẻo', {
    exposure: 10, highlights: -20, shadows: 25, vibrance: 15, temp: -5, orangeLum: 12, greenSat: -15,
  }),
  color('c-korea', 'Hàn Quốc', {
    exposure: 14, contrast: -12, shadows: 30, temp: -8, tint: 5, saturation: -8, fade: 12, orangeLum: 18, orangeSat: -12, blueHue: -12,
  }),
  color('c-warm', 'Nắng chiều', {
    temp: 24, contrast: 10, highlights: -20, vibrance: 18, highHue: 38, highTint: 25, shadowHue: 18, shadowTint: 10,
  }),
  color('c-film', 'Film cổ điển', {
    fade: 32, contrast: 8, saturation: -14, grain: 28, shadowHue: 165, shadowTint: 20, highHue: 42, highTint: 18, greenHue: 14,
  }, [[0, 0.04], [0.25, 0.23], [0.75, 0.79], [1, 0.97]]),
  color('c-teal', 'Teal & Orange', {
    contrast: 18, shadowHue: 190, shadowTint: 38, highHue: 32, highTint: 25, blueHue: -30, aquaSat: 20, orangeSat: 12, vignette: -18,
  }),
  color('c-moody', 'Trầm', {
    exposure: -12, contrast: 22, highlights: -30, saturation: -18, clarity: 22, vignette: -35, greenSat: -35, yellowHue: -15,
  }),
  color('c-food', 'Sản phẩm', {
    exposure: 8, contrast: 12, whites: 15, vibrance: 28, clarity: 18, sharpen: 30,
  }),
  color('c-bw', 'Đen trắng', {
    saturation: -100, contrast: 24, clarity: 15, grain: 15,
  }),
  color('c-bwsoft', 'Đen trắng mềm', {
    saturation: -100, exposure: 8, contrast: -8, fade: 25, shadowHue: 30, shadowTint: 8,
  }),
];

export function applyPreset(edit: Edit, preset: Preset): Edit {
  const groups = [
    ...(preset.kind !== 'color' ? PORTRAIT_GROUPS : []),
    ...(preset.kind !== 'portrait' ? COLOR_GROUPS : []),
  ];
  return {
    ...edit,
    params: { ...resetGroups(edit.params, groups), ...preset.params },
    curve: preset.kind === 'portrait' ? edit.curve : (preset.curve ?? LINEAR_CURVE),
  };
}

const STORAGE_KEY = 'editphoto.presets';

export function loadUserPresets(): Preset[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? (value as Preset[]) : [];
  } catch {
    return [];
  }
}

export const saveUserPresets = (presets: Preset[]) =>
  localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
