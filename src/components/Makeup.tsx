import { Brush, Eye, Heart, Scissors, Sparkles, type LucideIcon } from 'lucide-react';
import { DEFAULT_MAKEUP, type Makeup, type ParamKey } from '../engine/edit';
import { useEdit, useStore } from '../store';
import { ParamSlider, Section } from './controls';

interface Item {
  title: string;
  icon: LucideIcon;
  color: keyof Makeup;
  amount: ParamKey;
  /** More sliders that belong with this one. */
  extra?: ParamKey[];
  /** Hair is found without a face; the rest sit on face landmarks. */
  needsFace: boolean;
  shades: [hex: string, name: string][];
}

const ITEMS: Item[] = [
  {
    title: 'Son môi',
    icon: Heart,
    color: 'lip',
    amount: 'lips',
    needsFace: true,
    shades: [
      ['#c21f33', 'Đỏ cổ điển'],
      ['#7d1128', 'Đỏ rượu vang'],
      ['#e8697a', 'Hồng đào'],
      ['#d42a7b', 'Hồng fuchsia'],
      ['#b5655d', 'Hồng đất'],
      ['#f0623e', 'Cam san hô'],
      ['#b8502e', 'Cam đất'],
      ['#c08a76', 'Nude'],
      ['#6e3a2c', 'Nâu'],
      ['#7a2a55', 'Tím mận'],
    ],
  },
  {
    title: 'Lens mắt',
    icon: Eye,
    color: 'lens',
    amount: 'lens',
    needsFace: true,
    shades: [
      ['#7a4a25', 'Nâu'],
      ['#a8743a', 'Nâu mật ong'],
      ['#8a7a3a', 'Hazel'],
      ['#8c949c', 'Xám'],
      ['#3f78b5', 'Xanh dương'],
      ['#8fc0d8', 'Xanh băng'],
      ['#4f8a5a', 'Xanh lục'],
      ['#7b5fb0', 'Tím'],
    ],
  },
  {
    title: 'Phấn mắt và chân mày',
    icon: Brush,
    color: 'shadow',
    amount: 'eyeShadow',
    extra: ['brows'],
    needsFace: true,
    shades: [
      ['#7a5240', 'Nâu'],
      ['#d98a97', 'Hồng'],
      ['#e09a6a', 'Cam đào'],
      ['#b08a3a', 'Vàng đồng'],
      ['#6a5080', 'Tím khói'],
      ['#2f3f6a', 'Xanh navy'],
      ['#55555c', 'Xám khói'],
    ],
  },
  {
    title: 'Má hồng',
    icon: Sparkles,
    color: 'blush',
    amount: 'blush',
    needsFace: true,
    shades: [
      ['#e2707a', 'Hồng'],
      ['#ee8f6e', 'Đào'],
      ['#e8604e', 'San hô'],
      ['#c9608e', 'Hồng tím'],
      ['#b3705a', 'Nâu đất'],
    ],
  },
  {
    title: 'Màu tóc',
    icon: Scissors,
    color: 'hair',
    amount: 'hairColor',
    needsFace: false,
    shades: [
      ['#15120f', 'Đen'],
      ['#3a271c', 'Nâu đen'],
      ['#6b3f26', 'Nâu hạt dẻ'],
      ['#7a2e1e', 'Nâu đỏ'],
      ['#b98a4a', 'Vàng mật ong'],
      ['#d8cdb8', 'Bạch kim'],
      ['#8a8f96', 'Xám khói'],
      ['#6e1530', 'Đỏ rượu'],
      ['#e07aa0', 'Hồng'],
      ['#7a5fa8', 'Tím khói'],
      ['#2a5fb8', 'Xanh dương'],
      ['#4d6b4a', 'Xanh rêu'],
    ],
  },
];

function MakeupItem({ item, disabled }: { item: Item; disabled: boolean }) {
  const { makeup, params } = useEdit();
  const setMakeup = useStore((s) => s.setMakeup);
  const change = useStore((s) => s.change);
  const keys = [item.amount, ...(item.extra ?? [])];
  const on = params[item.amount] > 0;
  const color = makeup[item.color];
  const off = () =>
    change((e) => ({
      ...e,
      makeup: { ...e.makeup, [item.color]: DEFAULT_MAKEUP[item.color] },
      params: { ...e.params, ...Object.fromEntries(keys.map((k) => [k, 0])) },
    }));
  return (
    <Section
      title={item.title}
      icon={item.icon}
      action={
        keys.some((k) => params[k] > 0) && (
          <button className="link" aria-label={`Tắt ${item.title}`} onClick={off}>
            Tắt
          </button>
        )
      }
    >
      <div className="shades" role="group" aria-label={`Màu ${item.title}`}>
        {item.shades.map(([hex, name]) => (
          <button
            key={hex}
            aria-label={name}
            title={name}
            aria-pressed={on && color === hex}
            disabled={disabled}
            style={{ background: hex }}
            onClick={() => setMakeup({ [item.color]: hex }, item.amount)}
          />
        ))}
        <input
          type="color"
          aria-label="Màu tùy chọn"
          title="Màu tùy chọn"
          disabled={disabled}
          value={color}
          onChange={(e) => setMakeup({ [item.color]: e.target.value }, item.amount)}
        />
      </div>
      {keys.map((k) => (
        <ParamSlider key={k} name={k} disabled={disabled} />
      ))}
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
