// Parts of a photo with settings of their own: areas (brushed, graded or found by the AI)
// and single people. Everything is in units of the photo's long side. No DOM, no WebGL.
import {
  LOCAL_KEYS,
  type Crop,
  type Edit,
  type LocalParams,
  type Makeup,
  type ParamKey,
  type Params,
  type PersonEdit,
  type Point,
  type Region,
  type RegionKind,
  type Stroke,
} from './edit';
import { outputToSource, type Face } from './math';

/** One colour channel of the two mask textures per area. */
export const MAX_REGIONS = 8;
export const MAX_FACES = 24;
/** How many points of a stroke are drawn at once. */
export const STROKE_POINTS = 48;

/** Areas the AI finds, so they mean the same on every photo. */
export const isAuto = (kind: RegionKind) => kind !== 'brush' && kind !== 'linear' && kind !== 'radial';
/** Areas that can be limited to one person. */
export const hasOwner = (kind: RegionKind) => isAuto(kind) && kind !== 'background' && kind !== 'sky' && kind !== 'scene';

export const NO_LOCAL = Object.fromEntries(LOCAL_KEYS.map((k) => [k, 0])) as LocalParams;
export const isPlain = (region: Region) => LOCAL_KEYS.every((k) => !region.params[k]);

// ---------------------------------------------------------------- people

/** What is needed of a face to tell people apart. */
export interface Person {
  at: Point;
  width: number;
}
export const personOf = ({ points, width }: Face): Person => ({ at: points[1], width });

const near = (person: Person, at: Point) =>
  Math.hypot(person.at[0] - at[0], person.at[1] - at[1]) < person.width * 0.6;

/** A person's own settings. Looked up by place, since a new analysis may number faces differently. */
export const settingsOf = (edit: Edit, person: Person): PersonEdit | undefined =>
  edit.people.find((p) => near(person, p.at));

export const personIndex = (people: Person[], at: Point | null) =>
  at ? people.findIndex((p) => near(p, at)) : -1;

/** The settings a person ends up with: their own over those for everybody. */
export function settled(edit: Edit, person: Person | undefined): { params: Params; makeup: Makeup } {
  const own = person && settingsOf(edit, person);
  if (!own) return edit;
  return { params: { ...edit.params, ...own.params }, makeup: { ...edit.makeup, ...own.makeup } };
}

export function changePerson(edit: Edit, person: Person, patch: Partial<Omit<PersonEdit, 'at'>>): Edit {
  const old = settingsOf(edit, person);
  const next: PersonEdit = {
    at: old?.at ?? person.at,
    params: { ...old?.params, ...patch.params },
    makeup: { ...old?.makeup, ...patch.makeup },
  };
  return { ...edit, people: [...edit.people.filter((p) => p !== old), next] };
}

/** Back to the settings for everybody, for some of the parameters or for all there is. */
export function releasePerson(edit: Edit, person: Person, keys?: ParamKey[]): Edit {
  const old = settingsOf(edit, person);
  if (!old) return edit;
  const rest = edit.people.filter((p) => p !== old);
  if (!keys) return { ...edit, people: rest };
  const params = { ...old.params };
  for (const k of keys) delete params[k];
  const empty = !Object.keys(params).length && !Object.keys(old.makeup).length;
  return { ...edit, people: empty ? rest : [...rest, { ...old, params }] };
}

// ---------------------------------------------------------------- areas

export function newRegion(kind: RegionKind, w: number, h: number, crop: Crop, people: Person[]): Region {
  const at = (u: number, v: number) => frameToPhoto([u, v], w, h, crop);
  const region: Region = {
    id: Math.random().toString(36).slice(2, 10),
    kind,
    off: false,
    invert: false,
    feather: 60,
    a: at(0.5, 0.08),
    b: at(0.5, 0.55),
    angle: 0,
    who: null,
    strokes: [],
    params: NO_LOCAL,
  };
  if (kind !== 'radial') return region;
  // A light on somebody's face is what it is most used for.
  const face = [...people].sort((p, q) => q.width - p.width)[0];
  if (face) return { ...region, a: face.at, b: [face.width * 0.8, face.width] };
  const across = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const size = Math.min(across(at(0, 0.5), at(1, 0.5)), across(at(0.5, 0), at(0.5, 1)));
  return { ...region, a: at(0.5, 0.5), b: [size * 0.3, size * 0.3] };
}

/** The areas a photo gets when the settings of another one are copied onto it. */
export function shareRegions(from: Region[], own: Region[]): Region[] {
  const shared = from.filter((r) => isAuto(r.kind) && !r.who).map((r) => ({ ...r, strokes: [] }));
  // What was painted or placed by hand fits only the photo it was made on.
  const kept = own.filter((r) => !isAuto(r.kind) || r.who || r.strokes.length);
  return [...shared, ...kept.filter((r) => !shared.some((s) => s.id === r.id))].slice(0, MAX_REGIONS);
}

/** Three sets of three settings per area, in the order of the COLOR shader. */
export function regionUniforms(regions: Region[], ready: (r: Region) => boolean): Float32Array[] {
  const sets = [0, 1, 2].map(() => new Float32Array(MAX_REGIONS * 3));
  regions.slice(0, MAX_REGIONS).forEach((r, i) => {
    if (r.off || !ready(r)) return;
    LOCAL_KEYS.forEach((k, j) => (sets[Math.floor(j / 3)][i * 3 + (j % 3)] = r.params[k] / 100));
  });
  return sets;
}

/**
 * Which strokes to draw to get from what is on the mask to what should be: the new ones and
 * the rest of one that is still being painted. Null when it has to start again.
 */
export function strokesToAdd(drawn: Stroke[], wanted: Stroke[]): Stroke[] | null {
  if (drawn.length > wanted.length) return null;
  const add: Stroke[] = [];
  for (const [i, stroke] of wanted.entries()) {
    const old = drawn[i];
    if (old === stroke) continue;
    if (!old) {
      add.push(stroke);
      continue;
    }
    const n = old.points.length;
    const grown =
      i === drawn.length - 1 &&
      old.r === stroke.r &&
      old.erase === stroke.erase &&
      old.points[0] === stroke.points[0] &&
      old.points[n - 1] === stroke.points[n - 1];
    if (!grown) return null;
    if (stroke.points.length > n) add.push({ ...stroke, points: stroke.points.slice(n - 1) });
  }
  return add;
}

/** Cut into runs that share their end point, so no gap shows between them. */
export function strokeRuns(points: Point[], size = STROKE_POINTS): Point[][] {
  if (points.length <= size) return [points];
  const runs: Point[][] = [];
  for (let i = 0; i < points.length - 1; i += size - 1) runs.push(points.slice(i, i + size));
  return runs;
}

// ---------------------------------------------------------------- between photo and screen

/** The place in the photo shown at (u, v) of the frame, 0..1 from its top left. */
export function frameToPhoto([u, v]: Point, w: number, h: number, crop: Crop): Point {
  const long = Math.max(w, h);
  const [x, y] = outputToSource(u, v, w, h, crop);
  return [(x * w) / long, (y * h) / long];
}

/** Undoes `frameToPhoto`. */
export function photoToFrame([x, y]: Point, w: number, h: number, crop: Crop): Point {
  const o = frameToPhoto([0, 0], w, h, crop);
  const i = frameToPhoto([1, 0], w, h, crop);
  const j = frameToPhoto([0, 1], w, h, crop);
  const [a, b, c, d] = [i[0] - o[0], i[1] - o[1], j[0] - o[0], j[1] - o[1]];
  const [px, py] = [x - o[0], y - o[1]];
  const det = a * d - b * c;
  return [(px * d - py * c) / det, (py * a - px * b) / det];
}

/** How far the width of the frame reaches in the photo. */
export function frameSpan(w: number, h: number, crop: Crop): number {
  const [p, q] = [frameToPhoto([0, 0], w, h, crop), frameToPhoto([1, 0], w, h, crop)];
  return Math.hypot(q[0] - p[0], q[1] - p[1]);
}

/** The place on the ellipse of a round area at an angle from its first axis. */
export function onEllipse({ a, b, angle }: Region, t: number): Point {
  const [x, y] = [Math.cos(t) * b[0], Math.sin(t) * b[1]];
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [a[0] + x * cos - y * sin, a[1] + x * sin + y * cos];
}
