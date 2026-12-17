// Pictures of the thing a setting changes: small line icons for the tools, and lips, eyes,
// eyebrows, cheeks and hair drawn in the very colour or style a button stands for.
import { useId, type ReactNode } from 'react';
import type { BrowStyle, LensStyle, LipStyle } from '../engine/edit';

export interface IconProps {
  size?: number | string;
  className?: string;
}

const line = (children: ReactNode) =>
  function LineIcon({ size = 24, className }: IconProps) {
    return (
      <svg
        className={`lucide ${className ?? ''}`}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        {children}
      </svg>
    );
  };

const FACE = 'M5 9c0-4 3-6.5 7-6.5S19 5 19 9c0 6-3.5 12-7 12S5 15 5 9z';
const EYE = 'M2.5 12c2.5-4 6-6 9.5-6s7 2 9.5 6c-2.5 4-6 6-9.5 6s-7-2-9.5-6z';

export const LipsIcon = line(<path d="M2 12c3-2.5 5.5-5.5 8-5.5 1 0 1.5.7 2 .7s1-.7 2-.7c2.5 0 5 3 8 5.5-3 4-6 6-10 6s-7-2-10-6zM2 12c4 0 6 .8 10 .8s6-.8 10-.8" />);
export const LensIcon = line(<><path d={EYE} /><circle cx="12" cy="12" r="3.8" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>);
export const BrowIcon = line(<><path d="M3 10c4-5 10-6.5 18-3-6.5-1-11.5 0-15 4.5z" fill="currentColor" fillOpacity="0.35" /><path d="M6 17c3.5-3 8.5-3 12 0" /></>);
export const LidIcon = line(<><path d="M3 13c3-6 15-6 18 0-5 3-13 3-18 0z" fill="currentColor" fillOpacity="0.35" /><path d="M6 16.5 5 18.5M10 17.8l-.4 2.2M14 17.8l.4 2.2M18 16.5l1 2" /></>);
export const CheekIcon = line(<><path d={FACE} /><circle cx="8.3" cy="13" r="1.7" fill="currentColor" fillOpacity="0.45" /><circle cx="15.7" cy="13" r="1.7" fill="currentColor" fillOpacity="0.45" /></>);
export const HairIcon = line(<path d="M6 21c-3-8-2-18 6-18s9 10 6 18M9.5 20c-1.5-5-1-9 2.5-12 .5 4 3 5 4 8M12 3c-2 1.5-3 3-3.5 5" />);
export const UnderEyeIcon = line(<><path d="M3 10c5-5 13-5 18 0-5 4-13 4-18 0z" /><circle cx="12" cy="9.8" r="1.6" /><path d="M6 16.5c3.5 2.5 8.5 2.5 12 0" strokeDasharray="1.5 2.5" /></>);
export const BrightEyeIcon = line(<><path d="M2.5 14c5-6 14-6 19 0-5 5-14 5-19 0z" /><circle cx="12" cy="13.7" r="2" /><path d="M12 3v2.5M6 4.5l1.2 2M18 4.5l-1.2 2" /></>);
export const ToothIcon = line(<path d="M7 3.5c2 0 3 1 5 1s3-1 5-1c2.5 0 3.5 2 3.5 4.5 0 4-2.5 5-3 12.5h-2c-1 0-1.2-6-3.5-6s-2.5 6-3.5 6h-2C6 13 3.5 12 3.5 8c0-2.5 1-4.5 3.5-4.5z" />);
export const SlimIcon = line(<><path d={FACE} /><path d="M.8 12h2.5M23.2 12h-2.5M2 10.5 3.5 12 2 13.5M22 10.5 20.5 12l1.5 1.5" /></>);
export const JawIcon = line(<><path d="M5 5v5c0 2 .8 4 2 5.5L12 21l5-5.5c1.2-1.5 2-3.5 2-5.5V5" /><path d="m4 19 2.5-1.5M20 19l-2.5-1.5" /></>);
export const ChinIcon = line(<><path d="M5 3v4c0 5 3.5 9 7 9s7-4 7-9V3" /><path d="M12 18.5v4M10 20.7l2 1.8 2-1.8" /></>);
export const BigEyeIcon = line(<><path d={EYE} /><circle cx="12" cy="12" r="2.5" /><path d="M2 5V2h3M22 5V2h-3M2 19v3h3M22 19v3h-3" /></>);
export const NoseIcon = line(<path d="M10 3c0 5-1 8-3 11-1 2 .5 3.5 2.5 3 .8 1.3 4.2 1.3 5 0 2 .5 3.5-1 2.5-3-2-3-3-6-3-11" />);
export const VignetteIcon = line(<><rect x="3" y="3" width="18" height="18" rx="2" fill="currentColor" fillOpacity="0.3" /><circle cx="12" cy="12" r="6.5" fill="var(--panel)" /></>);

// ---------------------------------------------------------------- colour and style pictures

const UPPER = 'M3 13C10 9 15 3 20 3c2 0 3 1.5 4 1.5S26 3 28 3c5 0 10 6 17 10-7-.5-12-1-21 .5C15 12 10 12.5 3 13z';
const LOWER = 'M3 13c7 .5 13 1.5 21 1.5S38 13.5 45 13c-5 7-12 12-21 12S8 20 3 13z';
const LIPS = `${UPPER}${LOWER}`;

export function Lips({ color, style = 'natural' }: { color: string; style?: LipStyle }) {
  const id = useId();
  const ombre = style === 'ombre';
  return (
    <svg className="pic" viewBox="0 0 48 28" aria-hidden>
      {ombre && (
        <>
          <radialGradient id={id} cx="0.5" cy="0.45" r="0.5">
            <stop offset="0.25" stopColor={color} />
            <stop offset="1" stopColor={color} stopOpacity="0.15" />
          </radialGradient>
          <path d={LIPS} fill="#dba596" />
        </>
      )}
      <g transform={style === 'full' ? 'translate(-1.7 -1) scale(1.07 1.1)' : undefined}>
        <path d={LIPS} fill={ombre ? `url(#${id})` : color} />
        <path d={LOWER} fill="#000" opacity="0.12" />
        {style === 'liner' && <path d={LIPS} fill="none" stroke="#000" strokeOpacity="0.55" strokeWidth="1.8" />}
      </g>
      {style === 'full' && <path d={LIPS} fill="none" stroke="#fff" strokeOpacity="0.75" strokeWidth="0.9" strokeDasharray="2 2" />}
      {style === 'natural' && <path d="M17 19.5c4 1.5 9 1.5 13 0" stroke="#fff" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" fill="none" />}
      {style === 'gloss' && (
        <g fill="#fff" className="pic-shine">
          <ellipse cx="20" cy="19" rx="6" ry="2" opacity="0.85" />
          <ellipse cx="30.5" cy="18.5" rx="2" ry="1.2" opacity="0.8" />
          <ellipse cx="18" cy="7.5" rx="2.6" ry="1" opacity="0.7" transform="rotate(-25 18 7.5)" />
        </g>
      )}
    </svg>
  );
}

const SPOKES = Array.from({ length: 24 }, (_, i) => {
  const a = (i / 24) * Math.PI * 2;
  const at = (r: number) => `${(16 + r * Math.cos(a)).toFixed(1)} ${(16 + r * Math.sin(a)).toFixed(1)}`;
  return `M${at(5.5)}L${at(i % 2 ? 11 : 12.5)}`;
}).join('');

export function Iris({ color, style = 'natural' }: { color: string; style?: LensStyle }) {
  const id = useId();
  const ring = style === 'ring';
  return (
    <svg className="pic" viewBox="0 0 32 32" aria-hidden>
      <radialGradient id={id}>
        <stop offset="0.4" stopColor={style === 'blend' ? '#5a3a22' : color} />
        <stop offset="0.78" stopColor={color} />
      </radialGradient>
      <circle cx="16" cy="16" r="14" fill={`url(#${id})`} />
      {style === 'glow' && <circle cx="16" cy="16" r="8.5" fill="#fff" opacity="0.4" />}
      <path d={SPOKES} stroke="#fff" strokeOpacity="0.28" strokeWidth="0.8" />
      <circle cx="16" cy="16" r={ring ? 12.6 : 13.5} fill="none" stroke="#000" strokeOpacity={ring ? 0.85 : 0.35} strokeWidth={ring ? 3 : 1.2} />
      <circle cx="16" cy="16" r="5" fill="#050505" />
      <circle cx="12.5" cy="11.5" r="2.2" fill="#fff" opacity="0.9" />
    </svg>
  );
}

const BROW_PATHS: Record<BrowStyle, string> = {
  natural: 'M4 15C12 9 22 6 44 13 30 10.5 18 12 6 18.5z',
  straight: 'M4 9.5C16 7.5 30 7.5 44 12 30 12.5 16 13.5 5 16z',
  arched: 'M4 17C12 6 28 1.5 44 14 31 7 18 9.5 7 20z',
  sharp: 'M4 18 30 4 44 13 30 9 7 21.5z',
  thick: 'M3 14C12 5 24 2.5 45 12.5 32 14 18 16.5 6 22z',
  thin: 'M4 16C14 7 28 4.5 44 13.5 29 7.5 16 9.5 5 17.5z',
};

export function Brow({ color, style = 'natural' }: { color: string; style?: BrowStyle }) {
  return (
    <svg className="pic" viewBox="0 0 48 30" aria-hidden>
      {/* On skin, since most brows are too dark to show on the panel. */}
      <rect width="48" height="30" rx="9" fill="#eec8ad" />
      <path d={BROW_PATHS[style]} fill={color} transform="translate(2.4 1) scale(0.9)" />
      <path d="M10 27c7-5 21-5 28 0" fill="none" stroke="#5b4034" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Lid({ color }: { color: string }) {
  return (
    <svg className="pic" viewBox="0 0 44 28" aria-hidden>
      <path d="M3 17C9 3 35 3 41 17c-10 5-28 5-38 0z" fill={color} />
      <path d="M8 12c7-8 21-8 28 0" fill="none" stroke="#fff" strokeOpacity="0.3" />
      <path d="M3 17c10 5 28 5 38 0M9 20l-2 4M16 21.8l-1 4.2M22 22v4.5M28 21.8l1 4.2M35 20l2 4" fill="none" stroke="#e9f2ec" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function Cheek({ color }: { color: string }) {
  const id = useId();
  return (
    <svg className="pic" viewBox="0 0 32 32" aria-hidden>
      <radialGradient id={id}>
        <stop offset="0.2" stopColor={color} />
        <stop offset="1" stopColor={color} stopOpacity="0" />
      </radialGradient>
      <circle cx="16" cy="16" r="14" fill="#f0cdb5" />
      <circle cx="16" cy="16" r="13" fill={`url(#${id})`} />
    </svg>
  );
}

export function Hair({ color }: { color: string }) {
  return (
    <svg className="pic" viewBox="0 0 32 32" aria-hidden>
      <path d="M16 2C6 2 3 10 4 19c.4 4-.5 7-2 10 8 2 20 2 28 0-1.5-3-2.4-6-2-10C29 10 26 2 16 2z" fill={color} stroke="#fff" strokeOpacity="0.4" strokeWidth="0.9" />
      <path d="M9 14c0 7 3 11.5 7 11.5S23 21 23 14c-5 0-8-1.5-10-4.5C12.500 12 11 13.500 9 14z" fill="#eec8ad" />
      <path d="M13 5C8 7 7 12 7 18M19 5c5 2 6 7 6 13" fill="none" stroke="#fff" strokeOpacity="0.4" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
