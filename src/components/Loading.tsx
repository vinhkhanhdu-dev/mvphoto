// What shows while there is something to wait for. All of it moves by transform and opacity,
// which the browser animates on its own even while the page is busy.
import { Aperture, Check } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { useStore, type AnalysisStatus, type Photo } from '../store';

export const Shutter = ({ size = 18 }: { size?: number }) => <Aperture className="shutter-spin" size={size} aria-hidden />;

/** The photo's own thumbnail, blurred, standing in until the photo is ready. */
export function Ghost({ photo, ready, style }: { photo: Photo; ready: boolean; style: CSSProperties }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    setGone(false);
    if (!ready) return;
    const timer = setTimeout(() => setGone(true), 450); // once the photo has faded in on top
    return () => clearTimeout(timer);
  }, [ready, photo.id]);
  if (gone) return null;
  return (
    <div className="ghost" style={style} aria-hidden>
      {photo.thumb && <img src={photo.thumb} alt="" />}
      {!ready && <i />}
    </div>
  );
}

/** Laid over the photo while faces are looked for. */
export const FaceSearch = () => (
  <div className="search" aria-hidden>
    <i className="search-line" />
    <b data-at="tl" />
    <b data-at="tr" />
    <b data-at="bl" />
    <b data-at="br" />
  </div>
);

/** Says how the search for faces is going, and for a moment how it went. */
export function SearchNote({ status }: { status: AnalysisStatus | undefined }) {
  const state = status?.state;
  const [was, setWas] = useState(state);
  const [found, setFound] = useState<number | null>(null);
  if (state !== was) {
    setWas(state);
    setFound(was === 'running' && state === 'done' ? status!.faces : null);
  }
  useEffect(() => {
    if (found === null) return;
    const timer = setTimeout(() => setFound(null), 1800);
    return () => clearTimeout(timer);
  }, [found]);
  if (state === 'running') {
    const loading = status?.progress !== undefined && status.progress < 1;
    return (
      <p className="stage-note load-note" role="status">
        <Shutter />
        {loading ? `Tải mô hình AI ${Math.round(status.progress! * 100)}%` : 'Đang nhận diện khuôn mặt'}
        {loading && <i style={{ transform: `scaleX(${status.progress})` }} />}
      </p>
    );
  }
  if (found === null) return null;
  return (
    <p className="stage-note load-note" data-done role="status">
      <Check size={16} aria-hidden /> {found ? `Đã nhận diện ${found} khuôn mặt` : 'Ảnh không có khuôn mặt'}
    </p>
  );
}

/** For work that is not tied to the open photo, such as reading new files. */
export function BusyNote() {
  const busy = useStore((s) => s.busy);
  if (!busy) return null;
  return (
    <div className="busy" role="status">
      <Shutter size={22} /> {busy}
    </div>
  );
}

/** The library's shape, before its photos have been read. */
export const LibrarySkeleton = () => (
  <main className="home" aria-busy>
    <div className="bone bone-title" />
    <ul className="lib-grid">
      {Array.from({ length: 8 }, (_, i) => (
        <li key={i} className="bone bone-card" />
      ))}
    </ul>
  </main>
);
