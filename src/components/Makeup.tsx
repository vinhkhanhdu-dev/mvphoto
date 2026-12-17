import { Ban, Pipette } from 'lucide-react';
import { useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import {
  DEFAULT_MAKEUP,
  type BrowStyle,
  type LensStyle,
  type LipStyle,
  type Makeup,
  type ParamKey,
} from '../engine/edit';
import { useEdit, useStore } from '../store';
import { ParamSlider, Section, type SectionIcon } from './controls';
import { Brow, BrowIcon, Cheek, CheekIcon, Hair, HairIcon, Iris, LensIcon, Lid, LidIcon, Lips, LipsIcon } from './FaceIcons';

type ColorKey = 'lip' | 'lens' | 'brow' | 'shadow' | 'blush' | 'hair';
type StyleKey = 'lipStyle' | 'lensStyle' | 'browStyle';

interface Item {
  title: string;
  icon: SectionIcon;
  color: ColorKey;
  amount: ParamKey;
  /** Hair is found without a face; the rest sit on face landmarks. */
  needsFace: boolean;
  /** The thing being coloured, drawn in a given colour. */
  Picture: ComponentType<{ color: string }>;
  styles?: { key: StyleKey; label: string; options: { value: string; name: string; picture: (color: string) => ReactNode }[] };
  shades: [hex: string, name: string][];
}

const lip = (value: LipStyle, name: string) => ({ value, name, picture: (c: string) => <Lips color={c} style={value} /> });
const lens = (value: LensStyle, name: string) => ({ value, name, picture: (c: string) => <Iris color={c} style={value} /> });
const brow = (value: BrowStyle, name: string) => ({ value, name, picture: (c: string) => <Brow color={c} style={value} /> });

const ITEMS: Item[] = [
  {
    title: 'Môi',
    icon: LipsIcon,
    color: 'lip',
    amount: 'lips',
    needsFace: true,
    Picture: Lips,
    styles: {
      key: 'lipStyle',
      label: 'Kiểu môi',
      options: [
        lip('natural', 'Tự nhiên'),
        lip('matte', 'Lì'),
        lip('gloss', 'Bóng'),
        lip('ombre', 'Lòng môi'),
        lip('liner', 'Kẻ viền'),
        lip('full', 'Căng đầy'),
      ],
    },
    shades: [
      ['#c21f33', 'Đỏ'],
      ['#7d1128', 'Rượu vang'],
      ['#e8697a', 'Hồng đào'],
      ['#d42a7b', 'Fuchsia'],
      ['#b5655d', 'Hồng đất'],
      ['#f0623e', 'San hô'],
      ['#b8502e', 'Cam đất'],
      ['#c08a76', 'Nude'],
      ['#6e3a2c', 'Nâu'],
      ['#7a2a55', 'Mận'],
    ],
  },
  {
    title: 'Chân mày',
    icon: BrowIcon,
    color: 'brow',
    amount: 'brows',
    needsFace: true,
    Picture: Brow,
    styles: {
      key: 'browStyle',
      label: 'Kiểu chân mày',
      options: [
        brow('natural', 'Dáng gốc'),
        brow('straight', 'Ngang'),
        brow('arched', 'Cong'),
        brow('sharp', 'Xếch'),
        brow('thick', 'Rậm'),
        brow('thin', 'Mảnh'),
      ],
    },
    shades: [
      ['#17120f', 'Đen'],
      ['#35261d', 'Nâu đen'],
      ['#5a3d29', 'Nâu'],
      ['#7c5a3e', 'Nâu sáng'],
      ['#5f5a57', 'Xám tro'],
      ['#7a4030', 'Nâu đỏ'],
    ],
  },
  {
    title: 'Mắt',
    icon: LensIcon,
    color: 'lens',
    amount: 'lens',
    needsFace: true,
    Picture: Iris,
    styles: {
      key: 'lensStyle',
      label: 'Kiểu lens',
      options: [
        lens('natural', 'Tự nhiên'),
        lens('ring', 'Viền đậm'),
        lens('glow', 'Trong trẻo'),
        lens('blend', 'Hai tông'),
      ],
    },
    shades: [
      ['#7a4a25', 'Nâu'],
      ['#a8743a', 'Mật ong'],
      ['#8a7a3a', 'Hazel'],
      ['#8c949c', 'Xám'],
      ['#3f78b5', 'Xanh lam'],
      ['#8fc0d8', 'Xanh băng'],
      ['#4f8a5a', 'Xanh lục'],
      ['#7b5fb0', 'Tím'],
    ],
  },
  {
    title: 'Phấn mắt',
    icon: LidIcon,
    color: 'shadow',
    amount: 'eyeShadow',
    needsFace: true,
    Picture: Lid,
    shades: [
      ['#7a5240', 'Nâu'],
      ['#d98a97', 'Hồng'],
      ['#e09a6a', 'Cam đào'],
      ['#b08a3a', 'Vàng đồng'],
      ['#6a5080', 'Tím khói'],
      ['#2f3f6a', 'Navy'],
      ['#55555c', 'Xám khói'],
    ],
  },
  {
    title: 'Má hồng',
    icon: CheekIcon,
    color: 'blush',
    amount: 'blush',
    needsFace: true,
    Picture: Cheek,
    shades: [
      ['#e2707a', 'Hồng'],
      ['#ee8f6e', 'Đào'],
      ['#e8604e', 'San hô'],
      ['#c9608e', 'Hồng tím'],
      ['#b3705a', 'Nâu đất'],
    ],
  },
  {
    title: 'Tóc',
    icon: HairIcon,
    color: 'hair',
    amount: 'hairColor',
    needsFace: false,
    Picture: Hair,
    shades: [
      ['#15120f', 'Đen'],
      ['#3a271c', 'Nâu đen'],
      ['#6b3f26', 'Hạt dẻ'],
      ['#7a2e1e', 'Nâu đỏ'],
      ['#b98a4a', 'Mật ong'],
      ['#d8cdb8', 'Bạch kim'],
      ['#8a8f96', 'Xám khói'],
      ['#6e1530', 'Đỏ rượu'],
      ['#e07aa0', 'Hồng'],
      ['#7a5fa8', 'Tím khói'],
      ['#2a5fb8', 'Xanh lam'],
      ['#4d6b4a', 'Xanh rêu'],
    ],
  },
];

/** A row of pictures to pick from. Opens with the picked one in sight. */
function Picks({ label, children }: { label: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current!;
    const on = el.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, []);
  return (
    <div ref={row} className="picks" role="group" aria-label={label}>
      {children}
    </div>
  );
}

function MakeupItem({ item, disabled }: { item: Item; disabled: boolean }) {
  const { makeup, params } = useEdit();
  const setMakeup = useStore((s) => s.setMakeup);
  const change = useStore((s) => s.change);
  const { Picture, styles } = item;
  const on = params[item.amount] > 0;
  const color = makeup[item.color];
  const custom = on && color !== DEFAULT_MAKEUP[item.color] && !item.shades.some(([hex]) => hex === color);
  const off = () =>
    change((e) => ({
      ...e,
      makeup: {
        ...e.makeup,
        [item.color]: DEFAULT_MAKEUP[item.color],
        ...(styles && { [styles.key]: DEFAULT_MAKEUP[styles.key] }),
      },
      params: { ...e.params, [item.amount]: 0 },
    }));
  return (
    <Section title={item.title} icon={item.icon}>
      {styles && (
        <Picks label={styles.label}>
          {styles.options.map((o) => (
            <button
              key={o.value}
              className="pick pick-style"
              aria-pressed={on && makeup[styles.key] === o.value}
              disabled={disabled}
              onClick={() => setMakeup({ [styles.key]: o.value } as Partial<Makeup>, item.amount)}
            >
              {o.picture(color)}
              <span>{o.name}</span>
            </button>
          ))}
        </Picks>
      )}
      <Picks label={`Màu: ${item.title}`}>
        <button className="pick" aria-pressed={!on} disabled={disabled} onClick={off}>
          <Ban className="pic" aria-hidden />
          <span>Không</span>
        </button>
        {item.shades.map(([hex, name]) => (
          <button
            key={hex}
            className="pick"
            aria-pressed={on && color === hex}
            disabled={disabled}
            onClick={() => setMakeup({ [item.color]: hex }, item.amount)}
          >
            <Picture color={hex} />
            <span>{name}</span>
          </button>
        ))}
        <label className="pick" data-on={custom || undefined} aria-disabled={disabled || undefined}>
          <i className="pick-any" style={custom ? { background: color } : undefined}>
            <Pipette size={14} aria-hidden />
          </i>
          <span>Tự chọn</span>
          <input
            type="color"
            aria-label={`Màu tự chọn: ${item.title}`}
            disabled={disabled}
            value={color}
            onChange={(e) => setMakeup({ [item.color]: e.target.value }, item.amount)}
          />
        </label>
      </Picks>
      <ParamSlider name={item.amount} disabled={disabled} />
    </Section>
  );
}

export function MakeupSections({ noFace }: { noFace: boolean }) {
  return (
    <>
      {ITEMS.map((item) => (
        <MakeupItem key={item.color} item={item} disabled={noFace && item.needsFace} />
      ))}
    </>
  );
}
