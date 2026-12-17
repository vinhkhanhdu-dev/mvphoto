import {
  Activity,
  Camera,
  IdCard,
  ImagePlus,
  Images,
  Layers,
  ScanFace,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Upload,
} from 'lucide-react';

const FEATURES = [
  { icon: ScanFace, title: 'Chân dung AI', text: 'Mịn da, xóa mụn, sáng mắt, thon mặt. Tự nhận diện khuôn mặt.' },
  { icon: Sparkles, title: 'Trang điểm', text: 'Son môi, lens mắt, phấn mắt, má hồng và màu tóc.' },
  { icon: SlidersHorizontal, title: 'Màu chuyên sâu', text: 'Ánh sáng, đường cong, HSL và preset màu film.' },
  { icon: Layers, title: 'Thay nền', text: 'Làm mờ, đổi màu, ghép ảnh khác hoặc tách nền trong suốt.' },
  { icon: Activity, title: 'Biểu đồ', text: 'Histogram, waveform, RGB parade và vectorscope.' },
  { icon: Images, title: 'Hàng loạt', text: 'Áp một kiểu chỉnh cho nhiều ảnh rồi xuất thành ZIP.' },
];

const STATS = [
  { value: '478', label: 'điểm mốc trên mỗi khuôn mặt' },
  { value: 'GPU', label: 'xem trước tức thì bằng WebGL2' },
  { value: '100%', label: 'xử lý trên máy, ảnh không tải đi đâu' },
];

const LIPS = ['#c21f33', '#e8697a', '#f0623e', '#7a2a55'];
const BARS = [10, 16, 28, 46, 62, 50, 38, 44, 58, 72, 54, 36, 24, 15, 9];

// The face in the picture is a mesh, as the editor sees one: rings of points, wide at the
// cheekbones and tapering to the chin, tied into triangles.
const CX = 160;
const CY = 176;
const SPOKES = 22;
const ring = (scale: number) =>
  Array.from({ length: SPOKES }, (_, i) => {
    const t = (i / SPOKES) * Math.PI * 2 - Math.PI / 2;
    const sin = Math.sin(t);
    const taper = sin > 0 ? 1 - 0.3 * sin * sin : 1;
    return [CX + 72 * scale * Math.cos(t) * taper, CY + 94 * scale * sin + (1 - scale) * 8];
  });
const RINGS = [1, 0.77, 0.54, 0.3].map(ring);
const at = ([x, y]: number[]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
const MESH = RINGS.map((points, k) => {
  const inner = RINGS[k + 1];
  const loop = `M${points.map(at).join('L')}Z`;
  if (!inner) return loop;
  return loop + points.map((q, i) => `M${at(q)}L${at(inner[i])}L${at(points[(i + 1) % SPOKES])}`).join('');
}).join('');
const FACE = `M${RINGS[0].map(at).join('L')}Z`;

function FaceScan() {
  return (
    <svg viewBox="0 0 320 400" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="scan-bust" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2dff8f" stopOpacity="0.16" />
          <stop offset="1" stopColor="#2dff8f" stopOpacity="0.02" />
        </linearGradient>
        <radialGradient id="scan-face" cx="0.5" cy="0.38" r="0.7">
          <stop offset="0" stopColor="#7df9ff" stopOpacity="0.2" />
          <stop offset="1" stopColor="#2dff8f" stopOpacity="0.04" />
        </radialGradient>
      </defs>
      <path className="scan-outline" fill="url(#scan-bust)" d="M34 400c0-56 40-84 92-92 10-2 12-10 12-32h44c0 22 2 30 12 32 52 8 92 36 92 92z" />
      <path fill="#07100d" d={FACE} />
      <path fill="url(#scan-face)" d={FACE} />
      <path className="scan-mesh" d={MESH} />
      <path
        className="scan-feature"
        d="M112 150q18-10 36-3M172 147q18-7 36 3M116 168q16-11 32 0q-16 10-32 0zM172 168q16-11 32 0q-16 10-32 0zM160 172v32l-10 9h20l-10-9M138 236q11-7 22-2q11-5 22 2q-22 16-44 0zM138 236h44"
      />
      {[132, 188].map((x) => (
        <g key={x} className="scan-iris">
          <circle cx={x} cy="168" r="4.5" />
          <circle cx={x} cy="168" r="11" />
        </g>
      ))}
      {RINGS.flatMap((points, k) =>
        points.map((q, i) => (
          <circle key={`${k}-${i}`} className="scan-node" data-lit={(i * 7 + k * 3) % 9 === 0 || undefined} cx={q[0]} cy={q[1]} r={k ? 1.1 : 1.7} />
        )),
      )}
    </svg>
  );
}

function Preview() {
  return (
    <div className="mock" aria-hidden>
      <div className="mock-photo">
        <FaceScan />
        <i className="scan-line" />
        <i className="scan-corner" data-at="tl" />
        <i className="scan-corner" data-at="tr" />
        <i className="scan-corner" data-at="bl" />
        <i className="scan-corner" data-at="br" />
        <span className="scan-tag" data-at="tl">FACE MESH</span>
        <span className="scan-tag" data-at="tr">
          <i /> 478 PTS
        </span>
        <span className="scan-tag" data-at="bl">WEBGL2 · GPU</span>
      </div>
      <div className="chip chip-scope">
        <b>Histogram</b>
        <span className="chip-bars">
          {BARS.map((h, i) => (
            <i key={i} style={{ height: `${h}%` }} />
          ))}
        </span>
      </div>
      <div className="chip chip-lips">
        <b>Son môi</b>
        <span className="chip-dots">
          {LIPS.map((c, i) => (
            <i key={c} style={{ background: c }} data-on={i === 0 || undefined} />
          ))}
        </span>
      </div>
      <div className="chip chip-slider">
        <b>
          Làm mịn da <span>62</span>
        </b>
        <span className="chip-track">
          <i />
        </span>
      </div>
    </div>
  );
}

import { VersionLine } from './Update';

export function Welcome({ onBrowse, onShoot, onTether, onId }: { onBrowse: () => void; onShoot: () => void; onTether: () => void; onId: () => void }) {
  return (
    <main className="welcome">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">
            <i /> Chạy trên trình duyệt · Không cần cài đặt
          </p>
          <h2>
            Ảnh chân dung chuẩn studio, <em>chỉnh trong vài chạm</em>
          </h2>
          <p className="lead">
            Retouch da, đổi màu son, tóc và lens mắt, cân màu bằng biểu đồ như dân chuyên, rồi xuất
            hàng loạt. Tất cả ở một nơi.
          </p>
          <div className="hero-actions">
            <button className="primary" onClick={onBrowse}>
              <ImagePlus size={19} aria-hidden /> Chọn ảnh để bắt đầu
            </button>
            <button className="hero-shoot" onClick={onShoot}>
              <Camera size={19} aria-hidden /> Chụp ảnh
            </button>
            <button className="hero-shoot" onClick={onId}>
              <IdCard size={19} aria-hidden /> Ảnh thẻ 3x4, 4x6
            </button>
            <button className="hero-shoot" onClick={onTether}>
              <Smartphone size={19} aria-hidden /> Chụp bằng điện thoại
            </button>
            <span className="hero-drop">
              <Upload size={15} aria-hidden /> hoặc kéo thả ảnh vào đây
            </span>
          </div>
          <ul className="stats">
            {STATS.map(({ value, label }) => (
              <li key={value}>
                <b>{value}</b>
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>
        <Preview />
      </section>

      <ul className="features">
        {FEATURES.map(({ icon: Icon, title, text }, i) => (
          <li key={title}>
            <small aria-hidden>{String(i + 1).padStart(2, '0')}</small>
            <span className="feature-icon">
              <Icon size={19} aria-hidden />
            </span>
            <b>{title}</b>
            <span>{text}</span>
          </li>
        ))}
      </ul>
      <p className="hint">
        JPG, PNG, WebP, AVIF và RAW (CR2, CR3, NEF, ARW, DNG, RAF…). Chọn được nhiều ảnh cùng lúc.
      </p>
      <VersionLine />
    </main>
  );
}
