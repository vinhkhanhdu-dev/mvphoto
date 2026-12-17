import { create } from 'zustand';
import {
  DEFAULT_EDIT,
  type Background,
  type Crop,
  type Edit,
  type Heal,
  type Makeup,
  type ParamKey,
} from './engine/edit';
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

export type Tab = 'presets' | 'heal' | 'portrait' | 'makeup' | 'color' | 'background' | 'crop' | 'analysis';
export type AnalysisStatus = { state: 'running' | 'done' | 'error'; faces: number; message?: string;
  /** Share of the AI models downloaded so far, while that is what it waits for. */
  progress?: number;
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
  setCrop(patch: Partial<Crop>): void;
  /** Picks a colour; `show` also turns that item on if it is still at zero. */
  setMakeup(patch: Partial<Makeup>, show?: ParamKey): void;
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
  set(patch: Partial<Pick<State, 'tab' | 'compare' | 'showOriginal' | 'exporting' | 'notice' | 'busy'>>): void;
}

export const BRUSH_MIN = 6;
export const BRUSH_MAX = 120;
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
    setParam: (key, value) =>
      change((e) => ({ ...e, params: { ...e.params, [key]: value } }), key),
    setBackground: (patch) =>
      change((e) => ({ ...e, bg: { ...e.bg, ...patch } }), `bg-${Object.keys(patch)}`),
    setCrop: (patch) =>
      change((e) => ({ ...e, crop: { ...e.crop, ...patch } }), `crop-${Object.keys(patch)}`),
    setMakeup: (patch, show) =>
      change(
        (e) => ({
          ...e,
          makeup: { ...e.makeup, ...patch },
          params: show && !e.params[show] ? { ...e.params, [show]: MAKEUP_START } : e.params,
        }),
        `makeup-${Object.keys(patch)}`,
      ),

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
          ids.includes(p.id) ? commit(p, { ...source.edit, crop: p.edit.crop, heals: p.edit.heals }) : p,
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

export const currentPhoto = (s: State) => s.photos.find((p) => p.id === s.currentId);
export const useEdit = () => useStore((s) => currentPhoto(s)?.edit ?? DEFAULT_EDIT);
