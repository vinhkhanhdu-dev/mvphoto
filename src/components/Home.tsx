import { Cable, Camera, FolderOpen, IdCard, ImagePlus, Info, Share2, Smartphone, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  clearExports,
  clearPhotos,
  deleteExport,
  listExports,
  listPhotos,
  openSaved,
  removeSaved,
  wasEdited,
  type SavedExport,
  type SavedPhoto,
} from '../library';
import { forget, isNative, shareFiles } from '../media';
import { useStore } from '../store';
import { Choice } from './controls';
import { LibrarySkeleton } from './Loading';
import { LicenseLine } from './License';
import { VersionLine } from './Update';
import { Welcome } from './Welcome';

type View = 'photos' | 'exports';
type Sort = 'recent' | 'name' | 'size';

const SORTS: { value: Sort; label: string }[] = [
  { value: 'recent', label: 'Mới nhất' },
  { value: 'name', label: 'Tên' },
  { value: 'size', label: 'Dung lượng' },
];

const bytes = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;

function when(time: number) {
  const date = new Date(time);
  const clock = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return `Hôm nay ${clock}`;
  if (days === 1) return `Hôm qua ${clock}`;
  return date.toLocaleDateString('vi-VN');
}

/** A picture kept as a Blob, shown through an address that is given back when it goes away. */
function Thumb({ blob }: { blob: Blob | null }) {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url ? <img src={url} alt="" loading="lazy" /> : <span className="lib-blank" />;
}

/**
 * Where the app starts: the photos being worked on, ready to pick up again, and what was
 * exported. A first visit in a browser, with nothing to show yet, gets the introduction.
 */
export function Home(props: { onBrowse: () => void; onShoot: () => void; onTether: () => void; onId: () => void; onOpen: () => void }) {
  const { onBrowse, onShoot, onTether, onId, onOpen } = props;
  const [intro, setIntro] = useState(false);
  // A place of its own in the browser's history, so that the phone's Back button leaves it again.
  const showIntro = () => {
    history.pushState({ intro: true }, '');
    setIntro(true);
  };
  useEffect(() => {
    const back = () => setIntro(false);
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      if (history.state?.intro) history.back();
    };
  }, []);
  const [photos, setPhotos] = useState<SavedPhoto[] | null>(null);
  const [exports, setExports] = useState<SavedExport[]>([]);
  const [view, setView] = useState<View>('photos');
  const [sort, setSort] = useState<Sort>('recent');
  // Photos opened in this sitting reach the library a moment later; their count says when to look again.
  const opened = useStore((s) => s.photos.length);

  const load = async () => {
    try {
      const [p, e] = await Promise.all([listPhotos(), listExports()]);
      setPhotos(p);
      setExports(e.sort((a, b) => b.at - a.at));
    } catch (e) {
      console.warn(e);
      setPhotos([]);
    }
  };
  useEffect(() => {
    void load();
    const again = setTimeout(() => void load(), 1200);
    return () => clearTimeout(again);
  }, [opened]);

  const sorted = useMemo(() => {
    const list = [...(photos ?? [])];
    if (sort === 'name') return list.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    if (sort === 'size') return list.sort((a, b) => b.file.size - a.file.size);
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [photos, sort]);

  if (!photos) return <LibrarySkeleton />;
  const first = !photos.length && !exports.length;
  if (intro || first)
    return <Welcome onBrowse={onBrowse} onShoot={onShoot} onTether={onTether} onId={onId} onBack={first ? undefined : () => history.back()} />;

  const total = photos.reduce((sum, p) => sum + p.file.size, 0);
  const remove = async (photo: SavedPhoto) => {
    if (!confirm(`Xóa "${photo.name}" khỏi thư viện? Bản chỉnh của ảnh này cũng mất.`)) return;
    forget(photo.id);
    await removeSaved(photo.id);
    await load();
  };
  const removeAll = async () => {
    if (view === 'photos') {
      if (!confirm(`Xóa cả ${photos.length} ảnh và bản chỉnh khỏi thư viện?`)) return;
      for (const p of photos) {
        forget(p.id);
        useStore.getState().removePhoto(p.id);
      }
      await clearPhotos();
    } else {
      if (!confirm('Xóa toàn bộ lịch sử xuất? Các file đã xuất vẫn còn trong máy.')) return;
      await clearExports();
    }
    await load();
  };

  const tools = [
    { icon: ImagePlus, title: 'Mở ảnh', text: 'Chọn từ máy, hoặc kéo thả vào đây', onClick: onBrowse },
    { icon: Camera, title: 'Chụp ảnh', text: 'Dùng camera của thiết bị này', onClick: onShoot },
    { icon: IdCard, title: 'Ảnh thẻ, giấy tờ', text: '3x4, 4x6, hộ chiếu, visa', onClick: onId },
    isNative
      ? { icon: Cable, title: 'Kết nối máy ảnh', text: 'Chụp và nhận ảnh trực tiếp', onClick: onTether }
      : { icon: Smartphone, title: 'Chụp bằng điện thoại', text: 'Ảnh chuyển thẳng về đây', onClick: onTether },
  ];

  return (
    <main className="home">
      <header className="home-head">
        <div>
          <h2>Thư viện</h2>
          <p>
            {photos.length} ảnh · {bytes(total)} trên máy này
          </p>
        </div>
        <button className="home-intro" onClick={showIntro}>
          <Info size={16} aria-hidden /> Giới thiệu
        </button>
      </header>

      <ul className="home-tools">
        {tools.map(({ icon: Icon, title, text, onClick }, i) => (
          <li key={title}>
            <button className="home-tool" data-main={i === 0 || undefined} onClick={onClick}>
              <span aria-hidden>
                <Icon size={20} />
              </span>
              <b>{title}</b>
              <small>{text}</small>
            </button>
          </li>
        ))}
      </ul>

      <div className="home-bar">
        <Choice
          label="Xem"
          options={[
            { value: 'photos' as View, label: `Đang chỉnh (${photos.length})` },
            { value: 'exports' as View, label: `Đã xuất (${exports.length})` },
          ]}
          value={view}
          onChange={setView}
        />
        {view === 'photos' && photos.length > 1 && (
          <label className="home-sort">
            Sắp xếp
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {(view === 'photos' ? photos.length : exports.length) > 0 && (
          <button className="link" onClick={() => void removeAll()}>
            Xóa tất cả
          </button>
        )}
      </div>

      {view === 'photos' &&
        (sorted.length ? (
          <ul className="lib-grid">
            {sorted.map((p) => (
              <li key={p.id}>
                <button
                  className="lib-card"
                  onClick={() => {
                    openSaved(p);
                    onOpen();
                  }}
                >
                  <Thumb blob={p.thumb} />
                  <b title={p.name}>{p.name}</b>
                  <span>
                    {when(p.updatedAt)} · {bytes(p.file.size)}
                  </span>
                  {wasEdited(p) && <i className="lib-edited">Đã chỉnh</i>}
                </button>
                <button className="icon lib-remove" aria-label={`Xóa ${p.name}`} title="Xóa khỏi thư viện" onClick={() => void remove(p)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="home-empty">
            <FolderOpen size={30} aria-hidden />
            <b>Chưa có ảnh nào</b>
            <span>Ảnh bạn mở sẽ được giữ ở đây cùng bản chỉnh, lần sau mở lại là làm tiếp được.</span>
          </div>
        ))}

      {view === 'exports' &&
        (exports.length ? (
          <ul className="lib-list">
            {exports.map((x) => (
              <li key={x.id}>
                <Thumb blob={x.thumb} />
                <div>
                  <b title={x.name}>{x.name}</b>
                  <span>
                    {x.width} × {x.height} · {bytes(x.bytes)} · {when(x.at)}
                  </span>
                </div>
                {x.uri && (
                  <button className="icon" aria-label={`Chia sẻ ${x.name}`} title="Chia sẻ" onClick={() => void shareFiles([x.uri!])}>
                    <Share2 size={16} />
                  </button>
                )}
                <button
                  className="icon"
                  aria-label={`Xóa ${x.name} khỏi lịch sử`}
                  title="Xóa khỏi lịch sử"
                  onClick={() => void deleteExport(x.id).then(load)}
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="home-empty">
            <Share2 size={30} aria-hidden />
            <b>Chưa xuất ảnh nào</b>
            <span>Mỗi lần xuất ảnh sẽ được ghi lại ở đây{isNative ? ', kèm nút chia sẻ lại' : ''}.</span>
          </div>
        ))}

      <VersionLine />
      <LicenseLine />
    </main>
  );
}
