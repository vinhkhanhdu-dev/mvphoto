import { Flower2, Leaf, LogIn, Shuffle, Snowflake, Sun, Sparkles, TreeDeciduous, X, type LucideIcon } from 'lucide-react';
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_EDIT } from '../engine/edit';
import { Renderer } from '../engine/renderer';
import { NO_SEASON, SEASON_KINDS, SEASONS, type SeasonKind } from '../engine/season';
import { askCodex, signIn } from '../idphoto';
import { getAnalysis, getSmallPreview, importFiles, isNative } from '../media';
import { seasonByAi } from '../seasonAi';
import { currentPhoto, useEdit, useStore } from '../store';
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
            Chưa tải được mô hình AI nên chưa đổi mùa được. Kiểm tra kết nối mạng rồi thử lại.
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
          </>
        ) : (
          <p className="hint">Chọn một mùa: cây lá, bầu trời và ánh sáng đổi theo mùa ngay trên máy, người trong ảnh giữ nguyên.</p>
        )}
      </Section>
      {!isNative && <AiSeason kind={on ? (season.kind as SeasonKind) : null} />}
    </>
  );
});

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

async function start(photoId: string, kind: SeasonKind) {
  const photo = useStore.getState().photos.find((p) => p.id === photoId);
  if (!photo || job) return;
  const stop = new AbortController();
  job = { photoId, kind, since: Date.now(), stop };
  problem = null;
  tell();
  try {
    const { file, people } = await seasonByAi(photo, kind, stop.signal);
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
  const photoId = useStore((s) => s.currentId);
  const running = useJob();
  const failed = useProblem();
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
  const mine = running && running.photoId === photoId;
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
      ) : running ? (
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
        <button className="primary wide" disabled={!kind || !photoId} onClick={() => photoId && kind && void start(photoId, kind)}>
          <Sparkles size={16} aria-hidden /> {kind ? `Vẽ mùa ${SEASONS[kind].label.toLowerCase()} bằng AI` : 'Chọn một mùa ở trên trước'}
        </button>
      )}
      {failed && !running && (
        <p className="note note-error" role="alert">
          {failed}
        </p>
      )}
      {codex?.installed && (
        <p className="hint">
          AI vẽ lại cả khung cảnh cho giống thật hơn (hoa, lá, tuyết thật), khoảng một phút. Ảnh gửi tới OpenAI bằng tài khoản ChatGPT của bạn; kết quả là một ảnh mới đúng kích thước ảnh gốc trong thư viện, ảnh gốc giữ nguyên. Người trong ảnh được giữ lại từ ảnh gốc, không bị AI vẽ lại.
        </p>
      )}
    </Section>
  );
}
