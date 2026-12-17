import {
  Camera,
  CircleUserRound,
  Clapperboard,
  Crop as CropIcon,
  IdCard,
  ImageDown,
  MessageCircle,
  ThumbsUp,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { centredCrop, outputSize } from '../engine/math';
import { exportPhotos, isNative, type ExportOptions } from '../media';
import { currentPhoto, useStore } from '../store';
import { Choice, Slider } from './controls';

type Scope = 'current' | 'selected' | 'all';

/** Where the photo is going decides its size, shape and weight, so that is the question asked. */
interface Purpose extends ExportOptions {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  /** The shape that fills the screen there, as width / height. */
  aspect?: [w: number, h: number];
}

const PURPOSES: Purpose[] = [
  { id: 'original', label: 'Bản gốc', hint: 'Lưu trữ, in ảnh', icon: ImageDown, format: 'jpeg', quality: 95, maxSize: 0, suffix: '-edit' },
  { id: 'facebook', label: 'Facebook', hint: 'Bài đăng, album', icon: ThumbsUp, format: 'jpeg', quality: 90, maxSize: 2048, suffix: '-facebook' },
  { id: 'instagram', label: 'Instagram', hint: 'Bài đăng 4:5', icon: Camera, format: 'jpeg', quality: 90, maxSize: 1350, suffix: '-instagram', aspect: [4, 5] },
  { id: 'capcut', label: 'CapCut, TikTok', hint: 'Dọc 9:16, Story, Reels', icon: Clapperboard, format: 'jpeg', quality: 95, maxSize: 1920, suffix: '-capcut', aspect: [9, 16] },
  { id: 'chat', label: 'Zalo, Messenger', hint: 'File nhẹ, gửi nhanh', icon: MessageCircle, format: 'jpeg', quality: 82, maxSize: 1600, suffix: '-zalo' },
  { id: 'avatar', label: 'Ảnh đại diện', hint: 'Vuông 1:1', icon: CircleUserRound, format: 'jpeg', quality: 92, maxSize: 1080, suffix: '-avatar', aspect: [1, 1] },
];
const SIZES = [4096, 2048, 1920, 1600, 1350, 1080];

export function ExportDialog({ onId }: { onId: () => void }) {
  const { photos, selected } = useStore.getState();
  const photo = useStore(currentPhoto);
  const set = useStore((s) => s.set);
  const setCrop = useStore((s) => s.setCrop);
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [scope, setScope] = useState<Scope>(selected.length > 1 ? 'selected' : 'current');
  const transparent = photo?.edit.bg.mode === 'transparent';
  const [purpose, setPurpose] = useState<Purpose | null>(PURPOSES[0]);
  const [options, setOptions] = useState<ExportOptions>({
    ...PURPOSES[0],
    format: transparent ? 'png' : 'jpeg',
  });
  const [done, setDone] = useState<number | null>(null);
  const busy = done !== null;
  // Changing a setting by hand leaves the purpose behind.
  const patch = (p: Partial<ExportOptions>) => {
    setOptions((o) => ({ ...o, ...p }));
    setPurpose(null);
  };
  const choose = (p: Purpose) => {
    setPurpose(p);
    // A cut-out background only survives in a format that keeps it.
    setOptions({ format: transparent ? 'png' : p.format, quality: p.quality, maxSize: p.maxSize, suffix: p.suffix });
  };

  useEffect(() => {
    dialog.current!.showModal();
    // Otherwise the first card takes the focus ring and reads as a second pick.
    dialog.current!.querySelector<HTMLElement>('.primary')?.focus();
    return () => abort.current?.abort();
  }, []);

  const targets =
    scope === 'all' ? photos : scope === 'selected' ? photos.filter((p) => selected.includes(p.id)) : photo ? [photo] : [];
  const scopes: { value: Scope; label: string }[] = [
    { value: 'current', label: 'Ảnh đang mở' },
    ...(selected.length ? [{ value: 'selected' as const, label: `Đã chọn (${selected.length})` }] : []),
    ...(photos.length > 1 ? [{ value: 'all' as const, label: `Tất cả (${photos.length})` }] : []),
  ];

  // What the open photo will come out as.
  let [width, height] = photo ? outputSize(photo.width, photo.height, photo.edit.crop) : [0, 0];
  const k = options.maxSize ? Math.min(1, options.maxSize / Math.max(width, height, 1)) : 1;
  [width, height] = [Math.round(width * k), Math.round(height * k)];
  const want = purpose?.aspect;
  const misfit = !!want && !!height && Math.abs(width / height / (want[0] / want[1]) - 1) > 0.02;

  const run = async () => {
    abort.current = new AbortController();
    const { signal } = abort.current;
    setDone(0);
    try {
      const failed = await exportPhotos(targets, options, setDone, signal);
      if (signal.aborted) return;
      set({
        exporting: false,
        notice: failed.length
          ? `Đã xuất ${targets.length - failed.length} ảnh. Không xuất được: ${failed.join(', ')}.`
          : `Đã xuất ${targets.length} ảnh${isNative ? ' vào thư mục Pictures/EditPhoto' : ''}.`,
      });
    } catch (e) {
      console.error(e);
      set({ exporting: false, notice: `Xuất ảnh thất bại: ${String(e)}` });
    }
  };

  return (
    <dialog ref={dialog} className="export" onClose={() => set({ exporting: false })} aria-labelledby="export-title">
      <h2 id="export-title">Bạn dùng ảnh này để làm gì?</h2>
      <div className="purposes" role="radiogroup" aria-labelledby="export-title">
        {PURPOSES.map((p) => (
          <button key={p.id} role="radio" aria-checked={purpose?.id === p.id} disabled={busy} onClick={() => choose(p)}>
            <p.icon size={20} aria-hidden />
            <b>{p.label}</b>
            <span>{p.hint}</span>
          </button>
        ))}
        <button
          disabled={busy}
          onClick={() => {
            set({ exporting: false });
            onId();
          }}
        >
          <IdCard size={20} aria-hidden />
          <b>Ảnh thẻ</b>
          <span>3x4, 4x6, thay phông</span>
        </button>
      </div>

      {photo && (
        <p className="export-size">
          Ảnh xuất ra: <b>{width} × {height} px</b>, {options.format === 'jpeg' ? 'JPG' : options.format.toUpperCase()}
          {targets.length > 1 && ' (ảnh đang mở)'}
        </p>
      )}
      {photo && want && misfit && (
        <p className="export-fit">
          {purpose.label} hiển thị đẹp nhất ở khung {want[0]}:{want[1]}.
          <button
            disabled={busy}
            onClick={() => setCrop(centredCrop(photo.width, photo.height, photo.edit.crop, want[0] / want[1]))}
          >
            <CropIcon size={15} aria-hidden /> Cắt ảnh đang mở về {want[0]}:{want[1]}
          </button>
        </p>
      )}

      {scopes.length > 1 && <Choice label="Phạm vi" options={scopes} value={scope} onChange={setScope} disabled={busy} />}

      <details className="export-more" open={purpose === null || undefined}>
        <summary>Tùy chỉnh định dạng và kích thước</summary>
        <Choice
          label="Định dạng"
          options={[
            { value: 'jpeg', label: 'JPG' },
            { value: 'png', label: 'PNG' },
            { value: 'webp', label: 'WebP' },
          ]}
          value={options.format}
          onChange={(format) => patch({ format })}
          disabled={busy}
        />
        {options.format !== 'png' && (
          <Slider label="Chất lượng" min={50} max={100} def={92} value={options.quality} onChange={(quality) => patch({ quality })} disabled={busy} />
        )}
        <label className="field">
          Cạnh dài nhất
          <select value={options.maxSize} onChange={(e) => patch({ maxSize: Number(e.target.value) })} disabled={busy}>
            <option value={0}>Giữ kích thước gốc</option>
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s} px
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Thêm vào tên file
          <input value={options.suffix} onChange={(e) => patch({ suffix: e.target.value.replace(/[\\/:*?"<>|]/g, '') })} disabled={busy} />
        </label>
      </details>

      {busy && (
        <div role="status">
          <progress max={targets.length} value={done} /> {done} / {targets.length}
        </div>
      )}
      <div className="export-actions">
        <button onClick={() => dialog.current!.close()}>{busy ? 'Hủy' : 'Đóng'}</button>
        <button className="primary" disabled={busy || !targets.length} onClick={() => void run()}>
          {targets.length > 1 ? `Xuất ${targets.length} ảnh${isNative ? '' : ' (ZIP)'}` : 'Xuất ảnh'}
        </button>
      </div>
    </dialog>
  );
}
