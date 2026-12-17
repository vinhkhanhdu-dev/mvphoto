// What lies over the photo while areas or single people are edited: handles to place an area
// with, and a number on every face to pick it by.
import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { Point, Region } from '../engine/edit';
import { clamp } from '../engine/math';
import { frameSpan, frameToPhoto, onEllipse, photoToFrame } from '../engine/regions';
import { useEdit, usePeople, useStore, type Photo } from '../store';

interface Frame {
  photo: Photo;
  width: number;
  height: number;
}

/** Corners of the shape of a round area on screen. */
const ROUND = Array.from({ length: 72 }, (_, i) => (i / 72) * 2 * Math.PI);
const MIN_RADIUS = 0.01;

export function RegionHandles({ photo, region, width, height }: Frame & { region: Region }) {
  const changeRegion = useStore((s) => s.changeRegion);
  const { crop } = photo.edit;
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: Point; region: Region; move: (p: Point, d: Point, r: Region) => Partial<Region> } | null>(null);
  if (region.kind !== 'linear' && region.kind !== 'radial') return null;

  const { a, b } = region;
  const toPx = (p: Point): Point => {
    const [u, v] = photoToFrame(p, photo.width, photo.height, crop);
    return [u * width, v * height];
  };
  const under = (e: PointerEvent): Point => {
    const r = root.current!.getBoundingClientRect();
    const uv: Point = [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
    return frameToPhoto(uv, photo.width, photo.height, crop);
  };
  const handle = (at: Point, label: string, kind: string, move: (p: Point, d: Point, r: Region) => Partial<Region>) => {
    const [x, y] = toPx(at);
    return (
      <i
        key={label}
        className="handle"
        data-kind={kind}
        title={label}
        style={{ left: x, top: y }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { from: under(e), region, move };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          e.stopPropagation();
          const p = under(e);
          changeRegion(region.id, d.move(p, [p[0] - d.from[0], p[1] - d.from[1]], d.region), 'place');
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={(e) => e.stopPropagation()}
      />
    );
  };
  const shift = (p: Point, d: Point): Point => [p[0] + d[0], p[1] + d[1]];

  if (region.kind === 'linear') {
    const [p, q] = [toPx(a), toPx(b)];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    // Both edges of the gradient run across it, over the whole photo.
    const reach = (width + height) / long;
    const [nx, ny] = [-(q[1] - p[1]) * reach, (q[0] - p[0]) * reach];
    const edge = ([x, y]: Point) => ({ x1: x - nx, y1: y - ny, x2: x + nx, y2: y + ny });
    return (
      <div ref={root} className="handles">
        <svg viewBox={`0 0 ${width} ${height}`} aria-hidden>
          <line {...edge(p)} />
          <line {...edge(q)} strokeDasharray="6 6" />
          <line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} />
        </svg>
        {handle(a, 'Đầu đậm nhất', 'end', (to) => ({ a: to }))}
        {handle(b, 'Đầu hết dần', 'end', (to) => ({ b: to }))}
        {handle([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 'Kéo để dời', 'move', (_, d, r) => ({ a: shift(r.a, d), b: shift(r.b, d) }))}
      </div>
    );
  }
  const reach = (p: Point, r: Region) => Math.max(MIN_RADIUS, Math.hypot(p[0] - r.a[0], p[1] - r.a[1]));
  return (
    <div ref={root} className="handles">
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden>
        <polygon points={ROUND.map((t) => toPx(onEllipse(region, t)).join()).join(' ')} />
      </svg>
      {handle(onEllipse(region, 0), 'Kéo rộng và xoay', 'end', (p, _, r) => ({
        b: [reach(p, r), r.b[1]],
        angle: Math.atan2(p[1] - r.a[1], p[0] - r.a[0]),
      }))}
      {handle(onEllipse(region, Math.PI / 2), 'Kéo cao và xoay', 'end', (p, _, r) => ({
        b: [r.b[0], reach(p, r)],
        angle: Math.atan2(p[1] - r.a[1], p[0] - r.a[0]) - Math.PI / 2,
      }))}
      {handle(a, 'Kéo để dời', 'move', (_, d, r) => ({ a: shift(r.a, d) }))}
    </div>
  );
}

export function FaceMarks({ photo, width, height }: Frame) {
  const people = usePeople();
  const who = useStore((s) => s.who);
  const set = useStore((s) => s.set);
  const { crop } = useEdit();
  if (people.length < 2) return null;
  const scale = width / frameSpan(photo.width, photo.height, crop);
  return (
    <>
      {people.map((p, i) => {
        const [u, v] = photoToFrame(p.at, photo.width, photo.height, crop);
        if (u < 0 || v < 0 || u > 1 || v > 1) return null;
        const size = p.width * scale * 1.5;
        return (
          <button
            key={i}
            className="face-mark"
            aria-pressed={who === i}
            aria-label={`Chỉnh riêng người ${i + 1}`}
            title={who === i ? 'Bỏ chọn, chỉnh cho tất cả' : `Chỉnh riêng người ${i + 1}`}
            style={{ left: u * width, top: v * height, '--face': `${size}px` } as CSSProperties}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={() => set({ who: who === i ? null : i })}
          >
            <b>{i + 1}</b>
          </button>
        );
      })}
    </>
  );
}
