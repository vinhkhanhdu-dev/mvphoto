// The photos being worked on and the record of what was exported, kept on the device in
// IndexedDB so that closing the app loses nothing.
import { isEdited, upgradeEdit, type Edit } from './engine/edit';
import { useStore } from './store';

export interface SavedPhoto {
  id: string;
  name: string;
  /** The original file, untouched; edits are replayed on it. */
  file: Blob;
  width: number;
  height: number;
  thumb: Blob | null;
  edit: Edit;
  createdAt: number;
  updatedAt: number;
}

export interface SavedExport {
  id: string;
  name: string;
  bytes: number;
  width: number;
  height: number;
  thumb: Blob | null;
  /** Where the file went on the phone; null in a browser, which keeps no trace of downloads. */
  uri: string | null;
  at: number;
}

type Store = 'photos' | 'exports';

let opening: Promise<IDBDatabase> | null = null;
const database = () =>
  (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('editphoto', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('photos', { keyPath: 'id' });
      request.result.createObjectStore('exports', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));

async function run<T>(store: Store, mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = job(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? request.error);
  });
}

export const listPhotos = () => run<SavedPhoto[]>('photos', 'readonly', (s) => s.getAll());
export const listExports = () => run<SavedExport[]>('exports', 'readonly', (s) => s.getAll());
export const deletePhoto = (id: string) => run('photos', 'readwrite', (s) => s.delete(id));
export const deleteExport = (id: string) => run('exports', 'readwrite', (s) => s.delete(id));
export const clearPhotos = () => run('photos', 'readwrite', (s) => s.clear());
export const clearExports = () => run('exports', 'readwrite', (s) => s.clear());
export const addExport = (record: Omit<SavedExport, 'id' | 'at'>) =>
  run('exports', 'readwrite', (s) => s.put({ ...record, id: crypto.randomUUID(), at: Date.now() }));

export const wasEdited = (saved: SavedPhoto) => isEdited(upgradeEdit(saved.edit));

/** Brings a saved photo back into the editor, with its edits, and shows it. */
export function openSaved(saved: SavedPhoto) {
  const { photos, addPhotos, open } = useStore.getState();
  if (!photos.some((p) => p.id === saved.id)) {
    known.add(saved.id);
    addPhotos([
      {
        id: saved.id,
        name: saved.name,
        file: new File([saved.file], saved.name, { type: saved.file.type }),
        width: saved.width,
        height: saved.height,
        thumb: saved.thumb ? URL.createObjectURL(saved.thumb) : '',
        edit: upgradeEdit(saved.edit),
        past: [],
        future: [],
      },
    ]);
  }
  open(saved.id);
}

// ---------------------------------------------------------------- keeping the library up to date

/** Longer than the wait before a new thumbnail, so an edit and its thumbnail are one write. */
const SAVE_MS = 1500;
/** Photos that are in the library already, so opening one is not taken for a new photo. */
const known = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let warned = false;

async function save(id: string) {
  const photo = useStore.getState().photos.find((p) => p.id === id);
  if (!photo) return;
  try {
    const old = await run<SavedPhoto | undefined>('photos', 'readonly', (s) => s.get(id));
    const thumb = photo.thumb
      ? await fetch(photo.thumb).then((r) => r.blob()).catch(() => null) // replaced meanwhile
      : null;
    const same = !!old && JSON.stringify(old.edit) === JSON.stringify(photo.edit);
    const record: SavedPhoto = {
      id,
      name: photo.name,
      file: old?.file ?? photo.file,
      width: photo.width,
      height: photo.height,
      thumb: thumb ?? old?.thumb ?? null,
      edit: photo.edit,
      createdAt: old?.createdAt ?? Date.now(),
      // Merely looking at a photo again does not make it recent.
      updatedAt: same ? old.updatedAt : Date.now(),
    };
    await run('photos', 'readwrite', (s) => s.put(record));
    known.add(id);
  } catch (e) {
    console.warn(e);
    if (warned) return;
    warned = true;
    useStore.getState().set({ notice: 'Không lưu được ảnh vào thư viện, có thể bộ nhớ máy đã đầy.' });
  }
}

function later(id: string) {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      void save(id);
    }, SAVE_MS),
  );
}

/** Saves every photo that is opened and every change made to it. Call once at start-up. */
export function keepLibrary() {
  void navigator.storage?.persist?.().catch(() => {});
  // Leaving the app must not cost the last change: save at once whatever was still waiting.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    for (const [id, timer] of timers) {
      clearTimeout(timer);
      void save(id);
    }
    timers.clear();
  });
  useStore.subscribe((state, before) => {
    if (state.photos === before.photos) return;
    const old = new Map(before.photos.map((p) => [p.id, p]));
    for (const photo of state.photos) {
      const was = old.get(photo.id);
      if (!was ? !known.has(photo.id) : was.edit !== photo.edit || was.thumb !== photo.thumb) later(photo.id);
    }
  });
}

/** Forgets a photo for good: out of the library and out of the editor. */
export async function removeSaved(id: string) {
  clearTimeout(timers.get(id));
  known.delete(id);
  useStore.getState().removePhoto(id);
  await deletePhoto(id);
}
