// The settings of a group as a row of icons with one slider under it, for a phone, where a
// slider per setting would push the photo off the screen.
import {
  Bandage,
  Blend,
  Circle,
  CloudFog,
  CloudSun,
  Contrast,
  Disc,
  Droplet,
  Droplets,
  Feather,
  Fingerprint,
  Focus,
  Grip,
  Moon,
  MoonStar,
  Palette,
  ScanEye,
  Smile,
  Sparkle,
  Sun,
  SunDim,
  SunMedium,
  Sunrise,
  Thermometer,
  Triangle,
} from 'lucide-react';
import { memo, useContext, useState, type CSSProperties } from 'react';
import { PARAMS, type ParamKey } from '../engine/edit';
import { useStore } from '../store';
import { ParamSlider, SettingsScope, type SectionIcon } from './controls';
import { BigEyeIcon, BrightEyeIcon, ChinIcon, JawIcon, NoseIcon, SlimIcon, ToothIcon, UnderEyeIcon, VignetteIcon } from './FaceIcons';

const ICONS: Partial<Record<ParamKey, { icon: SectionIcon; short: string }>> = {
  smooth: { icon: Feather, short: 'Mịn da' },
  texture: { icon: Fingerprint, short: 'Kết cấu' },
  blemish: { icon: Bandage, short: 'Tự xóa mụn' },
  evenTone: { icon: Blend, short: 'Đều màu' },
  shine: { icon: Droplet, short: 'Bóng dầu' },
  whiten: { icon: SunMedium, short: 'Sáng da' },
  skinWarm: { icon: Thermometer, short: 'Tông da' },
  darkCircle: { icon: UnderEyeIcon, short: 'Quầng thâm' },
  eyeBright: { icon: BrightEyeIcon, short: 'Sáng mắt' },
  eyeClarity: { icon: ScanEye, short: 'Nét mắt' },
  teeth: { icon: ToothIcon, short: 'Trắng răng' },
  faceSlim: { icon: SlimIcon, short: 'Thon mặt' },
  jaw: { icon: JawIcon, short: 'V-line' },
  chin: { icon: ChinIcon, short: 'Cằm' },
  eyeSize: { icon: BigEyeIcon, short: 'Mắt to' },
  noseSlim: { icon: NoseIcon, short: 'Thon mũi' },
  smile: { icon: Smile, short: 'Nụ cười' },
  exposure: { icon: Sun, short: 'Phơi sáng' },
  contrast: { icon: Contrast, short: 'Tương phản' },
  highlights: { icon: CloudSun, short: 'Vùng sáng' },
  shadows: { icon: Moon, short: 'Vùng tối' },
  whites: { icon: Circle, short: 'Điểm trắng' },
  blacks: { icon: Disc, short: 'Điểm đen' },
  temp: { icon: Thermometer, short: 'Nhiệt độ' },
  tint: { icon: Palette, short: 'Sắc độ' },
  vibrance: { icon: Sparkle, short: 'Độ tươi' },
  saturation: { icon: Droplets, short: 'Bão hòa' },
  clarity: { icon: Focus, short: 'Độ rõ' },
  sharpen: { icon: Triangle, short: 'Độ nét' },
  fade: { icon: CloudFog, short: 'Phai màu' },
  vignette: { icon: VignetteIcon, short: 'Tối góc' },
  grain: { icon: Grip, short: 'Hạt film' },
  shadowHue: { icon: MoonStar, short: 'Màu tối' },
  shadowTint: { icon: Moon, short: 'Đậm tối' },
  highHue: { icon: Sunrise, short: 'Màu sáng' },
  highTint: { icon: SunDim, short: 'Đậm sáng' },
};

interface TileProps {
  name: ParamKey;
  on: boolean;
  disabled?: boolean;
  pick: (k: ParamKey) => void;
}

const Tile = memo(function Tile({ name, on, disabled, pick }: TileProps) {
  const { min, max, def, label } = PARAMS[name];
  const scope = useContext(SettingsScope);
  const value = useStore((s) => scope.get(s, name));
  const { icon: Icon, short } = ICONS[name]!;
  // The ring round the icon fills up with the setting, backwards when it is below its start.
  const turn = ((value - def) / Math.max(max - def, def - min)) * 360;
  return (
    <button
      className="tile-pick"
      role="radio"
      aria-checked={on}
      aria-label={`${label}: ${value}`}
      data-changed={value !== def || undefined}
      disabled={disabled}
      style={{ '--from': `${Math.min(0, turn)}deg`, '--size': `${Math.abs(turn)}deg` } as CSSProperties}
      onClick={() => pick(name)}
    >
      <i>{on || value === def ? <Icon size={19} /> : <b>{value}</b>}</i>
      <span>{short}</span>
    </button>
  );
});

export function ParamTiles({ keys, disabled, label }: { keys: ParamKey[]; disabled?: boolean; label: string }) {
  const [active, setActive] = useState(keys[0]);
  return (
    <>
      <div className="tile-row" role="radiogroup" aria-label={label}>
        {keys.map((k) => (
          <Tile key={k} name={k} on={k === active} disabled={disabled} pick={setActive} />
        ))}
      </div>
      <ParamSlider key={active} name={active} disabled={disabled} />
    </>
  );
}
