import {
  Activity,
  ArrowLeft,
  Cable,
  Camera,
  IdCard,
  ImagePlus,
  Images,
  Layers,
  MoveHorizontal,
  ScanFace,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import after from '../assets/hero-after.webp';
import before from '../assets/hero-before.webp';
import mesh from '../assets/hero-mesh.svg';
import { isNative } from '../media';
import { LicenseLine } from './License';
import { VersionLine } from './Update';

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

/** What was done to the portrait; hero-after.webp is the editor's own export with these. */
const DONE = [
  { label: 'Xóa mụn', value: 70 },
  { label: 'Làm mịn da', value: 48 },
  { label: 'Giảm quầng thâm', value: 65 },
];

/**
 * A portrait before and after, with the face mesh the editor found glowing along the divider.
 * The divider sweeps by itself until someone takes hold of it.
 */
function Preview() {
  const [at, setAt] = useState<number | null>(null);
  return (
    <div className="demo">
      <div className="demo-photo" data-held={at !== null || undefined} style={at === null ? undefined : ({ '--at': `${at}%` } as CSSProperties)}>
        <img src={before} alt="Chân dung mẫu: bên trái là ảnh gốc, bên phải là ảnh đã chỉnh" width={960} height={1200} />
        <img className="demo-after" src={after} alt="" />
        <img className="demo-mesh" src={mesh} alt="" />
        <span className="demo-tag">Gốc</span>
        <span className="demo-tag" data-after>
          Đã chỉnh
        </span>
        <i className="demo-line">
          <MoveHorizontal size={18} aria-hidden />
        </i>
        <input
          type="range"
          min={0}
          max={100}
          step={0.1}
          value={at ?? 50}
          aria-label="Kéo để so ảnh gốc với ảnh đã chỉnh"
          onChange={(e) => setAt(Number(e.target.value))}
        />
      </div>
      <ul className="chip demo-done" aria-hidden>
        {DONE.map(({ label, value }) => (
          <li key={label}>
            <b>
              {label} <span>{value}</span>
            </b>
            <span className="chip-track">
              <i style={{ width: `${value}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <div className="chip demo-swatches" aria-hidden>
        <span>
          <i style={{ background: '#c8394f' }} /> Son môi
        </span>
        <span>
          <i style={{ background: '#7a4426' }} /> Màu tóc
        </span>
        <span>
          <i style={{ background: '#1c5a45' }} /> Thay nền
        </span>
      </div>
    </div>
  );
}

/** Greets whoever has no photos yet; later it is opened from the library, with a way back to it. */
export function Welcome(props: { onBrowse: () => void; onShoot: () => void; onTether: () => void; onId: () => void; onBack?: () => void }) {
  const { onBrowse, onShoot, onTether, onId, onBack } = props;
  return (
    <main className="welcome">
      {onBack && (
        <button className="welcome-back" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden /> Thư viện
        </button>
      )}
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">
            <i /> {isNative ? 'Chỉnh ngay trên điện thoại' : 'Chạy trên trình duyệt · Không cần cài đặt'}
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
              {isNative ? <Cable size={19} aria-hidden /> : <Smartphone size={19} aria-hidden />} {isNative ? 'Kết nối máy ảnh' : 'Chụp bằng điện thoại'}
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
      <LicenseLine />
    </main>
  );
}
