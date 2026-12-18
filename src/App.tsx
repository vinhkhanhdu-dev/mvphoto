import { Aperture, Camera as CameraIcon, Columns2, Download, FolderOpen, IdCard, Redo2, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Camera } from './components/Camera';
import { ExportDialog } from './components/ExportDialog';
import { Filmstrip } from './components/Filmstrip';
import { Home } from './components/Home';
import { IdPhoto } from './components/IdPhoto';
import { BusyNote } from './components/Loading';
import { Panels } from './components/Panels';
import { Presets } from './components/Presets';
import { Tether } from './components/Tether';
import { UpdateBanner } from './components/Update';
import { Viewer } from './components/Viewer';
import { isEdited } from './engine/edit';
import { exportPhoto, importFiles } from './media';
import { RAW_ACCEPT } from './raw';
import { currentPhoto, useStore } from './store';
import { useMobile } from './useMobile';

const ACCEPT = `image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif,${RAW_ACCEPT}`;

const isTyping = (e: KeyboardEvent) =>
  e.target instanceof HTMLElement &&
  e.target.matches('input:not([type=range]):not([type=file]), select, textarea');

function useShortcuts() {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (isTyping(e) || s.exporting || document.querySelector('dialog[open]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const onSlider = e.target instanceof HTMLElement && e.target.matches('input[type=range]');
      if (mod && key === 'z') e.shiftKey ? s.redo() : s.undo();
      else if (mod && key === 'y') s.redo();
      else if (mod && key === 'a') s.selectAll(true);
      else if (mod && key === 'e' && s.currentId) s.set({ exporting: true });
      else if (!mod && key === 'b' && s.currentId) {
        s.setBrush({ on: !(s.brush.on && s.tab === 'heal') });
        s.set({ tab: 'heal' });
      } else if (!mod && key === 'escape' && s.region.paint) s.setRegion({ paint: null });
      else if (!mod && key === 'escape' && s.brush.on) s.setBrush({ on: false });
      else if (!mod && s.region.paint && (key === '[' || key === ']')) s.setRegion({ size: s.region.size + (key === '[' ? -10 : 10) });
      else if (!mod && s.keepBrush.paint && s.tab === 'season' && (key === '[' || key === ']')) s.setKeepBrush({ size: s.keepBrush.size + (key === '[' ? -10 : 10) });
      else if (!mod && key === '[') s.setBrush({ size: s.brush.size - 4 });
      else if (!mod && key === ']') s.setBrush({ size: s.brush.size + 4 });
      else if (!mod && key === '\\') s.set({ showOriginal: true });
      else if (!mod && !onSlider && key === 'arrowleft') s.step(-1);
      else if (!mod && !onSlider && key === 'arrowright') s.step(1);
      else return;
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === '\\') useStore.getState().set({ showOriginal: false });
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);
}

export function App() {
  useShortcuts();
  // Only what the bar shows, so that dragging a slider does not draw the whole app again.
  const current = useStore(
    useShallow((s) => {
      const p = currentPhoto(s);
      return p ? { name: p.name, width: p.width, height: p.height, past: p.past.length, future: p.future.length } : null;
    }),
  );
  // The library is where the app starts, and a tap on the logo away at any time.
  const [home, setHome] = useState(false);
  const photo = home ? null : current;
  const compare = useStore((s) => s.compare);
  const exporting = useStore((s) => s.exporting);
  const notice = useStore((s) => s.notice);
  const { undo, redo, set } = useStore.getState();
  const input = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [tethering, setTethering] = useState(false);
  const [idFiles, setIdFiles] = useState<File[] | null>(null);
  const mobile = useMobile();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => set({ notice: null }), 7000);
    return () => clearTimeout(timer);
  }, [notice]);

  const goHome = () => {
    setHome(true);
    if (history.state?.intro) history.back(); // the introduction lies over the library
  };
  const browse = () => input.current!.click();
  const shoot = () => setShooting(true);
  const tether = () => {
    setShooting(false);
    setTethering(true);
  };
  /** Starts from what is open or picked in the editor, with the changes made there. */
  const idPhoto = async () => {
    const { photos, selected, currentId } = useStore.getState();
    const from = photo ? photos.filter((p) => (selected.length > 1 ? selected.includes(p.id) : p.id === currentId)) : [];
    const files: File[] = [];
    if (from.some((p) => isEdited(p.edit))) set({ busy: 'Đang chuẩn bị ảnh thẻ' });
    try {
      for (const p of from)
        files.push(isEdited(p.edit) ? new File([await exportPhoto(p, { format: 'jpeg', quality: 96, maxSize: 4096, suffix: '' })], p.name, { type: 'image/jpeg' }) : p.file);
    } catch (e) {
      console.error(e);
      set({ notice: 'Không mở được ảnh này để làm ảnh thẻ.' });
    } finally {
      set({ busy: null });
    }
    setIdFiles(files);
  };
  /** Adds photos and, if asked, goes straight to the first of them. */
  const add = async (files: File[], show: boolean) => {
    const before = new Set(useStore.getState().photos.map((p) => p.id));
    await importFiles(files);
    const added = useStore.getState().photos.find((p) => !before.has(p.id));
    if (!added) return false;
    if (show) useStore.getState().open(added.id);
    setHome(false);
    return true;
  };

  return (
    <div
      className="app"
      data-empty={!photo || undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        void importFiles([...e.dataTransfer.files]);
      }}
    >
      <header className="bar">
        <h1>
          <button className="brand" onClick={goHome} title="Thư viện ảnh" aria-label="KVPhoto, về thư viện ảnh">
            <span className="logo">
              <Aperture size={18} strokeWidth={2.25} aria-hidden />
            </span>
            <span className="wordmark">
              KV<b>Photo</b>
            </span>
          </button>
        </h1>
        {/* The library has its own ways to start, and nothing to undo or export yet. */}
        {photo && (
          <>
            <button onClick={browse} aria-label="Mở ảnh" title="Mở ảnh">
              <FolderOpen size={17} aria-hidden /> <span className="label">Mở ảnh</span>
            </button>
            <button onClick={shoot} aria-label="Chụp ảnh" title="Chụp ảnh bằng camera">
              <CameraIcon size={17} aria-hidden /> <span className="label">Chụp ảnh</span>
            </button>
            <button className="bar-id" onClick={() => void idPhoto()} aria-label="Ảnh thẻ" title="Làm ảnh thẻ 3x4, 4x6, thay phông giấy tờ">
              <IdCard size={17} aria-hidden /> <span className="label">Ảnh thẻ</span>
            </button>
            <div className="bar-name">
              <b>{photo.name}</b>
              <span>
                {photo.width} × {photo.height}
              </span>
            </div>
            <div className="bar-group">
              <button className="icon" disabled={!photo.past} onClick={undo} aria-label="Hoàn tác" title="Hoàn tác (Ctrl+Z)">
                <Undo2 size={17} />
              </button>
              <button className="icon" disabled={!photo.future} onClick={redo} aria-label="Làm lại" title="Làm lại (Ctrl+Shift+Z)">
                <Redo2 size={17} />
              </button>
            </div>
            <button aria-pressed={compare} aria-label="So sánh" onClick={() => set({ compare: !compare })} title="Kéo vạch để so ảnh gốc với ảnh đã chỉnh">
              <Columns2 size={17} aria-hidden /> <span className="label">So sánh</span>
            </button>
            <button className="primary" onClick={() => set({ exporting: true })} title="Xuất ảnh (Ctrl+E)">
              <Download size={16} aria-hidden /> Xuất
            </button>
          </>
        )}
      </header>

      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          void add(files, home); // in the editor, the photo being worked on stays
        }}
      />

      {photo ? (
        <>
          {!mobile && <Presets />}
          <Viewer />
          <Panels />
          <Filmstrip />
        </>
      ) : (
        <Home onBrowse={browse} onShoot={shoot} onTether={tether} onId={() => void idPhoto()} onOpen={() => setHome(false)} />
      )}

      {dropping && <div className="drop">Thả để thêm ảnh</div>}
      {exporting && <ExportDialog onId={() => void idPhoto()} />}
      {shooting && (
        <Camera
          onTether={tether}
          onClose={() => setShooting(false)}
          seasons
          onShot={(file, season) => {
            setShooting(false);
            void add([file], true).then((opened) => {
              if (!opened || !season) return;
              // Opens in the season chosen before shooting, ready to fine-tune.
              useStore.getState().setSeason({ kind: season });
              useStore.getState().set({ tab: 'season' });
            });
          }}
        />
      )}
      {idFiles && <IdPhoto files={idFiles} accept={ACCEPT} onEdit={(file) => void add([file], true)} onClose={() => setIdFiles(null)} />}
      {tethering && (
        <Tether
          onDone={(files) => {
            setTethering(false);
            if (files.length) void add(files, true);
          }}
        />
      )}
      <UpdateBanner />
      <BusyNote />
      {notice && (
        <div className="notice" role="status">
          {notice}
          <button className="icon" aria-label="Đóng thông báo" onClick={() => set({ notice: null })}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
