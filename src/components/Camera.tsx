import { Cable, Check, Grid3x3, RotateCcw, Smartphone, SwitchCamera, Timer, VideoOff, X, Zap, ZapOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cameraProblem, hasTorch, listCameras, openCamera, setTorch, stopCamera, takePicture, type Facing } from '../camera';
import { SEASON_HINT, SEASON_KINDS, SEASONS, type SeasonKind } from '../engine/season';
import { isNative } from '../media';
import { SEASON_ICONS } from './Seasons';

const DELAYS = [0, 3, 10];
const FACING_KEY = 'editphoto.camera';
const SEASON_KEY = 'editphoto.camera.season';

/** The camera, filling the screen: frame, shoot, look at the picture, then edit it. */
const TETHER = isNative ? 'Kết nối máy ảnh' : 'Chụp bằng điện thoại';

/** With `seasons`, a season can be chosen before shooting, as on some phones: the photo opens in it. */
export function Camera({ onShot, onClose, onTether, seasons = false }: { onShot: (file: File, season: SeasonKind | null) => void; onClose: () => void; onTether?: () => void; seasons?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const alive = useRef(true);
  const [which, setWhich] = useState<{ facing: Facing; deviceId?: string }>(() => ({
    facing: localStorage.getItem(FACING_KEY) === 'environment' ? 'environment' : 'user',
  }));
  const [attempt, setAttempt] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [torch, setTorchOn] = useState(false);
  const [grid, setGrid] = useState(true);
  const [delay, setDelay] = useState(0);
  const [count, setCount] = useState(0);
  const [taking, setTaking] = useState(false);
  const [shot, setShot] = useState<{ file: File; url: string } | null>(null);
  const [season, setSeason] = useState<SeasonKind | null>(() => {
    const kept = localStorage.getItem(SEASON_KEY) as SeasonKind | null;
    return seasons && kept && SEASON_KINDS.includes(kept) ? kept : null;
  });
  const pickSeason = (kind: SeasonKind | null) => {
    setSeason(kind);
    localStorage.setItem(SEASON_KEY, kind ?? '');
  };
  const hint = season ? SEASON_HINT[season] : undefined;

  const track = stream?.getVideoTracks()[0];
  // A webcam does not say which way it faces; it faces the person using it.
  const mirrored = track?.getSettings().facingMode !== 'environment';

  useEffect(() => {
    alive.current = true;
    dialog.current!.showModal();
    return () => void (alive.current = false);
  }, []);

  useEffect(() => {
    let stale = false;
    let opened: MediaStream | null = null;
    setProblem(null);
    openCamera(which).then(
      (s) => {
        if (stale) return stopCamera(s);
        opened = s;
        // Unplugged, or taken away by the system.
        s.getVideoTracks()[0].onended = () => {
          setStream(null);
          setProblem('Camera đã bị ngắt.');
        };
        setStream(s);
        void listCameras().then((list) => !stale && setCameras(list));
      },
      (e: unknown) => {
        console.warn(e);
        if (!stale) setProblem(cameraProblem(e, isNative));
      },
    );
    return () => {
      stale = true;
      stopCamera(opened);
      setStream(null);
      setReady(false);
      setTorchOn(false);
      setCount(0);
    };
  }, [which, attempt]);

  useEffect(() => {
    video.current!.srcObject = stream;
    if (!stream) return;
    // Out of sight, let go of the camera; take it up again on return. Only once it is running:
    // the system's own permission question also hides the page.
    const away = () => {
      if (document.hidden) {
        stopCamera(stream);
        setCount(0);
      } else setAttempt((n) => n + 1);
    };
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, [stream]);

  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

  const shoot = async () => {
    if (!track || taking) return;
    setTaking(true);
    try {
      const file = await takePicture(video.current!, track, mirrored);
      if (alive.current) setShot({ file, url: URL.createObjectURL(file) });
    } catch (e) {
      console.error(e);
      if (alive.current) setProblem('Không chụp được ảnh này. Hãy thử lại.');
    } finally {
      if (alive.current) setTaking(false);
    }
  };

  useEffect(() => {
    if (!count) return;
    const timer = setTimeout(() => {
      setCount(count - 1);
      if (count === 1) void shoot();
    }, 1000);
    return () => clearTimeout(timer);
  }, [count]);

  const flip = () => {
    const now = track?.getSettings();
    if (now?.facingMode) {
      const facing = now.facingMode === 'environment' ? 'user' : 'environment';
      localStorage.setItem(FACING_KEY, facing);
      setWhich({ facing });
    } else {
      const next = (cameras.findIndex((c) => c.deviceId === now?.deviceId) + 1) % cameras.length;
      setWhich({ ...which, deviceId: cameras[next].deviceId });
    }
  };

  const toggleTorch = async () => {
    try {
      await setTorch(track!, !torch);
      setTorchOn(!torch);
    } catch (e) {
      console.warn(e);
    }
  };

  const live = ready && !!stream && !problem;
  return (
    <dialog ref={dialog} className="camera" aria-label="Chụp ảnh" onClose={onClose}>
      <header className="camera-bar">
        <button className="icon" aria-label="Đóng camera" title="Đóng" onClick={() => dialog.current!.close()}>
          <X size={22} />
        </button>
        {!shot && (
          <>
            {onTether && (
              <button aria-label={TETHER} title={TETHER} disabled={count > 0} onClick={onTether}>
                {isNative ? <Cable size={18} aria-hidden /> : <Smartphone size={18} aria-hidden />} Kết nối
              </button>
            )}
            <button
              aria-label={delay ? `Hẹn giờ ${delay} giây` : 'Hẹn giờ: tắt'}
              title="Hẹn giờ chụp"
              aria-pressed={delay > 0}
              disabled={count > 0}
              onClick={() => setDelay(DELAYS[(DELAYS.indexOf(delay) + 1) % DELAYS.length])}
            >
              <Timer size={18} aria-hidden /> {delay ? `${delay}s` : 'Tắt'}
            </button>
            <button className="icon" aria-label="Lưới bố cục" title="Lưới bố cục" aria-pressed={grid} onClick={() => setGrid(!grid)}>
              <Grid3x3 size={20} />
            </button>
            {track && hasTorch(track) && (
              <button className="icon" aria-label="Đèn" title="Đèn" aria-pressed={torch} onClick={() => void toggleTorch()}>
                {torch ? <Zap size={20} /> : <ZapOff size={20} />}
              </button>
            )}
          </>
        )}
      </header>

      <div className="camera-view">
        {/* Kept in the page while hidden: a video that is not there never gets its first frame. */}
        <div className="camera-frame" data-off={!live || !!shot || undefined}>
          <video
            ref={video}
            autoPlay
            muted
            playsInline
            data-mirrored={mirrored || undefined}
            style={hint ? { filter: hint } : undefined}
            onLoadedData={() => setReady(true)}
          />
          {grid && <i className="camera-grid" aria-hidden />}
        </div>
        {shot && <img src={shot.url} alt="Ảnh vừa chụp" style={hint ? { filter: hint } : undefined} />}
        {season && (
          <span className="camera-season" aria-hidden>
            {(() => {
              const Icon = SEASON_ICONS[season];
              return <Icon size={14} />;
            })()}{' '}
            Mùa {SEASONS[season].label.toLowerCase()}
          </span>
        )}
        {count > 0 && (
          <b key={count} className="camera-count" role="status">
            {count}
          </b>
        )}
        {taking && <i className="camera-flash" aria-hidden />}
        {!shot && !live && (
          <div className="camera-note" role="status">
            {problem ? (
              <>
                <VideoOff size={30} aria-hidden />
                <span>{problem}</span>
                <button onClick={() => setAttempt((n) => n + 1)}>Thử lại</button>
              </>
            ) : (
              <span>Đang mở camera…</span>
            )}
          </div>
        )}
      </div>

      {seasons && !shot && (
        <div className="camera-seasons" role="radiogroup" aria-label="Chụp theo mùa">
          <button role="radio" aria-checked={!season} onClick={() => pickSeason(null)}>
            Thường
          </button>
          {SEASON_KINDS.map((kind) => {
            const Icon = SEASON_ICONS[kind];
            return (
              <button key={kind} role="radio" aria-checked={season === kind} data-season={kind} onClick={() => pickSeason(season === kind ? null : kind)}>
                <Icon size={14} aria-hidden /> {SEASONS[kind].label}
              </button>
            );
          })}
        </div>
      )}
      <footer className="camera-foot">
        {shot ? (
          <>
            <button onClick={() => setShot(null)}>
              <RotateCcw size={17} aria-hidden /> Chụp lại
            </button>
            <button className="primary" autoFocus onClick={() => onShot(shot.file, season)}>
              <Check size={18} aria-hidden /> Chỉnh ảnh này
            </button>
          </>
        ) : (
          <>
            <button
              className="shutter"
              data-counting={count > 0 || undefined}
              disabled={!live || taking}
              aria-label={count ? 'Hủy hẹn giờ' : 'Chụp'}
              title={count ? 'Hủy hẹn giờ' : 'Chụp'}
              onClick={() => (count ? setCount(0) : delay ? setCount(delay) : void shoot())}
            />
            {cameras.length > 1 && (
              <button className="icon camera-flip" aria-label="Đổi camera" title="Đổi camera" disabled={!live || taking || count > 0} onClick={flip}>
                <SwitchCamera size={24} />
              </button>
            )}
          </>
        )}
      </footer>
    </dialog>
  );
}
