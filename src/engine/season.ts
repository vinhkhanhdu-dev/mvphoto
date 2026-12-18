// The four seasons: the photo's trees, sky and light turned to spring, summer, autumn or winter.
// Drawn by the SEASON shader on the photo's own pixels; people are left as they are. No DOM, no WebGL.

export const SEASONS = {
  spring: { label: 'Xuân', fall: 'Cánh hoa rơi', note: 'Cây trổ hoa anh đào hồng, nắng dịu, tông pastel.', colors: ['#f7c6d6', '#e98fb0', '#b8e08a'] },
  summer: { label: 'Hạ', fall: 'Nắng lóe', note: 'Lá xanh đậm, trời xanh trong, nắng vàng rực.', colors: ['#2f8f3a', '#2f7fd8', '#ffd25a'] },
  autumn: { label: 'Thu', fall: 'Lá rơi', note: 'Lá chuyển vàng, cam, đỏ, ánh chiều ấm.', colors: ['#e8b23a', '#e0761f', '#b8321e'] },
  winter: { label: 'Đông', fall: 'Tuyết rơi', note: 'Cây phủ tuyết, trời xám bạc, tông lạnh.', colors: ['#f2f6fb', '#a9bfd6', '#5f7a96'] },
} as const;
export type SeasonKind = keyof typeof SEASONS;
export const SEASON_KINDS = Object.keys(SEASONS) as SeasonKind[];

export interface Season {
  kind: 'none' | SeasonKind;
  /** How far the photo turns, 0..100. */
  amount: number;
  /** How much falls through the air (petals, leaves, snow) or, in summer, how strong the sun is, 0..100. */
  fall: number;
  /** Which of the many ways the blossom, leaves and snow can lie. */
  seed: number;
}
export const NO_SEASON: Season = { kind: 'none', amount: 85, fall: 45, seed: 0 };

/** In the order of `u_kind` in the SEASON shader. */
export const seasonIndex = (kind: Season['kind']) => (kind === 'none' ? 0 : SEASON_KINDS.indexOf(kind) + 1);

/** A CSS filter that hints at the season over the live camera; the photo itself gets the real thing. */
export const SEASON_HINT: Record<SeasonKind, string> = {
  spring: 'brightness(1.06) saturate(0.9) sepia(0.12) hue-rotate(-12deg) contrast(0.94)',
  summer: 'saturate(1.35) contrast(1.08) brightness(1.03)',
  autumn: 'sepia(0.35) saturate(1.4) hue-rotate(-14deg) contrast(1.04)',
  winter: 'saturate(0.45) brightness(1.08) contrast(0.95) hue-rotate(8deg)',
};
