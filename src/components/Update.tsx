import { Download, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isNative } from '../media';
import { APP_VERSION, UPDATE_REPO, findUpdate, openUpdate, skip, wasSkipped, type Release } from '../update';

/** Looks for a newer release when the Android app starts and offers it once per version. */
export function UpdateBanner() {
  const [release, setRelease] = useState<Release | null>(null);
  useEffect(() => {
    // A web page is always the newest version already; only an installed app can fall behind.
    if (!isNative) return;
    findUpdate()
      .then((r) => r && !wasSkipped(r.version) && setRelease(r))
      .catch(console.warn);
  }, []);
  if (!release) return null;
  return <UpdateCard release={release} onClose={() => setRelease(null)} />;
}

function UpdateCard({ release, onClose }: { release: Release; onClose: () => void }) {
  return (
    <div className="update" role="alertdialog" aria-labelledby="update-title">
      <button className="icon update-close" aria-label="Đóng" onClick={onClose}>
        <X size={15} />
      </button>
      <b id="update-title">Đã có phiên bản {release.version}</b>
      <span>Bạn đang dùng bản {APP_VERSION}.</span>
      {release.notes && <p>{release.notes}</p>}
      <div className="update-actions">
        <button
          onClick={() => {
            skip(release.version);
            onClose();
          }}
        >
          Để sau
        </button>
        <button className="primary" onClick={() => openUpdate(release)}>
          <Download size={16} aria-hidden /> {isNative && release.apk ? 'Tải bản cập nhật' : 'Xem bản mới'}
        </button>
      </div>
    </div>
  );
}

/** The version in use, with a way to check for a newer one by hand. */
export function VersionLine() {
  const [state, setState] = useState<'idle' | 'checking' | 'latest' | 'failed'>('idle');
  const [release, setRelease] = useState<Release | null>(null);
  const check = async () => {
    setState('checking');
    try {
      const found = await findUpdate();
      setRelease(found);
      setState(found ? 'idle' : 'latest');
    } catch (e) {
      console.warn(e);
      setState('failed');
    }
  };
  return (
    <p className="version">
      Phiên bản {APP_VERSION}
      {UPDATE_REPO && (
        <button className="link" disabled={state === 'checking'} onClick={() => void check()}>
          <RefreshCw size={13} aria-hidden data-spin={state === 'checking' || undefined} />
          {state === 'checking' ? 'Đang kiểm tra…' : 'Kiểm tra cập nhật'}
        </button>
      )}
      <span role="status">
        {state === 'latest' && 'Bạn đang dùng bản mới nhất.'}
        {state === 'failed' && 'Chưa kiểm tra được, hãy thử lại khi có mạng.'}
      </span>
      {release && <UpdateCard release={release} onClose={() => setRelease(null)} />}
    </p>
  );
}
