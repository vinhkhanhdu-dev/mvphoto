import {
  Activity,
  Ban,
  Crop as CropIcon,
  Droplets,
  Eye,
  Feather,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Maximize,
  PaintBucket,
  Pipette,
  Rainbow,
  RectangleHorizontal,
  RotateCcw,
  RotateCw,
  ScanFace,
  Bandage,
  SlidersHorizontal,
  Sparkles,
  SquareDashed,
  Spline,
  Sun,
  SwatchBook,
  WandSparkles,
  CloudSun,
  TreeDeciduous,
  type LucideIcon,
} from 'lucide-react';
import { memo, useContext, useState, type ReactNode } from 'react';
import {
  DEFAULT_CROP,
  DEFAULT_EDIT,
  HSL_COLORS,
  LINEAR_CURVE,
  PORTRAIT_GROUPS,
  keysOf,
  resetGroups,
  type BackgroundMode,
  type HslColor,
  type ParamGroup,
} from '../engine/edit';
import { centredCrop } from '../engine/math';
import { NO_SKY, SKIES, type SkyPreset } from '../engine/sky';
import { addBackgroundImage, autoToneFor, cloneLook, getAnalysis } from '../media';
import { releasePerson, settingsOf } from '../engine/regions';
import { BRUSH_MAX, BRUSH_MIN, currentPhoto, pickedPerson, useEdit, useStore, type Tab } from '../store';
import { useMobile } from '../useMobile';
import { Choice, CurveEditor, ParamSlider, Section, SectionTabs, SettingsScope, Slider, type SectionIcon } from './controls';
import { Shutter } from './Loading';
import { MakeupSections } from './Makeup';
import { ParamTiles } from './ParamTiles';
import { Presets } from './Presets';
import { PersonPicker, RegionPanel } from './Regions';
import { SeasonPanel } from './Seasons';
import { AnalysisPanel, ScopeDock } from './Scopes';

const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'presets', label: 'Preset', icon: SwatchBook },
  { id: 'season', label: 'Bốn mùa', icon: TreeDeciduous },
  { id: 'portrait', label: 'Chân dung', icon: ScanFace },
  { id: 'heal', label: 'Xóa mụn', icon: Bandage },
  { id: 'makeup', label: 'Trang điểm', icon: Sparkles },
  { id: 'color', label: 'Màu', icon: SlidersHorizontal },
  { id: 'region', label: 'Vùng', icon: SquareDashed },
  { id: 'background', label: 'Nền', icon: Layers },
  { id: 'crop', label: 'Cắt', icon: CropIcon },
  { id: 'analysis', label: 'Phân tích', icon: Activity },
];

export const Panels = memo(function Panels() {
  const tab = useStore((s) => s.tab);
  const set = useStore((s) => s.set);
  const setBrush = useStore((s) => s.setBrush);
  const brushing = useStore((s) => s.brush.on);
  const mobile = useMobile();
  // A phone starts with the tools folded away: the photo comes first.
  const [open, setOpen] = useState(false);
  const [chips, setChips] = useState<HTMLElement | null>(null);
  const [picked, setPicked] = useState<Partial<Record<Tab, string>>>({});
  // On a wide screen the presets have a column of their own.
  const tabs = mobile ? TABS : TABS.filter((t) => t.id !== 'presets');
  const shown = tabs.some((t) => t.id === tab) ? tab : 'portrait';
  const pick = (id: Tab) => {
    // On a phone, tapping the open tool again folds it away to show more of the photo.
    setOpen(!(mobile && open && id === shown));
    set({ tab: id });
    if (id === 'heal' && id !== shown) setBrush({ on: true });
  };
  const collapsed = mobile && !open;
  const sections = mobile
    ? {
        host: chips,
        active: picked[shown],
        pick: (title: string, initial?: boolean) =>
          setPicked((p) => (initial && p[shown] ? p : { ...p, [shown]: title })),
      }
    : null;
  return (
    <aside className="panels" data-collapsed={collapsed || undefined}>
      <ScopeDock />
      <div className="tabs" role="tablist" aria-label="Công cụ">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" title={label} aria-selected={shown === id && (!collapsed || (id === 'heal' && brushing))} onClick={() => pick(id)}>
            <Icon size={19} aria-hidden />
            {label}
          </button>
        ))}
      </div>
      {mobile && <div className="segs" ref={setChips} role="group" aria-label="Nhóm công cụ" />}
      <div className="panel" role="tabpanel">
        <SectionTabs.Provider value={sections}>
          {shown === 'presets' && <Presets />}
          {shown === 'season' && <SeasonPanel />}
          {shown === 'heal' && <HealPanel />}
          {shown === 'portrait' && <PortraitPanel />}
          {shown === 'makeup' && <MakeupPanel />}
          {shown === 'color' && <ColorPanel />}
          {shown === 'region' && <RegionPanel />}
          {shown === 'background' && <BackgroundPanel />}
          {shown === 'crop' && <CropPanel />}
          {shown === 'analysis' && <AnalysisPanel />}
        </SectionTabs.Provider>
      </div>
      <button
        className="grip"
        aria-expanded={open}
        aria-label={open ? 'Thu gọn bảng công cụ' : 'Mở bảng công cụ'}
        onClick={() => setOpen(!open)}
      >
        <i />
      </button>
    </aside>
  );
});

function ResetButton({ groups, label }: { groups: ParamGroup[]; label: string }) {
  const edit = useEdit();
  const change = useStore((s) => s.change);
  const picked = useStore(pickedPerson);
  const person = groups.every((g) => PORTRAIT_GROUPS.includes(g)) ? picked : undefined;
  const keys = keysOf(...groups);
  const own = person && settingsOf(edit, person)?.params;
  const dirty = person
    ? keys.some((k) => own?.[k] !== undefined)
    : keys.some((k) => edit.params[k] !== DEFAULT_EDIT.params[k]);
  if (!dirty) return null;
  return (
    <button
      className="link"
      aria-label={`Đặt lại ${label}`}
      onClick={() =>
        change((e) => (person ? releasePerson(e, person, keys) : { ...e, params: resetGroups(e.params, groups) }))
      }
    >
      Đặt lại
    </button>
  );
}

function Group(props: {
  title: string;
  icon: SectionIcon;
  group: ParamGroup;
  open?: boolean;
  disabled?: boolean;
}) {
  const mobile = useMobile();
  const keys = keysOf(props.group);
  return (
    <Section
      title={props.title}
      icon={props.icon}
      open={props.open}
      action={<ResetButton groups={[props.group]} label={props.title} />}
    >
      {mobile ? (
        <ParamTiles keys={keys} disabled={props.disabled} label={props.title} />
      ) : (
        keys.map((k) => <ParamSlider key={k} name={k} disabled={props.disabled} />)
      )}
    </Section>
  );
}

function AnalysisNote({ needsFace }: { needsFace: boolean }) {
  const photo = useStore(currentPhoto);
  const status = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  const mobile = useMobile();
  if (!photo) return null;
  if (status?.state === 'running') {
    if (mobile) return null; // the photo itself shows it, and room is short here
    return <p className="note" role="status">Đang nhận diện khuôn mặt và nền. Lần đầu sẽ tải mô hình khoảng 20 MB.</p>;
  }
  if (status?.state === 'error') {
    return (
      <p className="note note-error" role="alert">
        Chưa tải được mô hình AI nên phần này chưa có tác dụng. Kiểm tra kết nối mạng rồi thử lại.
        <button className="link" onClick={() => void getAnalysis(photo).catch(() => {})}>
          Thử lại
        </button>
      </p>
    );
  }
  if (needsFace && status?.state === 'done' && !status.faces) {
    return <p className="note">Không tìm thấy khuôn mặt trong ảnh này. Da và màu tóc vẫn chỉnh được; mắt, môi và dáng mặt thì không.</p>;
  }
  return null;
}

/** The healing brush, a tool of its own: on as soon as it is opened. */
function HealPanel() {
  const { heals } = useEdit();
  const brush = useStore((s) => s.brush);
  const { setBrush, clearHeals } = useStore.getState();
  const mobile = useMobile();
  return (
    <div className="heal">
      <div className="heal-row">
        <button aria-pressed={brush.on} onClick={() => setBrush({ on: !brush.on })}>
          <Bandage size={16} aria-hidden /> {brush.on ? 'Cọ đang bật' : 'Bật cọ'}
        </button>
        <button disabled={!heals.length} onClick={clearHeals}>
          <RotateCcw size={15} aria-hidden /> {heals.length ? `Bỏ ${heals.length} vết đã xóa` : 'Chưa xóa vết nào'}
        </button>
      </div>
      <Slider label="Cỡ cọ" min={BRUSH_MIN} max={BRUSH_MAX} def={28} value={brush.size} onChange={(size) => setBrush({ size })} />
      <p className="hint">
        {mobile
          ? 'Chạm vào mụn hoặc quét dọc vết sẹo. Hai ngón để phóng to.'
          : 'Nhấp vào mụn hoặc quét dọc vết sẹo, cọ lớn hơn vết một chút. Lăn chuột để phóng to, giữ nút giữa để di chuyển. Phím B bật tắt, [ và ] đổi cỡ.'}
      </p>
    </div>
  );
}

function PortraitPanel() {
  const status = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  const noFace = status?.state === 'done' && !status.faces;
  return (
    <>
      <AnalysisNote needsFace />
      <PersonPicker />
      <Group title="Da" icon={Feather} group="skin" />
      <Group title="Mắt và răng" icon={Eye} group="features" disabled={noFace} />
      <Group title="Dáng mặt" icon={ScanFace} group="shape" disabled={noFace} />
    </>
  );
}

function MakeupPanel() {
  const status = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  return (
    <>
      <AnalysisNote needsFace />
      <PersonPicker />
      <MakeupSections noFace={status?.state === 'done' && !status.faces} />
    </>
  );
}

/** Picks one of eight colours and moves only that one; the tracks show what each slider does to it. */
function HslMixer({ hsl, setHsl }: { hsl: HslColor; setHsl: (c: HslColor) => void }) {
  const scope = useContext(SettingsScope);
  const changed = useStore((s) =>
    HSL_COLORS.filter(({ id }) => (['Hue', 'Sat', 'Lum'] as const).some((k) => scope.get(s, `${id}${k}`) !== 0))
      .map(({ id }) => id)
      .join(' '),
  );
  const { hue, label } = HSL_COLORS.find((c) => c.id === hsl)!;
  const tracks = {
    Hue: `linear-gradient(to right, hsl(${hue - 40} 72% 55%), hsl(${hue} 72% 55%), hsl(${hue + 40} 72% 55%))`,
    Sat: `linear-gradient(to right, hsl(${hue} 0% 55%), hsl(${hue} 90% 52%))`,
    Lum: `linear-gradient(to right, hsl(${hue} 60% 14%), hsl(${hue} 68% 52%), hsl(${hue} 80% 88%))`,
  };
  return (
    <div className="hsl" style={{ '--hue': hue } as React.CSSProperties}>
      <div className="hsl-dots" role="radiogroup" aria-label="Chọn màu cần chỉnh">
        {HSL_COLORS.map((c) => (
          <button
            key={c.id}
            role="radio"
            aria-checked={hsl === c.id}
            aria-label={c.label}
            title={c.label}
            data-changed={changed.split(' ').includes(c.id) || undefined}
            style={{ '--c': `hsl(${c.hue} 72% 55%)` } as React.CSSProperties}
            onClick={() => setHsl(c.id)}
          />
        ))}
      </div>
      <p className="hsl-name">
        <i aria-hidden /> Đang chỉnh màu <b>{label}</b>
      </p>
      {(['Hue', 'Sat', 'Lum'] as const).map((k) => (
        <ParamSlider key={k} name={`${hsl}${k}`} track={tracks[k]} />
      ))}
    </div>
  );
}

function ColorPanel() {
  const photo = useStore(currentPhoto);
  const change = useStore((s) => s.change);
  const { curve } = useEdit();
  const [hsl, setHsl] = useState<HslColor>('orange');
  const auto = async () => {
    if (!photo) return;
    const tone = await autoToneFor(photo);
    if (useStore.getState().currentId !== photo.id) return;
    change((e) => ({ ...e, params: { ...e.params, ...tone } }));
  };
  return (
    <>
      <button className="wide" disabled={!photo} onClick={() => void auto()}>
        <WandSparkles size={16} aria-hidden /> Tự động cân sáng và màu
      </button>
      <Group title="Ánh sáng" icon={Sun} group="light" />
      <Group title="Màu" icon={Droplets} group="color" />
      <LookSection />
      <Section title="Đường cong" icon={Spline} open={curve !== LINEAR_CURVE}>
        <CurveEditor
          points={curve}
          onChange={(points) => change((e) => ({ ...e, curve: points }), 'curve')}
        />
      </Section>
      <Section title="Từng màu (HSL)" icon={Rainbow} open={false} action={<ResetButton groups={['hsl']} label="HSL" />}>
        <HslMixer hsl={hsl} setHsl={setHsl} />
      </Section>
      <Group title="Hiệu ứng và tông màu" icon={Film} group="effects" open={false} />
    </>
  );
}

/** Clones the colours of a reference picture onto the open photo. */
function LookSection() {
  const photo = useStore(currentPhoto);
  const change = useStore((s) => s.change);
  const set = useStore((s) => s.set);
  const look = useEdit().look ?? null;
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file || !photo) return;
    setBusy(true);
    try {
      const next = await cloneLook(photo, file);
      if (useStore.getState().currentId !== photo.id) return;
      change((e) => ({
        ...e,
        look: next,
        // Start again from a clear clone if the slider had been pulled down to nothing.
        params: e.params.lookAmount ? e.params : { ...e.params, lookAmount: DEFAULT_EDIT.params.lookAmount },
      }));
    } catch {
      set({ notice: `Không đọc được ${file.name}.` });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title="Clone màu"
      icon={Pipette}
      action={
        look && (
          <button className="link" aria-label="Bỏ clone màu" onClick={() => change((e) => ({ ...e, look: null }))}>
            Bỏ
          </button>
        )
      }
    >
      {look ? (
        <div className="look">
          <div className="look-swatches" role="img" aria-label="Các màu chính của ảnh mẫu">
            {look.swatches.map((hex, i) => (
              <i key={i} style={{ background: hex }} />
            ))}
          </div>
          <span title={look.name}>Theo màu của {look.name}</span>
        </div>
      ) : (
        <p className="hint">Chọn một ảnh có màu bạn thích. Ảnh đang mở sẽ được chỉnh sáng tối và tông màu theo ảnh đó.</p>
      )}
      <label className="wide button" aria-disabled={busy || !photo || undefined}>
        {busy ? <Shutter size={16} /> : <ImagePlus size={16} aria-hidden />} {busy ? 'Đang đọc màu…' : look ? 'Đổi ảnh mẫu' : 'Chọn ảnh mẫu'}
        <input
          type="file"
          accept="image/*"
          hidden
          disabled={busy || !photo}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            void pick(file);
          }}
        />
      </label>
      {look && <ParamSlider name="lookAmount" />}
    </Section>
  );
}

const BG_MODES: { value: BackgroundMode; label: string; icon: ReactNode }[] = [
  { value: 'none', label: 'Giữ nguyên', icon: <Ban size={15} aria-hidden /> },
  { value: 'blur', label: 'Làm mờ', icon: <Droplets size={15} aria-hidden /> },
  { value: 'color', label: 'Màu trơn', icon: <PaintBucket size={15} aria-hidden /> },
  { value: 'image', label: 'Ảnh khác', icon: <ImageIcon size={15} aria-hidden /> },
  { value: 'transparent', label: 'Trong suốt', icon: <Grid3x3 size={15} aria-hidden /> },
];
const BG_COLORS = [
  ['#ffffff', 'Trắng'],
  ['#d9d4cc', 'Be'],
  ['#8d9196', 'Xám'],
  ['#2b2d31', 'Than'],
  ['#1f6fc4', 'Xanh ảnh thẻ'],
  ['#b3261e', 'Đỏ'],
];

/** Swaps the sky for a drawn one or a picture; the AI finds where the sky is. */
function SkySection() {
  const sky = useEdit().sky ?? NO_SKY;
  const setSky = useStore((s) => s.setSky);
  const set = useStore((s) => s.set);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setSky({ kind: 'image', imageId: await addBackgroundImage(file) });
    } catch {
      set({ notice: `Không đọc được ${file.name}.` });
    }
  };
  const on = sky.kind !== 'none';
  const status = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  const noSky = status?.state === 'done' && status.sky === false;
  return (
    <Section
      title="Bầu trời"
      icon={CloudSun}
      open={on}
      action={
        on && (
          <button className="link" onClick={() => setSky({ kind: 'none' })}>
            Trả trời cũ
          </button>
        )
      }
    >
      {noSky ? (
        <p className="note">Không thấy bầu trời trong ảnh này nên chưa ghép được trời mới. Ảnh cần có khoảng trời ở phía trên.</p>
      ) : (
        on && status?.state === 'running' && <p className="note" role="status">Đang tìm bầu trời trong ảnh…</p>
      )}
      <div className="skies" role="radiogroup" aria-label="Chọn bầu trời">
        {(Object.keys(SKIES) as SkyPreset[]).map((id) => {
          const { label, top, horizon, cloud } = SKIES[id];
          return (
            <button key={id} role="radio" aria-checked={sky.kind === id} onClick={() => setSky({ kind: id })}>
              <i style={{ background: `radial-gradient(60% 34% at 30% 46%, ${cloud}, transparent 70%), radial-gradient(46% 26% at 72% 62%, ${cloud}cc, transparent 70%), linear-gradient(${top}, ${horizon})` }} />
              {label}
            </button>
          );
        })}
        <label className="button" role="radio" aria-checked={sky.kind === 'image'}>
          <i>
            <ImagePlus size={18} aria-hidden />
          </i>
          Ảnh của bạn
          <input type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
      </div>
      {on && (
        <>
          <Slider label="Độ hòa trộn" min={0} max={100} def={100} value={sky.amount} onChange={(amount) => setSky({ amount })} />
          <Slider label="Dời mây ngang" min={-100} max={100} def={0} value={sky.shift} onChange={(shift) => setSky({ shift })} />
        </>
      )}
      <p className="hint">
        AI tự tìm bầu trời rồi ghép trời mới vào, giữ nguyên người và cảnh. Muốn chỉnh màu riêng cho trời hay cảnh vật, thêm vùng Bầu trời
        hoặc Khung cảnh ở tab Vùng.
      </p>
    </Section>
  );
}

function BackgroundPanel() {
  const { bg } = useEdit();
  const setBackground = useStore((s) => s.setBackground);
  const set = useStore((s) => s.set);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setBackground({ mode: 'image', imageId: await addBackgroundImage(file) });
    } catch {
      set({ notice: `Không đọc được ${file.name}.` });
    }
  };
  return (
    <>
      <AnalysisNote needsFace={false} />
      <Section title="Nền ảnh" icon={Layers}>
        <Choice label="Kiểu nền" options={BG_MODES} value={bg.mode} onChange={(mode) => setBackground({ mode })} />
        {bg.mode === 'blur' && (
          <Slider label="Độ mờ" min={0} max={100} def={50} value={bg.blur} onChange={(blur) => setBackground({ blur })} />
        )}
        {bg.mode === 'color' && (
          <div className="swatches swatches-square">
            {BG_COLORS.map(([value, label]) => (
              <button
                key={value}
                aria-label={label}
                title={label}
                aria-pressed={bg.color === value}
                style={{ background: value }}
                onClick={() => setBackground({ color: value })}
              />
            ))}
            <input
              type="color"
              aria-label="Màu tùy chọn"
              title="Màu tùy chọn"
              value={bg.color}
              onChange={(e) => setBackground({ color: e.target.value })}
            />
          </div>
        )}
        {bg.mode === 'image' && (
          <label className="wide button">
            <ImagePlus size={16} aria-hidden /> {bg.imageId ? 'Đổi ảnh nền' : 'Chọn ảnh nền'}
            <input type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
          </label>
        )}
        {bg.mode === 'transparent' && (
          <p className="hint">Xuất PNG hoặc WebP để giữ nền trong suốt. JPG sẽ có nền trắng.</p>
        )}
      </Section>
      <SkySection />
    </>
  );
}

const ASPECTS: { label: string; value: number | null }[] = [
  { label: 'Tự do', value: null },
  { label: '1:1', value: 1 },
  { label: '4:5', value: 4 / 5 },
  { label: '5:4', value: 5 / 4 },
  { label: '2:3', value: 2 / 3 },
  { label: '3:2', value: 3 / 2 },
  { label: '3:4', value: 3 / 4 },
  { label: '9:16', value: 9 / 16 },
  { label: '16:9', value: 16 / 9 },
];

function CropPanel() {
  const photo = useStore(currentPhoto);
  const { crop } = useEdit();
  const setCrop = useStore((s) => s.setCrop);
  const change = useStore((s) => s.change);
  if (!photo) return null;
  const turn = (by: number) => {
    // A quarter turn swaps the axes, so start again from the full frame.
    const turned = { ...crop, turns: (crop.turns + by + 4) % 4, x: 0, y: 0, w: 1, h: 1 };
    setCrop(centredCrop(photo.width, photo.height, turned, crop.aspect));
  };
  return (
    <>
      <Section title="Tỉ lệ khung" icon={RectangleHorizontal}>
        <Choice
          label="Tỉ lệ khung"
          options={ASPECTS.map((a) => ({
            ...a,
            // A little frame in the shape it stands for.
            icon: a.value ? (
              <i className="ratio" style={{ aspectRatio: a.value }} />
            ) : (
              <Maximize size={14} aria-hidden />
            ),
          }))}
          value={crop.aspect}
          onChange={(a) => setCrop(centredCrop(photo.width, photo.height, crop, a))}
        />
      </Section>
      <Section title="Xoay và lật" icon={RotateCw}>
        <div className="row">
          <button onClick={() => turn(-1)} title="Xoay trái 90°" aria-label="Xoay trái 90°"><RotateCcw size={18} /></button>
          <button onClick={() => turn(1)} title="Xoay phải 90°" aria-label="Xoay phải 90°"><RotateCw size={18} /></button>
          <button aria-pressed={crop.flipH} onClick={() => setCrop({ flipH: !crop.flipH })} title="Lật ngang" aria-label="Lật ngang"><FlipVertical2 size={18} /></button>
          <button aria-pressed={crop.flipV} onClick={() => setCrop({ flipV: !crop.flipV })} title="Lật dọc" aria-label="Lật dọc"><FlipHorizontal2 size={18} /></button>
        </div>
        <Slider label="Cân thẳng (độ)" min={-45} max={45} step={0.1} def={0} value={crop.angle} onChange={(angle) => setCrop({ angle })} />
      </Section>
      <button className="wide" onClick={() => change((e) => ({ ...e, crop: DEFAULT_CROP }))}>
        Đặt lại khung cắt
      </button>
    </>
  );
}
