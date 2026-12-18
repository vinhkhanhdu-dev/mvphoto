import { useMemo } from 'react';
import { create } from 'zustand';
import {
  DEFAULT_EDIT,
  PARAMS,
  PORTRAIT_GROUPS,
  type Background,
  type Season,
  type Sky,
  type Crop,
  type Edit,
  type Heal,
  type Makeup,
  type ParamKey,
  type Params,
  type Region,
  type RegionKind,
  type Stroke,
} from './engine/edit';
import { MAX_REGIONS, changePerson, newRegion, settingsOf, settled, shareRegions, type Person } from './engine/regions';
import { loadUserPresets, saveUserPresets, type Preset } from './presets';

export interface Photo {
  id: string;
  name: string;
  file: File;
  width: number;
  height: number;
  thumb: string;
  edit: Edit;
  past: Edit[];
  future: Edit[];
}

export type Tab = 'presets' | 'season' | 'heal' | 'region' | 'portrait' | 'makeup' | 'color' | 'background' | 'crop' | 'analysis';
export type AnalysisStatus = { state: 'running' | 'done' | 'error'; faces: number; message?: string;
  /** Share of the AI models downloaded so far, while that is what it waits for. */
  progress?: number;
  /** From left to right, each with a small picture; only in a photo of several people. */
  people?: (Person & { face: string })[];
  /** Whether the photo has a sky that can be swapped. */
  sky?: boolean;
};

interface State {
  photos: Photo[];
  currentId: string | null;
  selected: string[];
  tab: Tab;
  compare: boolean;
  showOriginal: boolean;
  analysis: Record<string, AnalysisStatus>;
  userPresets: Preset[];
  exporting: boolean;
  notice: string | null;
  /** What the app is busy with, if there is something to wait for. */
  busy: string | null;
  /** Healing brush; the size is its diameter in screen pixels. */
  brush: { on: boolean; size: number };
  /** The area being worked on, what its brush does, and whether it is shown in red. */
  region: { id: string | null; paint: 'add' | 'erase' | null; size: number; peek: boolean };
  /** Painting the part the seasons keep: `keep` adds to it, `free` lets the season through. */
  keepBrush: { paint: 'keep' | 'free' | null; size: number };
  /** The person portrait settings go to, counted from the left. Null: everybody. */
  who: number | null;
}

interface Actions {
  addPhotos(photos: Photo[]): void;
  removePhoto(id: string): void;
  open(id: string): void;
  step(delta: number): void;
  toggleSelected(id: string): void;
  selectRange(id: string): void;
  selectAll(all: boolean): void;
  /** Changes the current photo. Edits sharing a key in quick succession are one undo step. */
  change(update: (edit: Edit) => Edit, key?: string): void;
  setParam(key: ParamKey, value: number): void;
  setBackground(patch: Partial<Background>): void;
  setSky(patch: Partial<Sky>): void;
  setSeason(patch: Partial<Season>): void;
  setCrop(patch: Partial<Crop>): void;
  /** Picks a colour; `show` also turns that item on if it is still at zero. */
  setMakeup(patch: Partial<Makeup>, show?: ParamKey): void;
  /** The same for several things at once, for whoever is picked. */
  setPortrait(patch: { params?: Partial<Params>; makeup?: Partial<Makeup> }, key?: string): void;
  addRegion(kind: RegionKind): void;
  /** Changes sharing a key in quick succession are one undo step. */
  changeRegion(id: string, patch: Partial<Region>, key?: string): void;
  addStroke(id: string, stroke: Stroke): void;
  removeRegion(id: string): void;
  setRegion(patch: Partial<State['region']>): void;
  setKeepBrush(patch: Partial<State['keepBrush']>): void;
  addKeepStroke(stroke: Stroke): void;
  clearKeep(): void;
  addHeal(heal: Heal): void;
  clearHeals(): void;
  setBrush(patch: Partial<State['brush']>): void;
  undo(): void;
  redo(): void;
  /** Copies everything except the crop and healed spots to the selected photos; returns the changed ids. */
  syncToSelected(): string[];
  setThumb(id: string, thumb: string): void;
  setAnalysis(id: string, status: AnalysisStatus): void;
  addUserPreset(name: string): void;
  removeUserPreset(id: string): void;
  set(patch: Partial<Pick<State, 'tab' | 'compare' | 'showOriginal' | 'exporting' | 'notice' | 'busy' | 'who'>>): void;
}

export const BRUSH_MIN = 6;
export const BRUSH_MAX = 120;
export const REGION_BRUSH_MIN = 10;
export const REGION_BRUSH_MAX = 300;
const HISTORY_LIMIT = 100;
const MAKEUP_START = 60;
const MERGE_MS = 700;
let lastChange = { key: '', id: '', time: 0 };

export const useStore = create<State & Actions>((set, get) => {
  const patchPhoto = (id: string | null, f: (p: Photo) => Photo) =>
    set((s) => ({ photos: s.photos.map((p) => (p.id === id ? f(p) : p)) }));

  const commit = (photo: Photo, edit: Edit, merge = false): Photo => ({
    ...photo,
    edit,
    past: merge ? photo.past : [...photo.past, photo.edit].slice(-HISTORY_LIMIT),
    future: [],
  });

  const change: Actions['change'] = (update, key = '') => {
    const id = get().currentId;
    if (!id) return;
    const now = performance.now();
    const merge =
      !!key && lastChange.key === key && lastChange.id === id && now - lastChange.time < MERGE_MS;
    lastChange = { key, id, time: now };
    patchPhoto(id, (p) => commit(p, update(p.edit), merge));
  };

  return {
    photos: [],
    currentId: null,
    selected: [],
    tab: 'portrait',
    compare: false,
    showOriginal: false,
    analysis: {},
    userPresets: loadUserPresets(),
    exporting: false,
    notice: null,
    busy: null,
    brush: { on: false, size: 28 },
    region: { id: null, paint: null, size: 70, peek: false },
    keepBrush: { paint: null, size: 60 },
    who: null,

    addPhotos: (added) =>
      set((s) => ({
        photos: [...s.photos, ...added],
        currentId: s.currentId ?? added[0]?.id ?? null,
      })),

    removePhoto: (id) => {
      const { photos, currentId } = get();
      const index = photos.findIndex((p) => p.id === id);
      if (index < 0) return;
      URL.revokeObjectURL(photos[index].thumb);
      const rest = photos.filter((p) => p.id !== id);
      set((s) => ({
        photos: rest,
        selected: s.selected.filter((x) => x !== id),
        currentId:
          currentId === id ? (rest[Math.min(index, rest.length - 1)]?.id ?? null) : currentId,
      }));
    },

    open: (id) => set({ currentId: id }),
    step: (delta) => {
      const { photos, currentId } = get();
      const next = photos[photos.findIndex((p) => p.id === currentId) + delta];
      if (next) set({ currentId: next.id });
    },
    toggleSelected: (id) =>
      set((s) => ({
        selected: s.selected.includes(id)
          ? s.selected.filter((x) => x !== id)
          : [...s.selected, id],
      })),
    selectRange: (id) =>
      set((s) => {
        const ids = s.photos.map((p) => p.id);
        const [a, b] = [ids.indexOf(s.currentId ?? id), ids.indexOf(id)].sort((x, y) => x - y);
        return { selected: [...new Set([...s.selected, ...ids.slice(a, b + 1)])] };
      }),
    selectAll: (all) => set((s) => ({ selected: all ? s.photos.map((p) => p.id) : [] })),

    change,
    setParam: (key, value) => {
      if (PORTRAIT_GROUPS.includes(PARAMS[key].group)) get().setPortrait({ params: { [key]: value } }, key);
      else change((e) => ({ ...e, params: { ...e.params, [key]: value } }), key);
    },
    setPortrait: ({ params, makeup }, key) => {
      const person = pickedPerson(get());
      if (person) change((e) => changePerson(e, person, { params, makeup }), key && `${key}@${get().who}`);
      else change((e) => ({ ...e, params: { ...e.params, ...params }, makeup: { ...e.makeup, ...makeup } }), key);
    },
    setBackground: (patch) =>
      change((e) => ({ ...e, bg: { ...e.bg, ...patch } }), `bg-${Object.keys(patch)}`),
    setSky: (patch) => change((e) => ({ ...e, sky: { ...e.sky, ...patch } }), `sky-${Object.keys(patch)}`),
    setSeason: (patch) => change((e) => ({ ...e, season: { ...e.season, ...patch } }), `season-${Object.keys(patch)}`),
    setCrop: (patch) =>
      change((e) => ({ ...e, crop: { ...e.crop, ...patch } }), `crop-${Object.keys(patch)}`),
    setMakeup: (patch, show) => {
      const edit = currentPhoto(get())?.edit;
      if (!edit) return;
      const hidden = show && !settled(edit, pickedPerson(get())).params[show];
      const params = hidden ? { [show]: MAKEUP_START } : {};
      get().setPortrait({ makeup: patch, params }, `makeup-${Object.keys(patch)}`);
    },

    addRegion: (kind) => {
      const photo = currentPhoto(get());
      if (!photo || photo.edit.regions.length >= MAX_REGIONS) return;
      const people = get().analysis[photo.id]?.people ?? [];
      const region = newRegion(kind, photo.width, photo.height, photo.edit.crop, people);
      change((e) => ({ ...e, regions: [...e.regions, region] }));
      get().setRegion({ id: region.id, paint: kind === 'brush' ? 'add' : null });
    },
    changeRegion: (id, patch, key) =>
      change(
        (e) => ({ ...e, regions: e.regions.map((r) => (r.id === id ? { ...r, ...patch } : r)) }),
        key && `region-${id}-${key}`,
      ),
    addStroke: (id, stroke) =>
      change((e) => ({
        ...e,
        regions: e.regions.map((r) => (r.id === id ? { ...r, strokes: [...r.strokes, stroke] } : r)),
      })),
    removeRegion: (id) => {
      change((e) => ({ ...e, regions: e.regions.filter((r) => r.id !== id) }));
      get().setRegion({ id: currentPhoto(get())?.edit.regions.at(-1)?.id ?? null, paint: null });
    },
    setRegion: (patch) =>
      set((s) => {
        const region = { ...s.region, ...patch };
        return { region: { ...region, size: Math.min(REGION_BRUSH_MAX, Math.max(REGION_BRUSH_MIN, region.size)) } };
      }),

    setKeepBrush: (patch) =>
      set((s) => {
        const keepBrush = { ...s.keepBrush, ...patch };
        return { keepBrush: { ...keepBrush, size: Math.min(REGION_BRUSH_MAX, Math.max(REGION_BRUSH_MIN, keepBrush.size)) } };
      }),
    addKeepStroke: (stroke) => change((e) => ({ ...e, season: { ...e.season, keep: [...(e.season.keep ?? []), stroke] } })),
    clearKeep: () => change((e) => ({ ...e, season: { ...e.season, keep: [] } })),

    addHeal: (heal) => change((e) => ({ ...e, heals: [...e.heals, heal] })),
    clearHeals: () => change((e) => ({ ...e, heals: [] })),
    setBrush: (patch) =>
      set((s) => ({
        brush: {
          on: patch.on ?? s.brush.on,
          size: Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, patch.size ?? s.brush.size)),
        },
      })),

    undo: () => {
      lastChange.key = '';
      patchPhoto(get().currentId, (p) =>
        p.past.length
          ? { ...p, edit: p.past.at(-1)!, past: p.past.slice(0, -1), future: [p.edit, ...p.future] }
          : p,
      );
    },
    redo: () => {
      lastChange.key = '';
      patchPhoto(get().currentId, (p) =>
        p.future.length
          ? { ...p, edit: p.future[0], past: [...p.past, p.edit], future: p.future.slice(1) }
          : p,
      );
    },

    syncToSelected: () => {
      const { photos, currentId, selected } = get();
      const source = photos.find((p) => p.id === currentId);
      if (!source) return [];
      const ids = selected.filter((id) => id !== currentId);
      set({
        photos: photos.map((p) =>
          ids.includes(p.id)
            ? commit(p, {
                ...source.edit,
                crop: p.edit.crop,
                heals: p.edit.heals,
                people: p.edit.people, // other people, or the same ones in other places
                regions: shareRegions(source.edit.regions, p.edit.regions),
              })
            : p,
        ),
      });
      return ids;
    },

    setThumb: (id, thumb) =>
      patchPhoto(id, (p) => {
        URL.revokeObjectURL(p.thumb);
        return { ...p, thumb };
      }),
    setAnalysis: (id, status) => set((s) => ({ analysis: { ...s.analysis, [id]: status } })),

    addUserPreset: (name) => {
      const edit = currentPhoto(get())?.edit;
      if (!edit) return;
      const preset: Preset = {
        id: crypto.randomUUID(),
        name,
        kind: 'full',
        params: edit.params,
        curve: edit.curve,
      };
      const userPresets = [...get().userPresets, preset];
      saveUserPresets(userPresets);
      set({ userPresets });
    },
    removeUserPreset: (id) => {
      const userPresets = get().userPresets.filter((p) => p.id !== id);
      saveUserPresets(userPresets);
      set({ userPresets });
    },

    set: (patch) => set(patch),
  };
});

// An area or a person belongs to one photo, so another photo starts with neither picked.
useStore.subscribe((s, before) => {
  if (s.currentId === before.currentId) return;
  useStore.setState({ who: null, region: { ...s.region, id: null, paint: null }, keepBrush: { ...s.keepBrush, paint: null } });
});

export const currentPhoto = (s: State) => s.photos.find((p) => p.id === s.currentId);
export const useEdit = () => useStore((s) => currentPhoto(s)?.edit ?? DEFAULT_EDIT);

const NOBODY: NonNullable<AnalysisStatus['people']> = [];
const peopleOf = (s: State) => (s.currentId && s.analysis[s.currentId]?.people) || NOBODY;
export const usePeople = () => useStore(peopleOf);
export const pickedPerson = (s: State): Person | undefined => (s.who === null ? undefined : peopleOf(s)[s.who]);

/** A setting as its slider shows it: that of the person picked, for what people can differ in. */
export function paramOf(s: State, key: ParamKey): number {
  const edit = currentPhoto(s)?.edit;
  if (!edit) return PARAMS[key].def;
  const person = PORTRAIT_GROUPS.includes(PARAMS[key].group) ? pickedPerson(s) : undefined;
  return (person && settingsOf(edit, person)?.params[key]) ?? edit.params[key];
}

/** Portrait settings and makeup of the person picked, or of everybody. */
export function usePortrait() {
  const edit = useEdit();
  const person = useStore(pickedPerson);
  return useMemo(() => settled(edit, person), [edit, person]);
}
