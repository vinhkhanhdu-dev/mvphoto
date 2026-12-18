// Texture row 0 is the top of the photo, so v_uv has its origin at the top-left everywhere
// except the final pass, which flips once for the canvas.
import { LIP_REACH } from './landmarks';
import { HEAL_RING, MAX_WARPS } from './math';
import { MAX_FACES, MAX_REGIONS, STROKE_POINTS } from './regions';

export const VERTEX = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float luma(vec3 c) { return dot(c, LUMA); }
`;

const NOISE = `
// On whole numbers: with fractions, rounding gave neighbouring cells different values for the
// corner they share, and the clouds broke along the cells.
float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(p)) * uvec2(1597334677u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334677u;
  return float((n ^ (n >> 16)) & 0xffffu) / 65535.0;
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return v;
}
`;

const HSV = `
vec3 rgb2hsv(vec3 c) {
  vec4 p = mix(vec4(c.bg, -1.0, 2.0 / 3.0), vec4(c.gb, 0.0, -1.0 / 3.0), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-6)), d / (q.x + 1e-6), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
`;

/** Tells whose a place is: that of the nearest face, where a body reaches down further than up. */
const OWNER = `
uniform vec3 u_faces[${MAX_FACES}]; // nose.xy and width, in units of the long side
uniform int u_faceCount, u_who;     // u_who -1: everybody
float faceDistance(vec2 p, vec3 f) {
  vec2 d = (p - f.xy) / f.z;
  return length(vec2(d.x, d.y > 0.0 ? d.y * 0.45 : d.y));
}
float owned(vec2 p) {
  if (u_who < 0) return 1.0;
  float mine = faceDistance(p, u_faces[u_who]), other = 1e3;
  for (int i = 0; i < u_faceCount; i++) if (i != u_who) other = min(other, faceDistance(p, u_faces[i]));
  return smoothstep(-0.06, 0.06, other - mine);
}
`;

// Mask textures:
//   u_maskA  r skin   g under-eye  b inside of mouth  a eyes
//   u_maskB  r lips   g cheeks     b person           a depth in the lips
//   u_maskC  r iris   g eyelids    b eyebrows         a hair
//   u_shapes r styled eyebrows   g radius in the iris   b eyebrows to clear away, and eyes

/** How much brighter and redder the rim of a blemish is than the rim of the skin covering it. */
export const HEAL_RIM = `${HEAD}
uniform sampler2D u_img;
uniform vec2 u_size, u_centre, u_shift; // pixels
uniform float u_radius;
void main() {
  float a = floor(gl_FragCoord.x) * ${((2 * Math.PI) / HEAL_RING).toFixed(8)};
  vec2 p = u_centre + u_radius * vec2(cos(a), sin(a));
  vec3 sum = vec3(0.0);
  // Averaged over a small neighbourhood so single pores and noise do not streak inwards.
  for (int i = 0; i < 9; i++) {
    vec2 q = p + vec2(float(i % 3) - 1.0, float(i / 3) - 1.0) * max(u_radius * 0.08, 0.5);
    sum += texture(u_img, q / u_size).rgb - texture(u_img, (q + u_shift) / u_size).rgb;
  }
  o = vec4(sum / 9.0, 1.0);
}`;

/**
 * Covers a disc with skin from elsewhere. The rim differences are spread over the disc with the
 * Poisson kernel, the exact solution of seamless cloning on a disc.
 */
export const HEAL = `${HEAD}
uniform sampler2D u_img, u_rim;
uniform vec2 u_size, u_origin, u_centre, u_shift; // pixels
uniform float u_radius;
uniform float u_weight[${HEAL_RING}];
void main() {
  vec2 p = u_origin + gl_FragCoord.xy;
  vec3 old = texture(u_img, p / u_size).rgb;
  vec2 d = (p - u_centre) / u_radius;
  float rho = length(d);
  if (rho >= 1.0) { o = vec4(old, 1.0); return; }
  vec2 k = d * min(1.0, 0.85 / max(rho, 1e-4)); // wider than the gaps between rim samples
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < ${HEAL_RING}; i++) {
    float a = float(i) * ${((2 * Math.PI) / HEAL_RING).toFixed(8)};
    vec2 e = vec2(cos(a), sin(a)) - k;
    float w = max(u_weight[i], 0.0001) / dot(e, e);
    sum += texelFetch(u_rim, ivec2(i, 0), 0).rgb * w;
    total += w;
  }
  vec3 healed = texture(u_img, (p + u_shift) / u_size).rgb + sum / total;
  o = vec4(mix(clamp(healed, 0.0, 1.0), old, smoothstep(0.82, 1.0, rho)), 1.0);
}`;

/** One direction of a Gaussian that can respect tonal edges and stay inside a mask. */
export const BLUR = `${HEAD}
uniform sampler2D u_img, u_mask;
uniform vec2 u_step;
uniform float u_range;      // 0 = plain Gaussian
uniform vec4 u_channel;     // which channel of the mask to follow
uniform float u_maskBias;   // mask weight is dot(mask, channel) * scale + bias
uniform float u_maskScale;
void main() {
  vec4 centre = texture(u_img, v_uv);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = -16; i <= 16; i++) {
    float t = float(i) / 16.0;
    vec2 uv = v_uv + u_step * float(i);
    vec3 s = texture(u_img, uv).rgb;
    float w = exp(-4.5 * t * t);
    w *= max(dot(texture(u_mask, uv), u_channel) * u_maskScale + u_maskBias, 0.0005);
    if (u_range > 0.0) {
      float d = luma(s - centre.rgb);
      w *= exp(-d * d / (2.0 * u_range * u_range));
    }
    sum += s * w;
    total += w;
  }
  o = vec4(sum / total, 1.0);
}`;

/** Frequency separation retouching: fine = pores, mid = blotches, broad = face shading. */
export const RETOUCH = `${HEAD}${OWNER}
uniform vec2 u_aspect;
uniform sampler2D u_img, u_fine, u_mid, u_broad, u_maskA, u_maskB;
uniform vec2 u_eyeStep;
uniform float u_smooth, u_texture, u_blemish, u_evenTone, u_shine, u_whiten, u_skinWarm;
uniform float u_darkCircle, u_eyeBright, u_eyeClarity, u_teeth;
uniform sampler2D u_maskC, u_shapes, u_bare;
uniform int u_lipStyle, u_browStyle, u_lensStyle; // in the order of the lists in edit.ts
uniform float u_lips, u_blush, u_eyeShadow, u_brows, u_lens, u_hairColor;
uniform vec3 u_lipColor, u_blushColor, u_shadowColor, u_lensColor, u_hairTint, u_browColor;

/** The colour at a given brightness, as a dye would leave it. */
vec3 dye(vec3 colour, float l) {
  float k = l / max(luma(colour), 0.08);
  // A dark dye on a light base stays dark: it may not glow far past its own colour.
  vec3 d = colour * min(k, 1.0 + 0.6 * smoothstep(1.0, 3.0, k));
  return d + max(l - luma(d), 0.0) * 0.3;
}

vec3 softLight(vec3 a, vec3 b) {
  return mix(2.0 * a * b + a * a * (1.0 - 2.0 * b),
             2.0 * a * (1.0 - b) + sqrt(max(a, 0.0)) * (2.0 * b - 1.0), step(0.5, b));
}

void main() {
  float mine = owned(v_uv * u_aspect);
  if (mine < 0.004) discard;
  vec3 src = texture(u_img, v_uv).rgb;
  vec4 a = texture(u_maskA, v_uv);
  vec4 b = texture(u_maskB, v_uv);
  vec3 col = src;

  if (a.r > 0.004 || a.g > 0.004) {
    vec3 s = texture(u_fine, v_uv).rgb;
    vec3 m = texture(u_mid, v_uv).rgb;
    vec3 broad = texture(u_broad, v_uv).rgb;
    vec3 fine = src - s;

    vec3 base = m + (s - m) * (1.0 - 0.92 * u_smooth);
    vec3 detail = fine * mix(1.0, u_texture, u_smooth);

    // A blemish is darker or redder than the skin around it.
    float dark = luma(m) - luma(src);
    float red = (src.r - src.g) - (m.r - m.g);
    float spot = smoothstep(0.012, 0.06, max(dark, red * 1.2)) * u_blemish;
    base = mix(base, m, spot);
    detail *= 1.0 - 0.85 * spot;

    vec3 chromaTarget = broad - luma(broad);
    vec3 chroma = base - luma(base);
    base += (chromaTarget - chroma) * u_evenTone * 0.7;
    base += (luma(broad) - luma(base)) * u_evenTone * 0.18;

    float glare = max(luma(base) - luma(broad) - 0.05, 0.0);
    base -= glare * 0.75 * u_shine;
    base += chromaTarget * smoothstep(0.0, 0.2, glare) * 0.35 * u_shine;

    vec3 skin = clamp(base + detail, 0.0, 1.0);
    skin = 1.0 - pow(1.0 - skin, vec3(1.0 + 0.55 * u_whiten));
    skin = mix(skin, vec3(luma(skin)), 0.12 * u_whiten);
    skin += vec3(0.035, 0.004, -0.04) * u_skinWarm * smoothstep(0.0, 0.3, luma(skin));
    col = mix(col, skin, a.r);

    float lift = max(luma(broad) - luma(m), 0.0);
    vec3 under = col + lift * 0.75 + 0.015;
    under += (chromaTarget - (under - luma(under))) * 0.5;
    col = mix(col, under, a.g * u_darkCircle);
  }

  if (a.a > 0.004) {
    vec3 around = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float t = float(i) * 0.785398;
      around += texture(u_img, v_uv + vec2(cos(t), sin(t)) * u_eyeStep).rgb;
    }
    vec3 eye = col + (src - around / 8.0) * 1.1 * u_eyeClarity;
    eye = 1.0 - pow(1.0 - clamp(eye, 0.0, 1.0), vec3(1.0 + 0.7 * u_eyeBright));
    col = mix(col, eye, a.a);
  }

  if (a.b > 0.004) {
    float l = luma(col);
    float hi = max(col.r, max(col.g, col.b));
    float sat = (hi - min(col.r, min(col.g, col.b))) / max(hi, 0.001);
    float tooth = smoothstep(0.22, 0.42, l) * (1.0 - smoothstep(0.38, 0.6, sat)) * a.b * u_teeth;
    vec3 white = mix(vec3(l), col, 0.35);
    white = 1.0 - pow(1.0 - clamp(white, 0.0, 1.0), vec3(1.25));
    col = mix(col, white, tooth);
  }

  vec4 c = texture(u_maskC, v_uv);
  col = clamp(col, 0.0, 1.0);

  // Lipstick is part stain, which keeps the texture, and part pigment, which gives dark
  // and pale shades their real colour.
  if (u_lips > 0.0 && b.a < 0.995) {
    float depth = b.a * ${LIP_REACH.toFixed(2)};
    float area = b.r;
    float cover = 0.9;
    vec3 base = col;
    vec3 ink = u_lipColor;
    float pigment = 0.45;
    vec3 even = texture(u_fine, v_uv).rgb;
    if (u_lipStyle == 1) { // matte: opaque, with the shine and most of the creases gone
      base = mix(col, even, 0.4);
      base *= 1.0 - 0.3 * smoothstep(0.4, 0.8, luma(base));
      pigment = 0.72;
      cover = 1.0;
    } else if (u_lipStyle == 3) { // ombre: full at the seam, gone by the outline
      cover = mix(1.0, 0.1, smoothstep(0.2, 0.95, depth));
    } else if (u_lipStyle == 4) { // liner: a darker line just inside the outline
      ink *= 1.0 - 0.68 * smoothstep(0.58, 0.84, depth);
      pigment = 0.6;
    } else if (u_lipStyle == 5) { // fuller: the colour goes a little past the outline
      area = max(area, (1.0 - smoothstep(1.08, 1.2, depth)) * (1.0 - a.b));
      base = mix(col, even, 0.3 * smoothstep(0.9, 1.05, depth));
      pigment = 0.62;
    }
    vec3 lip = mix(softLight(base, ink), ink * (0.42 + 0.95 * luma(base)), pigment);
    lip = mix(vec3(luma(lip)), lip, 1.1);
    if (u_lipStyle == 2) { // gloss: the light already on the lips, stronger, plus a wet band
      float shine = max(luma(src) - luma(even), 0.0) * 4.0 + smoothstep(0.35, 0.7, luma(even)) * 0.22;
      float band = exp(-pow((depth - 0.5) / 0.16, 2.0));
      lip = mix(vec3(luma(lip)), lip, 1.15) * 0.96;
      lip += (1.0 - lip) * clamp(shine * (0.5 + band), 0.0, 0.75);
    }
    col = mix(col, clamp(lip, 0.0, 1.0), area * u_lips * cover);
  }

  vec3 cheek = softLight(col, u_blushColor);
  col = mix(col, cheek, b.g * a.r * u_blush * 0.6);

  vec3 shadow = mix(softLight(col, u_shadowColor), col * mix(vec3(1.0), u_shadowColor * 1.25, 0.85), 0.5);
  col = mix(col, clamp(shadow, 0.0, 1.0), c.g * u_eyeShadow * 0.75);

  // Only the hairs are darkened, not the skin between them.
  vec3 shapes = texture(u_shapes, v_uv).rgb;
  if (u_brows > 0.0) {
    float hairs = 1.0 - smoothstep(0.25, 0.7, luma(col));
    float area = c.b * (0.35 + 0.65 * hairs);
    if (u_browStyle > 0) {
      // Another shape: cover the old one with the skin around it, then draw the new one.
      vec3 bare = texture(u_bare, v_uv).rgb;
      bare += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.03;
      area = clamp(shapes.r, 0.0, 1.0) * 0.92;
      col = mix(col, bare, smoothstep(0.0, 0.7, shapes.b) * (1.0 - shapes.g) * (1.0 - a.a) * min(1.0, u_brows * 1.8));
    }
    float own = u_browStyle > 0 ? 0.95 : 0.6; // on bare skin there are no hairs to darken
    vec3 drawn = mix(col * col * 0.85, u_browColor * (0.45 + 0.9 * luma(col)), own);
    col = mix(col, drawn, area * (u_browStyle > 0 ? min(1.0, u_brows * 1.4) : u_brows));
  }

  if (c.r > 0.004 && u_lens > 0.0) {
    float l = luma(col);
    // The iris pattern is kept as brightness; catchlights stay white.
    vec3 lens = dye(u_lensColor, pow(l, 0.8) * 1.25 + 0.03);
    lens = mix(lens, softLight(col, u_lensColor), 0.3);
    float glint = smoothstep(0.7, 0.92, l);
    float cover = 0.9;
    float r = shapes.g;
    if (u_lensStyle == 1) lens *= 1.0 - 0.8 * smoothstep(0.68, 0.95, r);             // dark rim
    if (u_lensStyle == 2) lens += (u_lensColor * 0.5 + 0.12) * (1.0 - smoothstep(0.45, 0.85, r)); // lit from within
    if (u_lensStyle == 3) cover *= smoothstep(0.42, 0.78, r);                       // own colour inside
    col = mix(col, clamp(lens, 0.0, 1.0), c.r * u_lens * (1.0 - glint) * cover);
  }

  if (c.a > 0.004 && u_hairColor > 0.0) {
    float l = luma(col);
    // Pale dyes lift dark hair, the way bleaching does, before the colour goes on.
    float lift = clamp(luma(u_hairTint) - 0.22, 0.0, 0.6);
    vec3 dyed = dye(u_hairTint, pow(l, 1.0 - 0.85 * lift) * (1.0 + 0.6 * lift));
    dyed = mix(dyed, softLight(col, u_hairTint), 0.2);
    col = mix(col, clamp(dyed, 0.0, 1.0), smoothstep(0.1, 0.9, c.a) * u_hairColor);
  }

  o = vec4(clamp(col, 0.0, 1.0), mine); // blended over what everybody gets
}`;

/** The area a region covers before anything is painted on it, in one channel of a mask. */
export const REGION = `${HEAD}${OWNER}
uniform sampler2D u_maskA, u_maskB, u_maskC, u_maskD;
uniform vec2 u_aspect, u_a, u_b;
uniform float u_angle, u_feather;
uniform int u_kind; // in the order of REGION_KINDS in edit.ts
uniform bool u_invert;
void main() {
  vec2 p = v_uv * u_aspect;
  float m = 0.0;
  if (u_kind == 1) {
    vec2 way = u_b - u_a;
    m = 1.0 - smoothstep(0.0, 1.0, dot(p - u_a, way) / max(dot(way, way), 1e-8));
  } else if (u_kind == 2) {
    vec2 d = p - u_a;
    float c = cos(u_angle), s = sin(u_angle);
    d = vec2(d.x * c + d.y * s, d.y * c - d.x * s) / max(u_b, 1e-4);
    m = 1.0 - smoothstep(1.0 - clamp(u_feather, 0.02, 1.0), 1.0, length(d));
  } else if (u_kind > 2) {
    float person = smoothstep(0.25, 0.95, texture(u_maskB, v_uv).b);
    float skin = texture(u_maskA, v_uv).r;
    float hair = smoothstep(0.1, 0.9, texture(u_maskC, v_uv).a);
    if (u_kind == 3) m = person;
    if (u_kind == 4) m = 1.0 - person;
    if (u_kind == 5) m = skin;
    if (u_kind == 6) m = hair;
    if (u_kind == 7) {
      m = person * (1.0 - smoothstep(0.1, 0.7, skin)) * (1.0 - smoothstep(0.1, 0.7, hair));
      // Eyes, brows and lips are not skin either.
      for (int i = 0; i < u_faceCount; i++) {
        vec2 d = (p - u_faces[i].xy) / u_faces[i].z;
        m *= smoothstep(0.5, 0.62, length(d * vec2(1.0, 0.8)));
      }
    }
    float sky = smoothstep(0.2, 0.8, texture(u_maskD, v_uv).r);
    if (u_kind == 8) m = sky;
    if (u_kind == 9) m = (1.0 - person) * (1.0 - sky); // the land, the buildings, the room
    if (u_kind != 4 && u_kind < 8) m *= owned(p);
  }
  o = vec4(u_invert ? 1.0 - m : m);
}`;

/**
 * Puts another sky where the photo's own is: one drawn here from a gradient and clouds of
 * noise, or a picture. Everything is measured in shares of the frame, so an export of any size
 * gets the clouds of the preview.
 */
export const SKY = `${HEAD}${NOISE}
uniform sampler2D u_img, u_maskD, u_skyImage;
uniform vec2 u_aspect, u_fit;
uniform float u_amount, u_shift, u_reach, u_clouds, u_scale;
uniform bool u_useImage;
uniform vec3 u_top, u_horizon, u_cloud, u_shade;
void main() {
  vec4 old = texture(u_img, v_uv);
  float m = smoothstep(0.2, 0.8, texture(u_maskD, v_uv).r) * u_amount;
  if (m <= 0.0) { o = old; return; }
  float y = clamp(v_uv.y / max(u_reach, 0.05), 0.0, 1.0); // 0 overhead, 1 at the horizon
  vec3 sky;
  if (u_useImage) {
    sky = texture(u_skyImage, vec2(0.5 + (v_uv.x - 0.5) * u_fit.x + u_shift * (1.0 - u_fit.x) * 0.5, y * u_fit.y)).rgb;
  } else {
    sky = mix(u_top, u_horizon, pow(y, 0.75));
    float wide = u_aspect.x / max(u_aspect.y * u_reach, 0.05);
    // Clouds near the horizon are further away: smaller and closer together.
    vec2 q = vec2((v_uv.x - 0.5) * wide * (1.0 + 1.6 * y) + u_shift * 3.0, y * (1.0 + 2.2 * y) * 1.6) * u_scale;
    float edge = mix(0.72, 0.32, u_clouds);
    float cover = smoothstep(edge, edge + 0.22, fbm(q));
    float under = smoothstep(edge, edge + 0.4, fbm(q + vec2(0.0, 0.35)));
    vec3 cloud = mix(mix(u_cloud, u_shade, under * 0.8), u_horizon, y * 0.5);
    sky = mix(sky, cloud, cover * (1.0 - 0.35 * y));
  }
  o = vec4(mix(old.rgb, sky, m), old.a);
}`;

/**
 * The photo turned to another season. Leaves and grass are found by their colour, away from
 * people and the sky, and coloured tree by tree; the light of the season falls from the sun's
 * side and lies on the water too. Petals, leaves or snow fall in three layers: far ones small
 * and sharp, near ones large and out of focus, as through a lens.
 */
export const SEASON = `${HEAD}${NOISE}${HSV}
uniform sampler2D u_img, u_keep, u_maskD;
uniform vec2 u_aspect;
uniform int u_kind; // 1 spring, 2 summer, 3 autumn, 4 winter
uniform float u_amount, u_fall, u_seed;
// From the season's config (season.ts, seasonUniforms).
uniform vec2 u_grade, u_skyLift;          // saturation, contrast; sky brightness base, slope
uniform vec3 u_gradeMul, u_gradeAdd;
uniform vec4 u_light, u_sky, u_water;     // colour, amount
uniform vec4 u_green;                     // hue 0..1, how far, saturation, value
uniform vec4 u_haze;                      // colour, amount near
uniform float u_share, u_hazeFar;
uniform vec3 u_palette[6], u_fallColors[4];

vec3 grade(vec3 c, float sat, vec3 mul, vec3 add, float con) {
  c = mix(vec3(luma(c)), c, sat);
  return max(((c - 0.5) * con + 0.5) * mul + add, 0.0);
}
vec2 turn(vec2 v, float a) {
  float s = sin(a), k = cos(a);
  return vec2(k * v.x - s * v.y, s * v.x + k * v.y);
}
// Which tree a place belongs to: wobbly cells about 1 / cells of the long side, a number for each.
float tree(vec2 p, float cells) {
  p += (vec2(noise(p * 40.0), noise(p * 40.0 + 7.0)) - 0.5) * 0.6 / cells;
  vec2 g = p * cells, id = floor(g), f = fract(g);
  float near = 9.0, pick = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 k = id + vec2(i, j);
      vec2 d = vec2(i, j) + vec2(hash(k + 11.0), hash(k + 23.0)) - f;
      float e = dot(d, d);
      if (e < near) { near = e; pick = hash(k + 37.0); }
    }
  }
  return pick;
}

// One falling piece in some of the cells of a grid \`cells\` across the long side.
// shape 0 snowflake, 1 petal, 2 leaf. Returns how much covers this place, a number for its
// colour, and how lit it is there.
vec3 piece(vec2 p, float cells, float size, float share, int shape, float blur, float salt) {
  vec2 g = p * cells, id = floor(g), f = fract(g);
  vec3 best = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 k = id + vec2(i, j) + vec2(salt, salt * 3.0);
      if (hash(k) > share) continue;
      float r = size * (0.55 + 0.9 * hash(k + 307.0));
      vec2 q = turn(vec2(i, j) + vec2(hash(k + 101.0), hash(k + 211.0)) - f, hash(k + 401.0) * 6.2832) / r;
      float soft = 0.08 + blur, a, light = 1.0;
      if (shape == 0) {
        a = 1.0 - smoothstep(1.0 - soft * 1.6, 1.0, length(q));
      } else if (shape == 1) {
        // A cherry petal: a rounded oval with a notch at its tip, pale at the base.
        q.y *= 1.5;
        a = (1.0 - smoothstep(1.0 - soft, 1.0, length(q))) * smoothstep(0.3 - soft * 0.5, 0.45, length(q - vec2(0.0, 1.05)));
        light = 0.82 + 0.3 * smoothstep(1.0, -1.0, q.y);
      } else {
        // A leaf: pointed at both ends, with a darker middle vein.
        float w = (1.0 - q.y * q.y) * 0.46;
        a = (1.0 - smoothstep(w * (1.0 - soft * 2.0) - 0.01, w + 0.01, abs(q.x))) * (1.0 - smoothstep(1.0 - soft, 1.0, abs(q.y)));
        light = (0.78 + 0.32 * smoothstep(-0.4, 0.4, q.x)) * mix(0.72, 1.0, smoothstep(0.03, 0.09, abs(q.x)));
      }
      if (a > best.x) best = vec3(a, hash(k + 503.0), light);
    }
  }
  return best;
}

vec3 falling(vec3 r, vec2 p, float fall, float salt) {
  // Far, middle and near layers: more and smaller far off, few and soft close by.
  float cells[3] = float[3](34.0, 15.0, 6.0);
  float sizes[3] = float[3](0.13, 0.17, 0.26);
  float shares[3] = float[3](0.42, 0.26, 0.09);
  float blurs[3] = float[3](0.05, 0.14, 0.55);
  float alphas[3] = float[3](0.75, 0.92, 0.7);
  int shape = u_kind == 4 ? 0 : u_kind == 1 ? 1 : 2;
  for (int l = 0; l < 3; l++) {
    vec3 h = piece(p, cells[l], sizes[l], shares[l] * fall, shape, blurs[l], salt + float(l) * 50.0);
    if (h.x <= 0.0) continue;
    vec3 c;
    if (shape == 0) c = u_fallColors[0];
    else if (shape == 1) c = mix(u_fallColors[0], u_fallColors[1], h.y) * h.z;
    else c = (h.y < 0.3 ? u_fallColors[0] : h.y < 0.6 ? u_fallColors[1] : h.y < 0.85 ? u_fallColors[2] : u_fallColors[3]) * h.z;
    // Far pieces take a little of the air's colour.
    if (l == 0) c = mix(c, r, 0.18);
    r = mix(r, c, h.x * alphas[l]);
  }
  return r;
}

// How much this place lies under open water: water a little above it means it is a reflection
// of the shore in the water, not the shore itself.
float wet(vec2 uv) {
  vec3 hsv = rgb2hsv(clamp(texture(u_img, uv).rgb, 0.0, 1.0));
  float hue = hsv.x * 360.0;
  return smoothstep(150.0, 168.0, hue) * (1.0 - smoothstep(210.0, 230.0, hue)) * smoothstep(0.12, 0.25, hsv.y)
    * (1.0 - smoothstep(0.2, 0.6, texture(u_maskD, uv).r)) * step(0.0, uv.y);
}
float reflection(vec2 uv) {
  float most = 0.0;
  for (int i = 1; i <= 6; i++) most = max(most, wet(uv - vec2(0.0, 0.04 * float(i))));
  return smoothstep(0.4, 0.6, uv.y) * most;
}

vec3 seasonGrade(vec3 c) {
  return grade(c, u_grade.x, u_gradeMul, u_gradeAdd, u_grade.y);
}
vec3 skyColor(float y) {
  return u_sky.rgb * (u_skyLift.x + u_skyLift.y * y);
}

void main() {
  vec4 old = texture(u_img, v_uv);
  vec3 c = old.rgb;
  // The kept part: people, and what the user painted. 1 there means the photo exactly as it is.
  float person = texture(u_keep, v_uv).r;
  float sky = smoothstep(0.2, 0.8, texture(u_maskD, v_uv).r) * (1.0 - person);
  float scene = (1.0 - person) * (1.0 - sky);
  vec3 hsv = rgb2hsv(clamp(c, 0.0, 1.0));
  float hue = hsv.x * 360.0, y = luma(c);
  float shade = clamp(hsv.z * 1.25, 0.0, 1.0); // how much light the leaf gets
  vec2 p = v_uv * u_aspect;                     // units of the long side
  vec2 s = p + vec2(u_seed * 0.173, u_seed * 0.311);
  // Leaves and grass: yellow-green to green, with some colour, not too dark. Water, which is
  // blue-green, stays out.
  // Foliage is busy with small detail; a reflection of it in still water is smooth, and stays out.
  vec2 px = 2.5 / vec2(textureSize(u_img, 0));
  float near[8], mean = 0.0, detail = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    near[i] = luma(texture(u_img, v_uv + px * vec2(cos(a), sin(a)) * (i % 2 == 0 ? 1.0 : 2.2)).rgb);
    mean += near[i] / 8.0;
  }
  for (int i = 0; i < 8; i++) detail += abs(near[i] - mean) / 8.0;
  detail += abs(y - mean) * 0.5;
  float leaf = smoothstep(42.0, 68.0, hue) * (1.0 - smoothstep(140.0, 158.0, hue))
    * smoothstep(0.1, 0.28, hsv.y) * smoothstep(0.025, 0.1, hsv.z) * scene
    * smoothstep(0.008, 0.03, detail)
    * (1.0 - reflection(v_uv));
  // Still water: blue-green to blue, low in the frame.
  float water = scene * (1.0 - leaf) * smoothstep(150.0, 168.0, hue) * (1.0 - smoothstep(210.0, 230.0, hue))
    * smoothstep(0.12, 0.25, hsv.y) * smoothstep(0.4, 0.6, v_uv.y);
  float around = 1.0 - 0.6 * person; // the soft edge of a person gets less of the season's light
  // The season's light comes from the upper right, where the sun is put in summer.
  vec2 sun = p - vec2(u_aspect.x * 0.85, 0.0);
  float lit = exp(-dot(sun, sun) / 0.7);
  float one = tree(s, 26.0), two = tree(s + 3.1, 26.0); // a tree's own numbers
  vec3 r = c;
  if (u_kind == 1) {
    // Spring: about half the trees in blossom, in clusters of flowers; the rest fresh green.
    float blooming = step(1.0 - u_share, one);
    float flowers = smoothstep(0.3, 0.55, fbm(s * 90.0) * 0.7 + shade * 0.45);
    vec3 pink = mix(mix(u_palette[0], u_palette[1], two), u_palette[2], smoothstep(0.35, 0.95, shade));
    vec3 fresh = hsv2rgb(vec3(mix(hsv.x, u_green.x, u_green.y), hsv.y * u_green.z, min(1.0, hsv.z * u_green.w)));
    r = mix(r, fresh, leaf);
    r = mix(r, pink * (0.62 + 0.45 * shade), leaf * blooming * flowers * 0.95);
    r = mix(r, seasonGrade(r), around);
    r = mix(r, 1.0 - (1.0 - min(r, 1.0)) * (1.0 - u_light.rgb * u_light.a * lit), around);
    r = mix(r, mix(r, skyColor(y), u_sky.a), sky);
    r = mix(r, mix(r, pink, u_water.a), water);
  } else if (u_kind == 2) {
    // Summer: deep green, a clear blue sky, strong warm light and the sun in a top corner.
    r = mix(r, hsv2rgb(vec3(mix(hsv.x, u_green.x, u_green.y), min(1.0, hsv.y * u_green.z), hsv.z * u_green.w)), leaf);
    // Only where the sky is surely sky: snow and pale peaks at its edge stay their own colour.
    r = mix(r, mix(r, skyColor(y), u_sky.a), sky * smoothstep(0.55, 0.95, texture(u_maskD, v_uv).r));
    r = mix(r, seasonGrade(r), around);
    r = mix(r, r * u_light.rgb, lit * u_light.a * around);
    r = mix(r, r * u_water.rgb, water * u_water.a);
    float glow = exp(-dot(sun, sun) / 0.25) * u_fall, core = exp(-dot(sun, sun) / 0.012) * u_fall;
    r = mix(r, u_palette[0], glow * 0.6);
    r = mix(r, u_palette[1], core * 0.8);
  } else if (u_kind == 3) {
    // Autumn: each tree its own red, orange or gold, a few still green; low golden light.
    float t = mix(one, fbm(s * 5.0), 0.3);
    vec3 tone = t < 0.3 ? mix(u_palette[0], u_palette[1], t / 0.3)
      : t < 0.6 ? mix(u_palette[2], u_palette[3], (t - 0.3) / 0.3)
      : mix(u_palette[4], u_palette[5], (t - 0.6) / 0.4);
    float turned = 1.0 - 0.8 * step(u_share, two);
    // Inside a tree, some leaves catch more light than others.
    float speckle = 0.85 + 0.3 * fbm(s * 120.0);
    r = mix(r, tone * (0.22 + 1.3 * shade) * speckle, leaf * turned);
    r = mix(r, seasonGrade(r), around);
    r = mix(r, r * u_light.rgb, lit * u_light.a * around);
    r = mix(r, mix(r, skyColor(y), u_sky.a), sky);
    // The water mirrors the warm trees and the low sun.
    r = mix(r, r * u_water.rgb, water * (u_water.a + 0.3 * lit));
  } else if (u_kind == 4) {
    // Winter: trees lose their colour under clumps of snow, snow lies on the ground, a pale sky.
    vec3 snow = u_palette[0] * (0.78 + 0.22 * shade);
    float frost = smoothstep(0.42, 0.6, fbm(s * 60.0) * 0.75 + shade * 0.4 + one * 0.12);
    r = mix(r, vec3(y) * u_palette[1], leaf * 0.85);
    r = mix(r, snow, leaf * frost);
    float ground = scene * (1.0 - leaf) * (1.0 - water) * (1.0 - reflection(v_uv)) * (1.0 - smoothstep(0.25, 0.4, hsv.y)) * smoothstep(0.55, 0.85, v_uv.y) * smoothstep(0.5, 0.62, fbm(s * 30.0 + 5.0) + 0.3 * y);
    r = mix(r, snow, ground * 0.8);
    r = mix(r, seasonGrade(r), around);
    r = mix(r, skyColor(y), u_sky.a * sky);
    r = mix(r, grade(r, 0.4, u_water.rgb, vec3(0.02, 0.03, 0.05), 0.85), water * u_water.a);
    // Cold air: the distance, up the frame, fades into a pale haze.
    r = mix(r, u_haze.rgb, scene * (u_haze.a + (u_hazeFar - u_haze.a) * (1.0 - v_uv.y)));
  }
  r = mix(c, r, u_amount);
  float fall = u_fall * u_amount;
  if (fall > 0.0 && u_kind != 2) r = falling(r, p, fall, floor(u_seed) * 7.0);
  // Last of all, so that nothing (light, sun, falling petals, leaves or snow) reaches the kept part.
  o = vec4(mix(max(r, 0.0), c, person), old.a);
}`;

/** Part of a brush stroke. Drawn with MAX or MIN blending, so it never adds up with itself. */
export const STROKE = `${HEAD}
uniform vec2 u_aspect;
uniform vec2 u_points[${STROKE_POINTS}];
uniform int u_count;
uniform float u_radius, u_inner; // u_inner: share of the radius at full strength
uniform bool u_clear;
void main() {
  vec2 p = v_uv * u_aspect;
  float near = distance(p, u_points[0]);
  for (int i = 1; i < u_count; i++) {
    vec2 a = u_points[i - 1], way = u_points[i] - a;
    near = min(near, distance(p, a + way * clamp(dot(p - a, way) / max(dot(way, way), 1e-12), 0.0, 1.0)));
  }
  float m = 1.0 - smoothstep(u_inner, 1.0, near / u_radius);
  o = vec4(u_clear ? 1.0 - m : m);
}`;

/** Moves pixels around faces. Coordinates are in units of the long side. */
export const WARP = `${HEAD}
uniform sampler2D u_img;
uniform vec2 u_aspect;
uniform int u_count;
uniform vec4 u_warpA[${MAX_WARPS}]; // centre.xy, radius, scale
uniform vec2 u_warpB[${MAX_WARPS}]; // direction
void main() {
  vec2 p = v_uv * u_aspect;
  vec2 q = p;
  for (int i = 0; i < u_count; i++) {
    vec2 d = p - u_warpA[i].xy;
    float f = 1.0 - dot(d, d) / (u_warpA[i].z * u_warpA[i].z);
    if (f <= 0.0) continue;
    f *= f;
    q -= u_warpB[i] * f + d * u_warpA[i].w * f;
  }
  o = texture(u_img, q / u_aspect);
}`;

export const COLOR = `${HEAD}${HSV}
uniform sampler2D u_img, u_local, u_bgBlur, u_maskB, u_bgImage, u_curve;
uniform vec2 u_sharpStep;
uniform float u_exposure, u_contrast, u_highlights, u_shadows, u_whites, u_blacks;
uniform float u_temp, u_tint, u_vibrance, u_saturation, u_clarity, u_sharpen, u_fade;
uniform float u_shadowHue, u_shadowTint, u_highHue, u_highTint;
uniform bool u_useHsl;
uniform vec3 u_hsl[8];
uniform int u_bgMode;       // 0 none, 1 blur, 2 colour, 3 image, 4 transparent
uniform vec3 u_bgColor;
uniform vec2 u_bgCover;
uniform float u_look;         // 0 off .. 1 the reference photo's colours in full
uniform vec3 u_lookFrom, u_lookScale, u_lookTo;   // luma, blue - luma, red - luma
uniform bool u_regional;
uniform sampler2D u_regionA, u_regionB; // one area per channel
uniform vec3 u_localA[${MAX_REGIONS}], u_localB[${MAX_REGIONS}], u_localC[${MAX_REGIONS}];
// What the areas here add, in the order of LOCAL_KEYS in edit.ts.
vec3 g_a = vec3(0.0), g_b = vec3(0.0), g_c = vec3(0.0);
const float HUES[9] = float[9](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 280.0, 320.0, 360.0);

// Moves the photo's own average and spread of colour onto the reference's.
vec3 cloneLook(vec3 c) {
  if (u_look <= 0.0) return c;
  float y = luma(c);
  vec3 o = (vec3(y, c.b - y, c.r - y) - u_lookFrom) * u_lookScale + u_lookTo;
  float r = o.x + o.z;
  float b = o.x + o.y;
  vec3 m = vec3(r, (o.x - LUMA.r * r - LUMA.b * b) / LUMA.g, b);
  return mix(c, clamp(m, 0.0, 1.0), u_look);
}

vec3 light(vec3 c, float ev, float temp, float tint) {
  vec3 lin = pow(max(c, 0.0), vec3(2.2));
  lin *= vec3(1.0 + 0.35 * temp + 0.1 * tint, 1.0 - 0.18 * tint, 1.0 - 0.4 * temp + 0.1 * tint);
  float g = exp2(ev * 2.5);
  // Brightening rolls off towards white instead of clipping; g = 1 is the identity.
  lin = g > 1.0 ? lin * g * (1.0 + lin / g) / (1.0 + lin * g) : lin * g;
  return pow(max(lin, 0.0), vec3(1.0 / 2.2));
}
vec3 expose(vec3 c) { return light(c, u_exposure + g_a.x, u_temp + g_b.y, u_tint + g_b.z); }

// A new background does not go through the photo's settings, only through those of the areas on it.
vec3 scenery(vec3 c) {
  if (!u_regional) return c;
  c = light(c, g_a.x, g_b.y, g_b.z);
  return clamp(mix(vec3(luma(c)), c, max(1.0 + g_c.x, 0.0)), 0.0, 1.0);
}

void main() {
  if (u_regional) {
    vec4 a = texture(u_regionA, v_uv), b = texture(u_regionB, v_uv);
    for (int i = 0; i < ${MAX_REGIONS}; i++) {
      float w = i < 4 ? a[i] : b[i - 4];
      g_a += w * u_localA[i];
      g_b += w * u_localB[i];
      g_c += w * u_localC[i];
    }
  }
  float contrast = clamp(u_contrast + g_a.y, -1.0, 1.0);
  float sharpen = u_sharpen + g_c.z;
  float person = smoothstep(0.25, 0.95, texture(u_maskB, v_uv).b);
  vec3 c = texture(u_img, v_uv).rgb;

  if (sharpen > 0.0) {
    vec3 n = texture(u_img, v_uv + vec2(u_sharpStep.x, 0.0)).rgb
           + texture(u_img, v_uv - vec2(u_sharpStep.x, 0.0)).rgb
           + texture(u_img, v_uv + vec2(0.0, u_sharpStep.y)).rgb
           + texture(u_img, v_uv - vec2(0.0, u_sharpStep.y)).rgb;
    float d = luma(c - n * 0.25);
    c += clamp(d * 2.2 * sharpen, -0.12, 0.12);
  }
  if (u_bgMode > 0) {
    // Edge pixels are a blend of person and old background; solve for the person's own colour.
    vec3 behind = texture(u_bgBlur, v_uv).rgb;
    c = clamp((c - (1.0 - person) * behind) / max(person, 0.3), 0.0, 1.0);
    if (u_bgMode == 1) c = mix(behind, c, person);
  }

  c = expose(cloneLook(c));
  float local = luma(expose(cloneLook(texture(u_local, v_uv).rgb)));

  float l = max(luma(c), 1e-4);
  c += (l - local) * (u_clarity + g_c.y) * 0.7 * (1.0 - pow(abs(l * 2.0 - 1.0), 3.0));

  l = clamp(luma(c), 1e-4, 1.0);
  float target = pow(l, exp2(-(u_shadows + g_b.x) * 0.9 * (1.0 - smoothstep(0.0, 0.6, local))));
  target = 1.0 - pow(max(1.0 - target, 0.0), exp2((u_highlights + g_a.z) * 0.9 * smoothstep(0.35, 1.0, local)));
  c *= target / l;

  float black = -u_blacks * 0.14;
  float white = 1.0 - u_whites * 0.2;
  c = clamp((c - black) / (white - black), 0.0, 1.0);

  vec3 s = c * c * (3.0 - 2.0 * c);
  c = contrast > 0.0 ? mix(c, s, contrast) : mix(c, vec3(0.45), -contrast * 0.5);

  c = vec3(texture(u_curve, vec2(c.r * 0.99609 + 0.00195, 0.5)).r,
           texture(u_curve, vec2(c.g * 0.99609 + 0.00195, 0.5)).r,
           texture(u_curve, vec2(c.b * 0.99609 + 0.00195, 0.5)).r);

  if (u_useHsl) {
    vec3 hsv = rgb2hsv(c);
    float h = hsv.x * 360.0;
    vec3 adj = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      if (h >= HUES[i] && h <= HUES[i + 1]) {
        adj = mix(u_hsl[i], u_hsl[(i + 1) % 8], (h - HUES[i]) / (HUES[i + 1] - HUES[i]));
        break;
      }
    }
    float chroma = smoothstep(0.03, 0.25, hsv.y);
    hsv.x = fract(hsv.x + adj.x * chroma * 0.0833 + 1.0);
    hsv.y = clamp(hsv.y * (1.0 + adj.y), 0.0, 1.0);
    c = hsv2rgb(hsv);
    c = clamp(c * exp2(adj.z * chroma * 0.9), 0.0, 1.0);
  }

  l = luma(c);
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  c = mix(vec3(l), c, max(1.0 + u_saturation + g_c.x + u_vibrance * (1.0 - smoothstep(0.0, 0.7, sat)) * 0.8, 0.0));

  vec3 sh = hsv2rgb(vec3(u_shadowHue, 1.0, 1.0));
  vec3 hi = hsv2rgb(vec3(u_highHue, 1.0, 1.0));
  c += (sh - luma(sh)) * u_shadowTint * 0.22 * (1.0 - smoothstep(0.0, 0.65, l));
  c += (hi - luma(hi)) * u_highTint * 0.22 * smoothstep(0.35, 1.0, l);
  c = mix(c, c * 0.82 + 0.1, u_fade);
  c = clamp(c, 0.0, 1.0);

  float alpha = 1.0;
  if (u_bgMode == 2) c = mix(scenery(u_bgColor), c, person);
  if (u_bgMode == 3) c = mix(scenery(texture(u_bgImage, (v_uv - 0.5) * u_bgCover + 0.5).rgb), c, person);
  if (u_bgMode == 4) alpha = person;
  o = vec4(c, alpha);
}`;

/** Crop, rotate, vignette and grain; left of u_split shows the untouched photo. */
export const FINAL = `${HEAD}
uniform sampler2D u_img, u_src;
uniform mat3 u_matrix;
uniform vec2 u_grainSize;
uniform float u_vignette, u_grain, u_split;
uniform sampler2D u_area;      // shown in red over the photo while it is being chosen
uniform vec4 u_areaChannel;
uniform sampler2D u_keep;      // the part the seasons keep, shown in green while it is being painted
uniform float u_keepShown;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 src = (u_matrix * vec3(uv, 1.0)).xy;
  if (uv.x < u_split) {
    o = vec4(texture(u_src, src).rgb, 1.0);
    return;
  }
  vec4 c = texture(u_img, src);
  vec2 d = (uv - 0.5) * 1.41421;
  float edge = smoothstep(0.25, 1.1, length(d));
  c.rgb = u_vignette < 0.0 ? c.rgb * (1.0 + u_vignette * 0.85 * edge)
                           : mix(c.rgb, vec3(1.0), u_vignette * 0.7 * edge);
  if (u_grain > 0.0) {
    float g = noise(uv * u_grainSize) + noise(uv * u_grainSize * 2.1 + 17.0) - 1.0;
    c.rgb += g * u_grain * 0.16 * (1.0 - 0.6 * abs(luma(c.rgb) * 2.0 - 1.0));
  }
  float kept = texture(u_keep, src).r * u_keepShown * 0.5;
  c.rgb = mix(c.rgb, vec3(0.1, 0.95, 0.55), kept);
  float area = dot(texture(u_area, src), u_areaChannel) * 0.55;
  c = vec4(mix(c.rgb, vec3(1.0, 0.16, 0.3), area), max(c.a, area));
  o = clamp(c, 0.0, 1.0);
}`;
