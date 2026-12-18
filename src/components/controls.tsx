import { ChevronDown } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { LINEAR_CURVE, PARAMS, type ParamKey, type Point } from '../engine/edit';
import { clamp, curveTable } from '../engine/math';
import { histogramPath, histogramPeak } from '../engine/scopes';
import { useScopes } from '../scopeStore';
import { paramOf, useStore } from '../store';

export type SectionIcon = ComponentType<{ size?: number | string; className?: string }>;

export function Slider(props: {
  label: string;
  min: number;
  max: number;
  def: number;
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  step?: number;
  track?: string;
}) {
  const { label, min, max, def, value, onChange, disabled, step = 1, track } = props;
  const id = useId();
  const at = (v: number) => ((v - min) / (max - min)) * 100;
  const origin = min < 0 ? 0 : min;
  const [from, to] = [at(origin), at(value)].sort((a, b) => a - b);
  const fill = `linear-gradient(to right, var(--rail) ${from}%, var(--fill) ${from}% ${to}%, var(--rail) ${to}%)`;
  return (
    <div className="slider" data-changed={value !== def || undefined}>
      <label htmlFor={id} onDoubleClick={() => onChange(def)} title="Nhấp đúp để đặt lại">
        {label}
      </label>
      <input
        type="number"
        aria-label={`${label}, giá trị`}
        {...{ min, max, step, disabled }}
        value={value}
        onChange={(e) => onChange(clamp(Number(e.target.value) || 0, min, max))}
      />
      <input
        id={id}
        type="range"
        {...{ min, max, step, value, disabled }}
        style={{ '--track': track ?? fill } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(def)}
      />
    </div>
  );
}

const HUE_TRACK = 'linear-gradient(to right in hsl longer hue, hsl(0 70% 55%), hsl(360 70% 55%))';
const ramp = (...stops: string[]) => `linear-gradient(to right, ${stops.join(', ')})`;
/** Sliders whose two ends mean something you can see are drawn as what they do. */
const TRACKS: Partial<Record<ParamKey, string>> = {
  shadowHue: HUE_TRACK,
  highHue: HUE_TRACK,
  exposure: ramp('#161616', '#f2f2f2'),
  temp: ramp('#3f8cff', '#cfd4d1', '#ffad33'),
  tint: ramp('#3fcf6e', '#cfd4d1', '#e25bd0'),
  skinWarm: ramp('#7fb2ff', '#e8c9b4', '#ffa24a'),
  saturation: ramp('#7d7d7d', '#b06a8a', '#ff3d7f'),
  vibrance: ramp('#7d7d7d', '#6a9ab0', '#2dc4ff'),
};

type Store = ReturnType<typeof useStore.getState>;
/** Where sliders read and write their settings: the photo's, or those of an area of it. */
export const SettingsScope = createContext<{
  get: (s: Store, name: ParamKey) => number;
  set: (name: ParamKey, value: number) => void;
}>({ get: paramOf, set: (name, value) => useStore.getState().setParam(name, value) });

export function ParamSlider({ name, disabled, track }: { name: ParamKey; disabled?: boolean; track?: string }) {
  const scope = useContext(SettingsScope);
  const value = useStore((s) => scope.get(s, name));
  return (
    <Slider
      {...PARAMS[name]}
      value={value}
      disabled={disabled}
      track={track ?? TRACKS[name]}
      onChange={(v) => scope.set(name, v)}
    />
  );
}

/**
 * On a phone the sections of a tool do not stack: their titles become a row of chips
 * in `host` and only the picked one shows, so the sliders stay short and the photo big.
 */
export const SectionTabs = createContext<{
  host: HTMLElement | null;
  active: string | undefined;
  /** `initial` only takes effect while nothing is picked yet. */
  pick: (title: string, initial?: boolean) => void;
} | null>(null);

export function Section(props: {
  title: string;
  icon?: SectionIcon;
  open?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const Icon = props.icon;
  const [open, setOpen] = useState(props.open ?? true);
  const tabs = useContext(SectionTabs);
  const chips = tabs !== null;
  useLayoutEffect(() => {
    if (chips) tabs.pick(props.title, true); // the first section in a tool opens by default
  }, [chips]);
  const on = tabs?.active === props.title;
  const chip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (on) chip.current?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [on, tabs?.host]);
  if (tabs) {
    return (
      <>
        {tabs.host &&
          createPortal(
            <span className="seg-slot">
              <button ref={chip} className="seg" aria-pressed={on} onClick={() => tabs.pick(props.title)}>
                {Icon && <Icon size={16} />}
                {props.title}
              </button>
              {on && props.action}
            </span>,
            tabs.host,
          )}
        {on && (
          <section className="section" aria-label={props.title}>
            <div className="section-body">{props.children}</div>
          </section>
        )}
      </>
    );
  }
  return (
    <section className="section">
      <header>
        <button className="section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown size={14} aria-hidden />
          {Icon && <Icon size={15} className="section-icon" />}
          {props.title}
        </button>
        {open && props.action}
      </header>
      {open && <div className="section-body">{props.children}</div>}
    </section>
  );
}

export function Choice<T extends string | number | null>(props: {
  label: string;
  options: { value: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="choice" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === props.value}
          disabled={props.disabled}
          onClick={() => props.onChange(o.value)}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

const GRID = [0.25, 0.5, 0.75];
/** How near a point a press has to land to take hold of it, in screen pixels. */
const GRASP = { mouse: 14, touch: 30 };
const DOUBLE_MS = 350;

/** Press to add a point, drag to move it; a picked point can be removed. */
export function CurveEditor(props: { points: Point[]; onChange: (p: Point[]) => void }) {
  const { points, onChange } = props;
  const svg = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const lastPress = useRef({ index: -1, time: 0 });
  // The curve reshapes the tones of the photo as it came in, so that is what sits behind it.
  const before = useScopes((s) => s.original);

  const inner = (i: number) => i > 0 && i < points.length - 1;
  const locate = (e: PointerEvent): Point => {
    const r = svg.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp(1 - (e.clientY - r.top) / r.height)];
  };
  const down = (e: PointerEvent) => {
    const at = locate(e);
    const r = svg.current!.getBoundingClientRect();
    const far = points.map((p) => Math.hypot((p[0] - at[0]) * r.width, (p[1] - at[1]) * r.height));
    let index = far.indexOf(Math.min(...far));
    if (far[index] > (e.pointerType === 'mouse' ? GRASP.mouse : GRASP.touch)) {
      const next = [...points, at].sort((a, b) => a[0] - b[0]);
      index = next.indexOf(at);
      if (index === 0 || index === next.length - 1) return;
      onChange(next);
    }
    const last = lastPress.current;
    lastPress.current = { index, time: e.timeStamp };
    if (last.index === index && e.timeStamp - last.time < DOUBLE_MS) return remove(index);
    svg.current!.setPointerCapture(e.pointerId);
    setActive(index);
    setPicked(index);
  };
  const move = (e: PointerEvent) => {
    if (active === null) return;
    const [x, y] = locate(e);
    const isEnd = active === 0 || active === points.length - 1;
    const nx = isEnd
      ? points[active][0]
      : clamp(x, points[active - 1][0] + 0.02, points[active + 1][0] - 0.02);
    onChange(points.map((p, i): Point => (i === active ? [nx, y] : p)));
  };
  const remove = (i: number) => {
    if (!inner(i)) return;
    setActive(null);
    setPicked(null);
    lastPress.current.index = -1;
    onChange(points.filter((_, j) => j !== i));
  };

  const path = Array.from(curveTable(points, 64), (y, i) => `${(i / 63) * 100},${100 - y * 100}`);
  return (
    <div className="curve">
      <svg
        ref={svg}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Đường cong tông màu"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => setActive(null)}
        onPointerCancel={() => setActive(null)}
      >
        {before && (
          <path
            className="curve-hist"
            transform="scale(0.390625 1)"
            d={histogramPath(before.hist.l, histogramPeak(before.hist.l))}
          />
        )}
        {GRID.map((g) => (
          <path key={g} className="curve-grid" d={`M${g * 100} 0V100M0 ${g * 100}H100`} />
        ))}
        <polyline className="curve-line" points={path.join(' ')} />
        {points.map(([x, y], i) => (
          // A line of no length with round ends: a dot that stays round however the chart is stretched.
          <path key={i} className="curve-dot" data-on={i === picked || undefined} d={`M${x * 100} ${100 - y * 100}h0`} />
        ))}
      </svg>
      <div className="curve-foot">
        <span className="hint">
          {picked !== null && points[picked]
            ? `Vào ${Math.round(points[picked][0] * 255)} → ra ${Math.round(points[picked][1] * 255)}`
            : 'Chạm để thêm điểm, rồi kéo'}
        </span>
        <button className="link" disabled={picked === null || !inner(picked)} onClick={() => remove(picked!)}>
          Xóa điểm
        </button>
        <button
          className="link"
          disabled={points === LINEAR_CURVE}
          onClick={() => {
            setPicked(null);
            onChange(LINEAR_CURVE);
          }}
        >
          Đặt lại
        </button>
      </div>
    </div>
  );
}
