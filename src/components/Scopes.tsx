import { ArrowDown, ArrowUp, ChevronDown, Layers2, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  HUE_BINS,
  LEVELS,
  VECTOR_GAIN,
  VECTOR_SIZE,
  ZONES,
  histogramPath,
  histogramPeak,
  vectorPoint,
  zones,
  type ScopeData,
} from '../engine/scopes';
import { setScopes, useScopes, type ScopeKind } from '../scopeStore';
import { currentPhoto, useStore } from '../store';
import { Choice, Section } from './controls';

const number = (v: number, digits = 1) =>
  v.toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const percent = (share: number, digits = 1) => `${number(share * 100, digits)}%`;

// ---------------------------------------------------------------- histogram

export type Channel = 'rgb' | 'l' | 'r' | 'g' | 'b';
const CHANNEL_NAMES = { r: 'Đỏ', g: 'Lục', b: 'Lam', l: 'Độ sáng' };

export function Histogram(props: { data: ScopeData; ghost?: ScopeData | null; channel?: Channel }) {
  const { data, ghost, channel = 'rgb' } = props;
  const [level, setLevel] = useState<number | null>(null);
  const shown = channel === 'rgb' ? (['r', 'g', 'b'] as const) : [channel];
  const peak = histogramPeak(...shown.map((c) => data.hist[c]));
  const { clippedLow, clippedHigh } = data.stats;

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setLevel(Math.min(LEVELS - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * LEVELS))));
  };

  return (
    <figure className="scope">
      <div className="scope-plot scope-hist">
        <svg
          viewBox="0 0 256 100"
          preserveAspectRatio="none"
          role="img"
          aria-label="Histogram: phân bố điểm ảnh từ tối (trái) đến sáng (phải)"
          onPointerMove={move}
          onPointerLeave={() => setLevel(null)}
        >
          {[64, 128, 192].map((x) => (
            <line key={x} className="scope-rule" x1={x} x2={x} y1={0} y2={100} />
          ))}
          {ghost && (
            <path className="hist-ghost" d={histogramPath(ghost.hist.l, histogramPeak(ghost.hist.l))} />
          )}
          {shown.map((c) => (
            <path key={c} className={`hist-${c}`} d={histogramPath(data.hist[c], peak)} />
          ))}
          {level !== null && <line className="scope-cursor" x1={level + 0.5} x2={level + 0.5} y1={0} y2={100} />}
        </svg>
        <i
          className="clip clip-low"
          data-on={clippedLow > 0.05 || undefined}
          title={`Bệt đen: ${number(clippedLow)}% điểm ảnh mất chi tiết vùng tối`}
        />
        <i
          className="clip clip-high"
          data-on={clippedHigh > 0.05 || undefined}
          title={`Cháy sáng: ${number(clippedHigh)}% điểm ảnh mất chi tiết vùng sáng`}
        />
      </div>
      <figcaption className="scope-read">
        {level === null ? (
          <>
            <span>Bệt đen {number(clippedLow)}%</span>
            {ghost && (
              <span className="key">
                <i className="key-ghost" /> Ảnh gốc
              </span>
            )}
            <span>Cháy sáng {number(clippedHigh)}%</span>
          </>
        ) : (
          <>
            <span>
              Mức {level} · {Math.round((level / 255) * 100)}%
            </span>
            {shown.map((c) => (
              <span key={c} className="key" title={CHANNEL_NAMES[c]}>
                <i className={`key-${c}`} /> {percent(data.hist[c][level], 2)}
              </span>
            ))}
          </>
        )}
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- waveform and parade

const WAVE_INK = { l: [226, 232, 228], r: [255, 92, 84], g: [72, 214, 122], b: [86, 148, 255] };

function paintWave(canvas: HTMLCanvasElement, data: ScopeData, parade: boolean) {
  const { w, h, wave } = data;
  canvas.width = w;
  canvas.height = LEVELS;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(w, LEVELS);
  const px = image.data;
  const third = Math.floor(w / 3);
  const lanes = parade ? (['r', 'g', 'b'] as const) : (['l'] as const);
  lanes.forEach((channel, lane) => {
    const counts = wave[channel];
    const [r, g, b] = WAVE_INK[channel];
    const width = parade ? third : w;
    const span = parade ? 3 : 1; // source columns folded into one
    const density = h * span * 0.05;
    for (let x = 0; x < width; x++) {
      for (let level = 0; level < LEVELS; level++) {
        let count = 0;
        for (let s = 0; s < span; s++) count += counts[(x * span + s) * LEVELS + level];
        if (!count) continue;
        const at = ((LEVELS - 1 - level) * w + lane * third + x) * 4;
        px[at] = r;
        px[at + 1] = g;
        px[at + 2] = b;
        px[at + 3] = 255 * (0.1 + 0.9 * (1 - Math.exp(-count / density)));
      }
    }
  });
  ctx.putImageData(image, 0, 0);
}

const IRE = [100, 75, 50, 25, 0];

export function Waveform({ data, parade = false }: { data: ScopeData; parade?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => paintWave(canvas.current!, data, parade), [data, parade]);
  return (
    <figure className="scope">
      <div className="scope-plot scope-wave">
        <canvas
          ref={canvas}
          role="img"
          aria-label={
            parade
              ? 'RGB parade: độ sáng của từng kênh đỏ, lục, lam theo chiều ngang ảnh'
              : 'Waveform: độ sáng theo chiều ngang ảnh'
          }
        />
        {IRE.map((v) => (
          <span key={v} className="scope-ire" style={{ top: `${100 - v}%` }}>
            {v}
          </span>
        ))}
      </div>
      <figcaption className="scope-read">
        {parade ? (
          (['r', 'g', 'b'] as const).map((c) => (
            <span key={c} className="key key-lane">
              <i className={`key-${c}`} /> {CHANNEL_NAMES[c]}
            </span>
          ))
        ) : (
          <>
            <span>Trái ảnh</span>
            <span>Độ sáng theo cột điểm ảnh</span>
            <span>Phải ảnh</span>
          </>
        )}
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- vectorscope

function paintVector(canvas: HTMLCanvasElement, data: ScopeData) {
  const size = VECTOR_SIZE;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  const px = image.data;
  const density = Math.max(1, (data.w * data.h) / 8000);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const count = data.vector[y * size + x];
      if (!count) continue;
      const cb = (x / (size - 1) - 0.5) / VECTOR_GAIN;
      const cr = (y / (size - 1) - 0.5) / VECTOR_GAIN;
      const at = ((size - 1 - y) * size + x) * 4;
      // Each point is drawn in the colour it stands for, at mid brightness.
      px[at] = 255 * (0.55 + 1.5748 * cr);
      px[at + 1] = 255 * (0.55 - 0.1873 * cb - 0.4681 * cr);
      px[at + 2] = 255 * (0.55 + 1.8556 * cb);
      px[at + 3] = 255 * (0.25 + 0.75 * (1 - Math.exp(-count / density)));
    }
  }
  ctx.putImageData(image, 0, 0);
}

const TARGETS = (
  [
    ['R', 1, 0, 0],
    ['Yl', 1, 1, 0],
    ['G', 0, 1, 0],
    ['Cy', 0, 1, 1],
    ['B', 0, 0, 1],
    ['Mg', 1, 0, 1],
  ] as const
).map(([name, r, g, b]) => {
  const [x, y] = vectorPoint(r * 0.75, g * 0.75, b * 0.75);
  return { name, x: x * 100, y: (1 - y) * 100 };
});
const SKIN_ANGLE = (123 * Math.PI) / 180;
const SKIN = { x: 50 + Math.cos(SKIN_ANGLE) * 47, y: 50 - Math.sin(SKIN_ANGLE) * 47 };

export function Vectorscope({ data }: { data: ScopeData }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => paintVector(canvas.current!, data), [data]);
  return (
    <figure className="scope">
      <div className="scope-plot scope-vector">
        <canvas ref={canvas} />
        <svg
          viewBox="0 0 100 100"
          role="img"
          aria-label="Vectorscope: sắc màu theo góc, độ bão hòa theo khoảng cách từ tâm"
        >
          <circle className="scope-rule" cx={50} cy={50} r={47} />
          <circle className="scope-rule" cx={50} cy={50} r={23.5} />
          <path className="scope-rule" d="M3 50H97M50 3V97" />
          <line className="scope-skin" x1={50} y1={50} x2={SKIN.x} y2={SKIN.y} />
          {TARGETS.map((t) => (
            <g key={t.name}>
              <rect className="scope-target" x={t.x - 2.5} y={t.y - 2.5} width={5} height={5} />
              <text
                className="scope-label"
                x={t.x + (t.x < 50 ? 4.5 : -4.5)}
                y={t.y + 2}
                textAnchor={t.x < 50 ? 'start' : 'end'}
              >
                {t.name}
              </text>
            </g>
          ))}
        </svg>
      </div>
      <figcaption className="scope-read">
        <span className="key">
          <i className="key-skin" /> Trục màu da
        </span>
        <span>Càng xa tâm càng bão hòa</span>
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- docked scope

const KINDS: { value: ScopeKind; label: string; title: string }[] = [
  { value: 'histogram', label: 'Histogram', title: 'Phân bố sáng tối' },
  { value: 'waveform', label: 'Waveform', title: 'Độ sáng theo chiều ngang ảnh' },
  { value: 'parade', label: 'Parade', title: 'Từng kênh đỏ, lục, lam' },
  { value: 'vector', label: 'Vector', title: 'Sắc màu và độ bão hòa' },
];

function Scope({ kind, data, ghost }: { kind: ScopeKind; data: ScopeData; ghost?: ScopeData | null }) {
  if (kind === 'histogram') return <Histogram data={data} ghost={ghost} />;
  if (kind === 'vector') return <Vectorscope data={data} />;
  return <Waveform data={data} parade={kind === 'parade'} />;
}

/** The one chart that stays in view above the tools. */
export function ScopeDock() {
  const { edited, original, kind, ghost, docked } = useScopes();
  return (
    <section className="dock" aria-label="Biểu đồ">
      <header>
        <div className="segments" role="radiogroup" aria-label="Loại biểu đồ">
          {KINDS.map((k) => (
            <button
              key={k.value}
              role="radio"
              aria-checked={kind === k.value}
              title={k.title}
              onClick={() => setScopes({ kind: k.value, docked: true })}
            >
              {k.label}
            </button>
          ))}
        </div>
        <button
          className="icon"
          aria-pressed={ghost}
          disabled={kind !== 'histogram' || !docked}
          aria-label="So với histogram ảnh gốc"
          title="So với histogram ảnh gốc"
          onClick={() => setScopes({ ghost: !ghost })}
        >
          <Layers2 size={15} />
        </button>
        <button
          className="icon dock-toggle"
          aria-expanded={docked}
          aria-label={docked ? 'Thu gọn biểu đồ' : 'Mở biểu đồ'}
          title={docked ? 'Thu gọn biểu đồ' : 'Mở biểu đồ'}
          onClick={() => setScopes({ docked: !docked })}
        >
          <ChevronDown size={15} />
        </button>
      </header>
      {docked &&
        (edited ? (
          <Scope kind={kind} data={edited} ghost={ghost ? original : null} />
        ) : (
          <p className="scope-wait">Đang đo ảnh…</p>
        ))}
    </section>
  );
}

// ---------------------------------------------------------------- analysis tab

function Tile(props: {
  label: string;
  value: string;
  unit?: string;
  delta?: number;
  warn?: string | false;
  title: string;
}) {
  const { delta = 0 } = props;
  const Arrow = delta > 0 ? ArrowUp : ArrowDown;
  return (
    <li className="tile" title={props.title}>
      <span className="tile-label">{props.label}</span>
      <span className="tile-value">
        {props.value}
        {props.unit && <small>{props.unit}</small>}
      </span>
      <span className="tile-note">
        {props.warn ? (
          <>
            <TriangleAlert size={12} className="warn" aria-hidden /> {props.warn}
          </>
        ) : Math.abs(delta) >= 0.05 ? (
          <>
            <Arrow size={12} aria-hidden /> {number(Math.abs(delta))} so với gốc
          </>
        ) : (
          'Như ảnh gốc'
        )}
      </span>
    </li>
  );
}

function Tiles({ data, base }: { data: ScopeData; base: ScopeData | null }) {
  const s = data.stats;
  const o = base?.stats ?? s;
  return (
    <ul className="tiles">
      <Tile label="Độ sáng" value={number(s.mean)} unit="%" delta={s.mean - o.mean} title="Độ sáng trung bình của cả ảnh" />
      <Tile label="Tương phản" value={number(s.contrast)} delta={s.contrast - o.contrast} title="Độ lệch chuẩn của độ sáng: càng cao ảnh càng tương phản" />
      <Tile label="Bão hòa" value={number(s.saturation)} unit="%" delta={s.saturation - o.saturation} title="Độ bão hòa màu trung bình" />
      <Tile label="Dải tông" value={`${Math.round(s.low)}–${Math.round(s.high)}`} unit="%" delta={s.high - s.low - (o.high - o.low)} title="Khoảng độ sáng chứa 98% điểm ảnh" />
      <Tile label="Cháy sáng" value={number(s.clippedHigh)} unit="%" delta={s.clippedHigh - o.clippedHigh} warn={s.clippedHigh > 1 && 'Mất chi tiết'} title="Phần ảnh trắng xóa, không còn chi tiết" />
      <Tile label="Bệt đen" value={number(s.clippedLow)} unit="%" delta={s.clippedLow - o.clippedLow} warn={s.clippedLow > 1 && 'Mất chi tiết'} title="Phần ảnh đen kịt, không còn chi tiết" />
    </ul>
  );
}

function ZoneBar({ label, shares }: { label: string; shares: number[] }) {
  return (
    <>
      <span className="zone-name">{label}</span>
      <div className="zone-bar">
        {shares.map((share, i) => (
          <i
            key={i}
            className={`zone-${i}`}
            style={{ flexGrow: share }}
            title={`${ZONES[i].label}: ${percent(share)}`}
          />
        ))}
      </div>
    </>
  );
}

function Zones({ data, base }: { data: ScopeData; base: ScopeData | null }) {
  const now = zones(data.hist.l);
  return (
    <div className="zones">
      {base && <ZoneBar label="Gốc" shares={zones(base.hist.l)} />}
      <ZoneBar label="Đã chỉnh" shares={now} />
      <ul className="zone-legend">
        {ZONES.map((z, i) => (
          <li key={z.label}>
            <i className={`zone-${i}`} />
            {z.label}
            <b>{percent(now[i], 0)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

const HUE_NAMES = ['Đỏ', 'Cam', 'Vàng', 'Vàng lục', 'Lục', 'Lục lơ', 'Lơ', 'Thiên thanh', 'Lam', 'Tím', 'Hồng tím', 'Hồng'];

function Hues({ data }: { data: ScopeData }) {
  const peak = Math.max(...data.hues) || 1;
  if (!data.hues.some(Boolean)) return <p className="hint">Ảnh gần như không có màu.</p>;
  return (
    <div className="hues">
      <div className="hue-bars">
        {Array.from(data.hues, (share, i) => {
          const hue = (i * 360) / HUE_BINS;
          return (
            <i
              key={i}
              style={{ height: `${Math.max(2, (share / peak) * 100)}%`, background: `hsl(${hue} 72% 58%)` }}
              title={`${HUE_NAMES[Math.round(hue / 30) % 12]} (${hue}°): ${percent(share)}`}
            />
          );
        })}
      </div>
      <div className="hue-axis" aria-hidden>
        {['Đỏ', 'Vàng', 'Lục', 'Lơ', 'Lam', 'Hồng tím'].map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
    </div>
  );
}

function Palette({ data }: { data: ScopeData }) {
  const set = useStore((s) => s.set);
  const copy = (hex: string) =>
    void navigator.clipboard?.writeText(hex).then(
      () => set({ notice: `Đã chép mã màu ${hex}.` }),
      () => {},
    );
  return (
    <div className="palette">
      <div className="palette-bar">
        {data.colors.map((c) => (
          <i
            key={c.hex}
            style={{ flexGrow: Math.max(c.share, 0.04), background: c.hex }}
            title={`${c.hex}: ${percent(c.share, 0)}`}
          />
        ))}
      </div>
      <ul>
        {data.colors.map((c) => (
          <li key={c.hex}>
            <button onClick={() => copy(c.hex)} title="Nhấp để chép mã màu">
              <i style={{ background: c.hex }} />
              <code>{c.hex.toUpperCase()}</code>
              <b>{percent(c.share, 0)}</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const fileSize = (bytes: number) =>
  bytes >= 1048576 ? `${number(bytes / 1048576)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

function PhotoInfo() {
  const photo = useStore(currentPhoto);
  const faces = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  if (!photo) return null;
  const rows: [string, ReactNode][] = [
    ['Tên file', photo.name],
    ['Kích thước', `${photo.width} × ${photo.height} px`],
    ['Độ phân giải', `${number((photo.width * photo.height) / 1e6)} MP`],
    ['Dung lượng', fileSize(photo.file.size)],
    ['Định dạng', (photo.name.split('.').pop() ?? '').toUpperCase() || photo.file.type],
    [
      'Khuôn mặt',
      faces?.state === 'done' ? String(faces.faces) : faces?.state === 'running' ? 'Đang nhận diện…' : 'Chưa nhận diện',
    ],
    ['Bước chỉnh sửa', String(photo.past.length)],
  ];
  return (
    <dl className="facts">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const CHANNELS: { value: Channel; label: string }[] = [
  { value: 'rgb', label: 'RGB' },
  { value: 'l', label: 'Độ sáng' },
  { value: 'r', label: 'Đỏ' },
  { value: 'g', label: 'Lục' },
  { value: 'b', label: 'Lam' },
];

export function AnalysisPanel() {
  const edited = useScopes((s) => s.edited);
  const original = useScopes((s) => s.original);
  const [channel, setChannel] = useState<Channel>('rgb');
  if (!edited) return <p className="note">Đang đo ảnh…</p>;
  return (
    <>
      <Section title="Tổng quan">
        <Tiles data={edited} base={original} />
      </Section>
      <Section title="Vùng sáng tối">
        <Zones data={edited} base={original} />
      </Section>
      <Section title="Histogram">
        <Choice label="Kênh màu" options={CHANNELS} value={channel} onChange={setChannel} />
        <Histogram data={edited} ghost={original} channel={channel} />
      </Section>
      <Section title="Waveform">
        <Waveform data={edited} />
      </Section>
      <Section title="RGB Parade">
        <Waveform data={edited} parade />
      </Section>
      <Section title="Vectorscope">
        <Vectorscope data={edited} />
      </Section>
      <Section title="Phân bố sắc màu">
        <Hues data={edited} />
      </Section>
      <Section title="Màu chủ đạo">
        <Palette data={edited} />
      </Section>
      <Section title="Thông tin ảnh">
        <PhotoInfo />
      </Section>
    </>
  );
}
