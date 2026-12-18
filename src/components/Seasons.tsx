import { Brush, Check, Eraser, Flower2, Leaf, LogIn, Monitor, RotateCcw, ShieldCheck, Shuffle, Smartphone, Snowflake, Sun, Sparkles, TreeDeciduous, X, type LucideIcon } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { cleanAddress, computerReady, connect, forgetComputer, LinkError, savedComputer, UNREACHABLE, type Computer } from '../aiLink';
import type { Analysis } from '../engine/analyze';
import { DEFAULT_EDIT, type Stroke } from '../engine/edit';
import { checkKeep, peopleMask, protectionOf, type KeepCheck } from '../engine/protect';
import { Renderer } from '../engine/renderer';
import { NO_SEASON, SEASON_KINDS, SEASONS, type SeasonKind } from '../engine/season';
import { askCodex, signIn } from '../idphoto';
import { getAnalysis, getSmallPreview, importFiles, isNative } from '../media';
import { seasonByAi } from '../seasonAi';
import { currentPhoto, REGION_BRUSH_MAX, REGION_BRUSH_MIN, useEdit, useStore } from '../store';
import { useMobile } from '../useMobile';
import { Section, Slider } from './controls';
import { Shutter } from './Loading';

export const SEASON_ICONS: Record<SeasonKind, LucideIcon> = { spring: Flower2, summer: Sun, autumn: Leaf, winter: Snowflake };

const swatch = (kind: SeasonKind) => {
  const [a, b, c] = SEASONS[kind].colors;
  return `radial-gradient(55% 45% at 30% 40%, ${a}, transparent 70%), radial-gradient(50% 45% at 72% 62%, ${b}, transparent 72%), linear-gradient(160deg, ${b}, ${c})`;
};

/** The photo in each season, small, once the AI has found its people and sky. */
function usePreviews(seed: number) {
  const photo = useStore(currentPhoto);
  const status = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  const [urls, setUrls] = useState<Partial<Record<SeasonKind, string>>>({});
  const done = status?.state === 'done';
  useEffect(() => {
    if (photo && !status) void getAnalysis(photo).catch(() => {});
  }, [photo?.id, status]);
  useEffect(() => {
    setUrls({});
    if (!photo || !done) return;
    let stale = false;
    const renderer = new Renderer(document.createElement('canvas'));
    void (async () => {
      const [bitmap, analysis] = await Promise.all([getSmallPreview(photo, 240), getAnalysis(photo)]);
      if (stale) return bitmap.close();
      renderer.setSource(bitmap);
      renderer.setAnalysis(analysis);
      const made: Partial<Record<SeasonKind, string>> = {};
      for (const kind of SEASON_KINDS) {
        renderer.render({ ...DEFAULT_EDIT, season: { ...NO_SEASON, kind, seed } });
        made[kind] = (renderer.canvas as HTMLCanvasElement).toDataURL('image/jpeg', 0.85);
      }
      bitmap.close();
      if (!stale) setUrls(made);
    })()
      .catch(console.error)
      .finally(() => renderer.destroy());
    return () => {
      stale = true;
    };
  }, [photo?.id, done, seed]);
  return urls;
}

/** The trees, sky and light of another season, on this device; people stay as they are. */
export const SeasonPanel = memo(function SeasonPanel() {
  const season = useEdit().season ?? NO_SEASON;
  const setSeason = useStore((s) => s.setSeason);
  const status = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  const previews = usePreviews(season.seed);
  const on = season.kind !== 'none';
  return (
    <>
      <Section
        title="Bốn mùa"
        icon={TreeDeciduous}
        action={
          on && (
            <button className="link" onClick={() => setSeason({ kind: 'none' })}>
              Bỏ hiệu ứng
            </button>
          )
        }
      >
        {status?.state === 'running' && (
          <p className="note" role="status">
            Đang tìm người, cây lá và bầu trời trong ảnh…
          </p>
        )}
        {status?.state === 'error' && (
          <p className="note note-error" role="alert">
            {isNative
              ? 'Không chạy được bộ nhận diện người nên chưa đổi mùa được. Hãy đóng rồi mở lại ứng dụng.'
              : 'Chưa tải được mô hình AI nên chưa đổi mùa được. Kiểm tra kết nối mạng rồi thử lại.'}
          </p>
        )}
        <div className="seasons" role="radiogroup" aria-label="Chọn mùa">
          {SEASON_KINDS.map((kind) => {
            const Icon = SEASON_ICONS[kind];
            const url = previews[kind];
            return (
              <button key={kind} role="radio" aria-checked={season.kind === kind} data-season={kind} onClick={() => setSeason({ kind: season.kind === kind ? 'none' : kind })}>
                <i style={url ? { backgroundImage: `url(${url})` } : { background: swatch(kind) }} data-ready={url ? '' : undefined}>
                  <Icon size={15} aria-hidden />
                </i>
                {SEASONS[kind].label}
              </button>
            );
          })}
        </div>
        {on ? (
          <>
            <p className="hint">{SEASONS[season.kind as SeasonKind].note}</p>
            <Slider label="Mức độ" min={0} max={100} def={NO_SEASON.amount} value={season.amount} onChange={(amount) => setSeason({ amount })} />
            <Slider label={SEASONS[season.kind as SeasonKind].fall} min={0} max={100} def={NO_SEASON.fall} value={season.fall} onChange={(fall) => setSeason({ fall })} />
            <button className="wide" onClick={() => setSeason({ seed: season.seed + 1 })}>
              <Shuffle size={15} aria-hidden /> Đổi kiểu hoa lá
            </button>
            <KeepPart keep={season.keep ?? []} />
          </>
        ) : (
          <p className="hint">Chọn một mùa: cây lá, bầu trời và ánh sáng đổi theo mùa ngay trên máy, người trong ảnh giữ nguyên.</p>
        )}
      </Section>
      {isNative ? <PhoneAiSeason kind={on ? (season.kind as SeasonKind) : null} /> : <AiSeason kind={on ? (season.kind as SeasonKind) : null} />}
    </>
  );
});

// ---------------------------------------------------------------- the part kept as it is

/** How much of the photo the seasons keep, and whether that looks right; null until the analysis is in. */
function useKeep(keep: Stroke[]): { share: number; faces: number; check: KeepCheck } | null {
  const photo = useStore(currentPhoto);
  const done = useStore((s) => (s.currentId ? s.analysis[s.currentId]?.state === 'done' : false));
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  useEffect(() => {
    setAnalysis(null);
    if (!photo || !done) return;
    let stale = false;
    getAnalysis(photo).then((a) => stale || setAnalysis(a), () => {});
    return () => {
      stale = true;
    };
  }, [photo?.id, done]);
  const base = useMemo(() => analysis && peopleMask(analysis), [analysis]);
  return useMemo(() => {
    if (!analysis || !base) return null;
    const { share } = protectionOf(analysis, keep, base);
    const faces = analysis.faces.length;
    return { share, faces, check: checkKeep({ share }, faces) };
  }, [analysis, base, keep]);
}

/** What the seasons keep exactly as it is, and the brushes to paint it right. */
function KeepPart({ keep }: { keep: Stroke[] }) {
  const state = useKeep(keep);
  const keepBrush = useStore((s) => s.keepBrush);
  const setKeepBrush = useStore((s) => s.setKeepBrush);
  const clearKeep = useStore((s) => s.clearKeep);
  const mobile = useMobile();
  // The brush is laid down when the tool is left.
  useEffect(() => () => useStore.getState().setKeepBrush({ paint: null }), []);
  if (!state) return null;
  const pct = Math.max(1, Math.round(state.share * 100));
  const message: Record<KeepCheck, string> = {
    ok: `Giữ nguyên ${state.faces} người (${pct}% ảnh): không ánh sáng mùa, không hoa lá hay tuyết rơi lên người.`,
    'no-people': 'Không thấy người trong ảnh: đổi mùa cho cả cảnh.',
    'no-faces': `Không thấy khuôn mặt nào nhưng ${pct}% ảnh đang được giữ nguyên. Có thể AI nhầm núi, đá… là người: bấm "Sửa vùng giữ nguyên" để xem và xóa bớt.`,
    empty: `Thấy ${state.faces} khuôn mặt nhưng chưa tách được người khỏi nền. Hãy tô vùng giữ nguyên bằng cọ.`,
    'nearly-all': `Gần như cả ảnh (${pct}%) đang được giữ nguyên nên mùa hầu như không đổi. Hãy xóa bớt bằng cọ "Cho đổi mùa".`,
  };
  const warn = state.check !== 'ok' && state.check !== 'no-people';
  return (
    <div className="season-keep">
      <p className={warn ? 'note note-warn' : 'hint'} role={warn ? 'alert' : undefined}>
        <ShieldCheck size={13} aria-hidden /> {message[state.check]}
      </p>
      {keepBrush.paint ? (
        <>
          <div className="region-tools">
            <button aria-pressed={keepBrush.paint === 'keep'} onClick={() => setKeepBrush({ paint: 'keep' })} title="Tô thêm vào vùng giữ nguyên">
              <Brush size={16} aria-hidden /> Giữ nguyên
            </button>
            <button aria-pressed={keepBrush.paint === 'free'} onClick={() => setKeepBrush({ paint: 'free' })} title="Xóa bớt khỏi vùng giữ nguyên">
              <Eraser size={16} aria-hidden /> Cho đổi mùa
            </button>
          </div>
          <Slider label="Cỡ cọ" min={REGION_BRUSH_MIN} max={REGION_BRUSH_MAX} def={60} value={keepBrush.size} onChange={(size) => setKeepBrush({ size })} />
          <p className="hint">
            Phần tô xanh giữ nguyên như ảnh gốc.{' '}
            {mobile ? 'Quét ngón tay lên ảnh, hai ngón để phóng to.' : 'Quét chuột lên ảnh, phím [ và ] đổi cỡ cọ.'} Nút hoàn tác bỏ từng nét.
          </p>
          <div className="season-keep-end">
            <button disabled={!keep.length} onClick={clearKeep} title="Bỏ mọi nét đã tô, về vùng AI tìm được">
              <RotateCcw size={15} aria-hidden /> Về vùng AI tìm
            </button>
            <button className="primary" onClick={() => setKeepBrush({ paint: null })}>
              <Check size={15} aria-hidden /> Xong
            </button>
          </div>
        </>
      ) : (
        <button className="wide" onClick={() => setKeepBrush({ paint: 'keep' })}>
          <ShieldCheck size={15} aria-hidden /> Sửa vùng giữ nguyên{keep.length ? ` (${keep.length} nét)` : ''}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- drawn anew by AI

/** One photo with Codex at a time; it carries on while the user looks at other tools. */
interface Job {
  photoId: string;
  kind: SeasonKind;
  since: number;
  stop: AbortController;
}
let job: Job | null = null;
let problem: string | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const useJob = () => useSyncExternalStore(subscribe, () => job);
const useProblem = () => useSyncExternalStore(subscribe, () => problem);

async function start(photoId: string, kind: SeasonKind, computer?: Computer) {
  const photo = useStore.getState().photos.find((p) => p.id === photoId);
  if (!photo || job) return;
  const stop = new AbortController();
  job = { photoId, kind, since: Date.now(), stop };
  problem = null;
  tell();
  try {
    const { file, people } = await seasonByAi(photo, kind, stop.signal, computer);
    const before = new Set(useStore.getState().photos.map((p) => p.id));
    await importFiles([file]);
    const added = useStore.getState().photos.find((p) => !before.has(p.id));
    if (added) {
      useStore.getState().open(added.id);
      useStore.getState().set({
        notice:
          `Đã thêm "${added.name}" vào thư viện. Ảnh gốc giữ nguyên.` +
          (people === 'kept' ? ' Người trong ảnh giữ đúng như ảnh gốc.' : people === 'moved' ? ' AI vẽ lệch khung, nên người trong ảnh là do AI vẽ.' : ''),
      });
    }
  } catch (e) {
    if (e instanceof LinkError && e.kind === 'unpaired') unpair();
    if (!stop.signal.aborted) problem = e instanceof Error ? e.message : 'Codex không vẽ được ảnh này.';
  } finally {
    job = null;
    tell();
  }
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <>{Math.round((now - since) / 1000)} giây</>;
}

/** The same season drawn anew by OpenAI through Codex: more real, but a minute and a new photo. */
function AiSeason({ kind }: { kind: SeasonKind | null }) {
  const [codex, setCodex] = useState<{ installed: boolean; ready: boolean } | null>(null);
  const [signingIn, setSigningIn] = useState<AbortController | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void askCodex().then((c) => alive.current && setCodex(c));
    return () => void (alive.current = false);
  }, []);
  const logIn = async () => {
    const stop = new AbortController();
    setSigningIn(stop);
    const ok = await signIn(stop.signal).catch(() => false);
    if (!alive.current) return;
    setSigningIn(null);
    if (ok) setCodex({ installed: true, ready: true });
  };
  return (
    <Section title="Vẽ lại bằng AI" icon={Sparkles} open={false}>
      {!codex ? (
        <p className="hint">Đang kiểm tra Codex…</p>
      ) : !codex.installed ? (
        <p className="hint">Chỉ dùng được khi mở KVPhoto trên máy tính đã cài Codex CLI. Hiệu ứng ở trên vẫn dùng được ở mọi nơi.</p>
      ) : !codex.ready ? (
        <>
          <button className="primary wide" disabled={!!signingIn} onClick={() => void logIn()}>
            {signingIn ? <Shutter size={16} /> : <LogIn size={16} aria-hidden />} {signingIn ? 'Đang chờ bạn đăng nhập trên trình duyệt' : 'Đăng nhập OpenAI'}
          </button>
          {signingIn && (
            <button className="link" onClick={() => signingIn.abort()}>
              Hủy đăng nhập
            </button>
          )}
        </>
      ) : (
        <DrawButton kind={kind} />
      )}
      {codex?.installed && <p className="hint">{AI_HINT}</p>}
      {codex?.ready && <ShareWithPhones />}
    </Section>
  );
}

const AI_HINT =
  'AI vẽ lại cả khung cảnh cho giống thật hơn (hoa, lá, tuyết thật), khoảng một phút. Ảnh gửi tới OpenAI bằng tài khoản ChatGPT trên máy tính; kết quả là một ảnh mới đúng kích thước ảnh gốc trong thư viện, ảnh gốc giữ nguyên. Người trong ảnh được giữ lại từ ảnh gốc, không bị AI vẽ lại.';

/** Draw, or what is being drawn; and why the last one failed. */
function DrawButton({ kind, computer }: { kind: SeasonKind | null; computer?: Computer }) {
  const photoId = useStore((s) => s.currentId);
  const running = useJob();
  const failed = useProblem();
  const mine = running && running.photoId === photoId;
  return (
    <>
      {running ? (
        <div className="season-ai-busy" role="status">
          <Shutter size={18} />
          <span>
            {mine ? `Đang vẽ mùa ${SEASONS[running.kind].label.toLowerCase()}` : 'Đang vẽ một ảnh khác'} · <Elapsed since={running.since} />
          </span>
          <button className="icon" aria-label="Hủy" title="Hủy" onClick={() => running.stop.abort()}>
            <X size={16} />
          </button>
        </div>
      ) : (
        <>
          <p className="note note-warn">
            Ảnh sẽ được gửi qua Internet tới OpenAI{computer ? ' (qua máy tính)' : ''}. Bốn mùa ở trên làm ngay trên máy, không gửi ảnh đi.
          </p>
          <button className="primary wide" disabled={!kind || !photoId} onClick={() => photoId && kind && void start(photoId, kind, computer)}>
            <Sparkles size={16} aria-hidden /> {kind ? `Vẽ mùa ${SEASONS[kind].label.toLowerCase()} bằng AI` : 'Chọn một mùa ở trên trước'}
          </button>
        </>
      )}
      {failed && !running && (
        <p className="note note-error" role="alert">
          {failed}
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------- the computer's AI for phones

interface Sharing {
  on: boolean;
  code?: string;
  addresses?: string[];
  phones?: string[];
  drawn?: number;
  busy?: number;
  ended?: 'locked' | 'idle' | 'port' | null;
}
const SHARE_URL = `${import.meta.env.BASE_URL}api/openai/share`;
const ENDED = {
  locked: 'Đã tự dừng chia sẻ vì có người nhập sai mã nhiều lần. Bật lại sẽ có mã mới.',
  idle: 'Đã tự dừng chia sẻ sau 3 giờ không dùng.',
  port: 'Không mở được cổng 47822 cho điện thoại; có thể một chương trình khác đang dùng cổng này.',
};

/** On the computer: lets the app on a phone on the same Wi-Fi draw with this computer's AI. */
function ShareWithPhones() {
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    let alive = true;
    const look = () =>
      fetch(SHARE_URL)
        .then((r) => r.json() as Promise<Sharing>)
        .then((s) => alive && setSharing(s))
        .catch(() => {});
    void look();
    const timer = setInterval(look, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const turn = async (on: boolean) => {
    setAsking(true);
    const s = await fetch(`${SHARE_URL}?on=${on ? 1 : 0}`, { method: 'POST' })
      .then((r) => r.json() as Promise<Sharing>)
      .catch(() => null);
    setAsking(false);
    if (s) setSharing(s);
  };
  if (!sharing) return null;
  return (
    <div className="season-share">
      <h4>
        <Smartphone size={15} aria-hidden /> Cho điện thoại dùng
      </h4>
      {sharing.on ? (
        <>
          <p className="hint">Trên điện thoại (cùng Wi-Fi), mở app KVPhoto, tab Bốn mùa, phần "Vẽ lại bằng AI", rồi nhập:</p>
          <dl className="season-share-code">
            <dt>Địa chỉ</dt>
            <dd>{sharing.addresses?.length ? sharing.addresses.join(' hoặc ') : 'Máy tính chưa vào Wi-Fi'}</dd>
            <dt>Mã</dt>
            <dd className="code">{sharing.code}</dd>
          </dl>
          <p className="hint" role="status">
            {sharing.busy ? `Đang vẽ ${sharing.busy} ảnh cho điện thoại. ` : ''}
            {sharing.phones?.length ? `Đã kết nối: ${sharing.phones.join(', ')}. Đã vẽ ${sharing.drawn ?? 0} ảnh.` : 'Chưa có điện thoại nào kết nối.'} Nếu
            Windows hỏi về tường lửa, hãy cho phép ở mạng riêng (Private). Giữ trang này và máy tính bật trong lúc vẽ.
          </p>
          <button className="wide" disabled={asking} onClick={() => void turn(false)}>
            Dừng chia sẻ
          </button>
        </>
      ) : (
        <>
          {sharing.ended && (
            <p className="note" role="status">
              {ENDED[sharing.ended]}
            </p>
          )}
          <p className="hint">Điện thoại có app KVPhoto cùng Wi-Fi sẽ vẽ được bằng AI qua máy tính này, dùng lượt của tài khoản ChatGPT trên máy này. Cần một mã để kết nối.</p>
          <button className="wide" disabled={asking} onClick={() => void turn(true)}>
            {asking ? <Shutter size={15} /> : <Smartphone size={15} aria-hidden />} Cho điện thoại dùng AI của máy này
          </button>
        </>
      )}
    </div>
  );
}

const LAST_COMPUTER = 'editphoto.ai.lastComputer';
let computer: Computer | null = savedComputer();
function unpair() {
  forgetComputer();
  computer = null;
  tell();
}
const useComputer = () => useSyncExternalStore(subscribe, () => computer);
/** This phone's model, for the computer to show who is connected. */
const phoneName = () => navigator.userAgent.match(/Android [\d.]+; ([^;)]+)/)?.[1]?.replace(/ Build.*$/, '').trim() || 'Điện thoại';

/** On the phone: the AI of a computer on the same Wi-Fi that lets it. */
function PhoneAiSeason({ kind }: { kind: SeasonKind | null }) {
  const paired = useComputer();
  const running = useJob();
  const [address, setAddress] = useState(() => localStorage.getItem(LAST_COMPUTER) ?? '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState<boolean | null>(null);
  const host = cleanAddress(address);
  useEffect(() => {
    if (!paired) return;
    let alive = true;
    setReady(null);
    computerReady(paired)
      .then((r) => alive && setReady(r))
      .catch((e) => {
        if (!alive) return;
        if (e instanceof LinkError && e.kind === 'unpaired') unpair();
        setReady(false);
        setProblem(e instanceof Error ? e.message : UNREACHABLE);
      });
    return () => void (alive = false);
  }, [paired]);
  const pair = async (e: FormEvent) => {
    e.preventDefault();
    if (!host || code.length !== 6) return;
    setBusy(true);
    setProblem('');
    try {
      localStorage.setItem(LAST_COMPUTER, host);
      computer = await connect(host, code, phoneName());
      setCode('');
      tell();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : UNREACHABLE);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Vẽ lại bằng AI" icon={Sparkles} open={false}>
      {paired ? (
        <>
          <p className="season-ai-computer">
            <Monitor size={15} aria-hidden />
            <span>
              Qua máy tính <b>{paired.name}</b> ({paired.address})
            </span>
            {!running && (
              <button className="link" onClick={unpair}>
                Ngắt
              </button>
            )}
          </p>
          {ready === false && !running ? (
            <>
              <p className="note note-error" role="alert">
                {problem || 'Codex trên máy tính chưa đăng nhập OpenAI. Hãy đăng nhập ở tab Bốn mùa trên máy tính.'}
              </p>
              <button className="wide" onClick={() => (setProblem(''), setReady(null), void computerReady(paired).then(setReady, (e) => (setReady(false), setProblem(e instanceof Error ? e.message : UNREACHABLE))))}>
                Thử lại
              </button>
            </>
          ) : (
            <DrawButton kind={kind} computer={paired} />
          )}
          <p className="hint">{AI_HINT} Máy tính phải bật trong lúc vẽ.</p>
        </>
      ) : (
        <>
          <p className="hint">
            Dùng AI của máy tính đang mở KVPhoto và cùng Wi-Fi: trên máy tính, mở tab Bốn mùa, phần "Vẽ lại bằng AI", bấm <b>Cho điện thoại dùng AI của máy này</b>, rồi nhập địa chỉ và mã hiện ở đó.
          </p>
          {problem && (
            <p className="note note-error" role="alert">
              {problem}
            </p>
          )}
          <form className="tether-pair" onSubmit={(e) => void pair(e)}>
            <label>
              Địa chỉ máy tính
              <input inputMode="decimal" placeholder="192.168.1.10" autoComplete="off" value={address} onChange={(e) => setAddress(e.target.value)} />
            </label>
            <label>
              Mã 6 số
              <input inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </label>
            <button className="primary" disabled={busy || !host || code.length !== 6}>
              {busy ? <Shutter size={16} /> : <Monitor size={16} aria-hidden />} Kết nối
            </button>
          </form>
        </>
      )}
    </Section>
  );
}
