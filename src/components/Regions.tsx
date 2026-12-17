// The tool for areas with settings of their own, and the row to pick a person from.
import {
  Blend,
  Brush,
  Cloud,
  CircleDashed,
  Contrast,
  Eraser,
  Eye,
  Hand,
  Image as ImageIcon,
  Mountain,
  Plus,
  Power,
  RotateCcw,
  Shirt,
  SlidersHorizontal,
  SquareDashed,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { useContext, useEffect, useMemo, useState } from 'react';
import { LOCAL_KEYS, type Point, type Region, type RegionKind } from '../engine/edit';
import { MAX_REGIONS, NO_LOCAL, hasOwner, isPlain, personIndex, releasePerson, settingsOf } from '../engine/regions';
import { REGION_BRUSH_MAX, REGION_BRUSH_MIN, currentPhoto, useEdit, usePeople, useStore } from '../store';
import { useMobile } from '../useMobile';
import { ParamSlider, Section, SectionTabs, SettingsScope, Slider, type SectionIcon } from './controls';
import { CheekIcon, HairIcon } from './FaceIcons';
import { ParamTiles } from './ParamTiles';

const KINDS: Record<RegionKind, { label: string; icon: SectionIcon; hint: string }> = {
  brush: { label: 'Cọ', icon: Brush, hint: 'Tô lên chỗ cần chỉnh' },
  linear: { label: 'Chuyển dần', icon: Blend, hint: 'Đậm ở một đầu rồi nhạt dần, hợp với bầu trời' },
  radial: { label: 'Vòng tròn', icon: CircleDashed, hint: 'Vùng tròn hoặc bầu dục, hợp để làm sáng mặt' },
  person: { label: 'Người', icon: User, hint: 'AI tự chọn người' },
  background: { label: 'Nền', icon: ImageIcon, hint: 'AI tự chọn mọi thứ phía sau người' },
  skin: { label: 'Da', icon: CheekIcon, hint: 'AI tự chọn da mặt, cổ, tay' },
  hair: { label: 'Tóc', icon: HairIcon, hint: 'AI tự chọn tóc' },
  clothes: { label: 'Quần áo', icon: Shirt, hint: 'AI tự chọn quần áo' },
  sky: { label: 'Bầu trời', icon: Cloud, hint: 'AI tự chọn bầu trời. Ghép trời mây khác ở tab Nền' },
  scene: { label: 'Khung cảnh', icon: Mountain, hint: 'AI tự chọn cảnh vật: mọi thứ trừ người và bầu trời' },
};
const ORDER: RegionKind[] = ['brush', 'linear', 'radial', 'person', 'background', 'skin', 'hair', 'clothes', 'sky', 'scene'];
const COLOUR_SECTION = 'Chỉnh màu';

/** Faces to pick from, with an entry for everybody. Shown only in a photo of several people. */
function Faces(props: { value: number | null; marked?: (i: number) => boolean; onChange: (who: number | null) => void }) {
  const people = usePeople();
  if (people.length < 2) return null;
  return (
    <div className="faces" role="radiogroup" aria-label="Chỉnh cho ai">
      <button role="radio" aria-checked={props.value === null} onClick={() => props.onChange(null)}>
        <Users size={17} aria-hidden /> Tất cả
      </button>
      {people.map((p, i) => (
        <button
          key={i}
          role="radio"
          aria-checked={props.value === i}
          aria-label={`Người ${i + 1}${props.marked?.(i) ? ', đã chỉnh riêng' : ''}`}
          title={`Người ${i + 1}`}
          data-marked={props.marked?.(i) || undefined}
          onClick={() => props.onChange(i)}
        >
          <img src={p.face} alt="" draggable={false} />
          <b>{i + 1}</b>
        </button>
      ))}
    </div>
  );
}

/** Whose skin, eyes, shape and makeup the sliders below it change. */
export function PersonPicker() {
  const people = usePeople();
  const who = useStore((s) => s.who);
  const set = useStore((s) => s.set);
  const change = useStore((s) => s.change);
  const edit = useEdit();
  const mobile = useMobile();
  if (people.length < 2) return null;
  const own = who !== null && !!people[who] && !!settingsOf(edit, people[who]);
  return (
    <div className="people">
      <Faces value={who} marked={(i) => !!settingsOf(edit, people[i])} onChange={(i) => set({ who: i })} />
      {who !== null && (
        <p className="hint">
          <span>{own ? `Người ${who + 1} đang có mức riêng.` : `Đang chỉnh riêng người ${who + 1}.`}</span>
          {own && (
            <button className="link" aria-label="Dùng như mọi người" title="Bỏ mức riêng, dùng như mọi người" onClick={() => change((e) => releasePerson(e, people[who]))}>
              {mobile ? <RotateCcw size={19} aria-hidden /> : 'Dùng như mọi người'}
            </button>
          )}
        </p>
      )}
    </div>
  );
}

const nameOf = (regions: Region[], i: number) => {
  const { kind } = regions[i];
  const { label } = KINDS[kind];
  if (regions.filter((r) => r.kind === kind).length < 2) return label;
  return `${label} ${regions.slice(0, i + 1).filter((r) => r.kind === kind).length}`;
};

export function RegionPanel() {
  const photo = useStore(currentPhoto);
  const { regions } = useEdit();
  const region = useStore((s) => s.region);
  const status = useStore((s) => (s.currentId ? s.analysis[s.currentId]?.state : undefined));
  const { addRegion, changeRegion, removeRegion, setRegion } = useStore.getState();
  const people = usePeople();
  const mobile = useMobile();
  const sections = useContext(SectionTabs);
  const [adding, setAdding] = useState(false);
  const picked = regions.find((r) => r.id === region.id);

  // Opens with the last area in hand, and lays the brush down when the tool is left.
  useEffect(() => {

    if (!picked && regions.length) setRegion({ id: regions[regions.length - 1].id });
    return () => setRegion({ paint: null });
  }, [photo?.id]);

  const scope = useMemo(
    () => ({
      get: (s: ReturnType<typeof useStore.getState>, name: string) => {
        const r = currentPhoto(s)?.edit.regions.find((x) => x.id === s.region.id);
        return (r?.params ?? NO_LOCAL)[name as (typeof LOCAL_KEYS)[number]] ?? 0;
      },
      set: (name: string, value: number) => {
        const s = useStore.getState();
        const r = currentPhoto(s)?.edit.regions.find((x) => x.id === s.region.id);
        if (r) s.changeRegion(r.id, { params: { ...r.params, [name]: value } }, name);
      },
    }),
    [],
  );
  if (!photo) return null;

  const choosing = adding || !regions.length;
  const add = (kind: RegionKind) => {
    addRegion(kind);
    setAdding(false);
    // What the AI finds needs no placing, so a phone goes straight on to the sliders.
    if (KINDS[kind].hint.startsWith('AI')) sections?.pick(COLOUR_SECTION);
  };
  const painted = !!picked && (picked.kind === 'brush' || picked.strokes.length > 0);
  const paint = (mode: 'add' | 'erase') => setRegion({ paint: region.paint === mode ? null : mode });
  const waiting = status !== 'done';

  return (
    <>
      <Section title="Vùng chỉnh" icon={SquareDashed}>
        {regions.length > 0 && (
          <div className="region-list" role="group" aria-label="Các vùng trên ảnh">
            {regions.map((r, i) => {
              const { icon: Icon } = KINDS[r.kind];
              return (
                <button
                  key={r.id}
                  aria-pressed={r === picked && !adding}
                  data-off={r.off || undefined}
                  onClick={() => {
                    setAdding(false);
                    setRegion({ id: r === picked && !adding ? null : r.id, paint: null });
                  }}
                >
                  <Icon size={15} /> {nameOf(regions, i)}
                </button>
              );
            })}
            <button
              aria-expanded={choosing}
              disabled={regions.length >= MAX_REGIONS}
              title={regions.length >= MAX_REGIONS ? `Mỗi ảnh có tối đa ${MAX_REGIONS} vùng` : 'Thêm vùng'}
              onClick={() => setAdding(!adding)}
            >
              <Plus size={15} aria-hidden /> Thêm
            </button>
          </div>
        )}
        {choosing && (
          <>
            <div className="region-add" role="group" aria-label="Chọn cách tạo vùng">
              {ORDER.map((kind) => {
                const { icon: Icon, label, hint } = KINDS[kind];
                return (
                  <button key={kind} title={hint} disabled={hint.startsWith('AI') && status === 'error'} onClick={() => add(kind)}>
                    <Icon size={20} />
                    {label}
                  </button>
                );
              })}
            </div>
            <p className="hint">Chọn một vùng rồi chỉnh sáng, màu cho riêng vùng đó. Phần còn lại của ảnh giữ nguyên.</p>
          </>
        )}
        {picked && !choosing && (
          <>
            <div className="region-tools">
              <button aria-pressed={region.paint === 'add'} onClick={() => paint('add')} title="Tô thêm vào vùng">
                <Brush size={16} aria-hidden /> Tô
              </button>
              <button aria-pressed={region.paint === 'erase'} onClick={() => paint('erase')} title="Xóa bớt khỏi vùng">
                <Eraser size={16} aria-hidden /> Tẩy
              </button>
              <button className="icon" aria-pressed={region.peek} aria-label="Tô đỏ vùng đang chọn" title="Tô đỏ vùng đang chọn" onClick={() => setRegion({ peek: !region.peek })}>
                <Eye size={17} />
              </button>
              <button className="icon" aria-pressed={picked.invert} aria-label="Đảo vùng" title="Đảo vùng: chỉnh phần bên ngoài" onClick={() => changeRegion(picked.id, { invert: !picked.invert })}>
                <Contrast size={17} />
              </button>
              <button className="icon" aria-pressed={!picked.off} aria-label="Bật tắt vùng" title="Bật tắt để so trước và sau" onClick={() => changeRegion(picked.id, { off: !picked.off })}>
                <Power size={17} />
              </button>
              <button className="icon" aria-label="Bỏ vùng này" title="Bỏ vùng này" onClick={() => removeRegion(picked.id)}>
                <Trash2 size={17} />
              </button>
            </div>
            {hasOwner(picked.kind) && (
              <Faces
                value={((i) => (i < 0 ? null : i))(personIndex(people, picked.who))}
                onChange={(i) => changeRegion(picked.id, { who: i === null ? null : (people[i].at as Point) })}
              />
            )}
            {region.paint && (
              <Slider label="Cỡ cọ" min={REGION_BRUSH_MIN} max={REGION_BRUSH_MAX} def={70} value={region.size} onChange={(size) => setRegion({ size })} />
            )}
            {(painted || picked.kind === 'radial') && (
              <Slider label="Mềm viền" min={0} max={100} def={60} value={picked.feather} onChange={(feather) => changeRegion(picked.id, { feather }, 'feather')} />
            )}
            <p className="hint">
              {KINDS[picked.kind].hint.startsWith('AI') && waiting ? (
                status === 'error' ? 'Chưa tải được mô hình AI nên vùng này chưa có tác dụng.' : 'AI đang tìm vùng này trong ảnh…'
              ) : picked.off ? (
                'Vùng này đang tắt.'
              ) : isPlain(picked) && !region.paint ? (
                <>
                  <Hand size={13} aria-hidden /> Phần tô đỏ là vùng đã chọn, màu đỏ tự ẩn khi bạn bắt đầu chỉnh màu.
                </>
              ) : region.paint ? (
                mobile ? 'Quét ngón tay lên ảnh. Hai ngón để phóng to.' : 'Quét chuột lên ảnh. Phím [ và ] đổi cỡ cọ.'
              ) : (
                KINDS[picked.kind].hint
              )}
            </p>
          </>
        )}
      </Section>
      <Section
        title={COLOUR_SECTION}
        icon={SlidersHorizontal}
        action={
          picked &&
          !isPlain(picked) && (
            <button className="link" aria-label="Đặt lại màu của vùng" onClick={() => changeRegion(picked.id, { params: NO_LOCAL })}>
              Đặt lại
            </button>
          )
        }
      >
        {!picked && <p className="hint">Hãy thêm hoặc chọn một vùng trước.</p>}
        <SettingsScope.Provider value={scope}>
          {mobile ? (
            <ParamTiles keys={[...LOCAL_KEYS]} label="Màu của vùng" disabled={!picked} />
          ) : (
            LOCAL_KEYS.map((k) => <ParamSlider key={k} name={k} disabled={!picked} />)
          )}
        </SettingsScope.Provider>
      </Section>
    </>
  );
}
