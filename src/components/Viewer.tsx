import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import { needsAnalysis, type Crop, type Edit, type Point, type Stroke } from '../engine/edit';
import { clamp, orientedSize, outputSize } from '../engine/math';
import { frameSpan, isPlain } from '../engine/regions';
import { KEEP_MARK, Renderer } from '../engine/renderer';
import { getAnalysis, getBackground, getPreview, getSkyImage, planHeal, updateThumb } from '../media';
import { publishFrame, useScopes } from '../scopeStore';
import { currentPhoto, useStore } from '../store';
import { useMobile } from '../useMobile';
import { FaceSearch, Ghost, SearchNote, Shutter } from './Loading';
import { FaceMarks, RegionHandles } from './StageTools';

const FULL_FRAME = { x: 0, y: 0, w: 1, h: 1 };
const SCOPE_MS = 90;
const MAX_ZOOM = 8;

export const Viewer = memo(function Viewer() {
  const photo = useStore(currentPhoto);
  const tab = useStore((s) => s.tab);
  const compare = useStore((s) => s.compare);
  const showOriginal = useStore((s) => s.showOriginal);
  const analysis = useStore((s) => (s.currentId ? s.analysis[s.currentId] : undefined));
  const status = analysis?.state;
  const mobile = useMobile();
  const docked = useScopes((s) => s.docked);
  // A phone has no charts beside the photo; the curve and the analysis tab draw on the same figures.
  const watched = (docked && !mobile) || tab === 'analysis' || tab === 'color';
  const set = useStore((s) => s.set);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [split, setSplit] = useState(0.5);
  const cropping = tab === 'crop';

  useEffect(() => {
    try {
      renderer.current = new Renderer(canvas.current!);
    } catch (e) {
      setFault(e instanceof Error ? e.message : String(e));
    }
    const observer = new ResizeObserver(([entry]) =>
      setBox({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(stage.current!);
    return () => {
      observer.disconnect();
      renderer.current?.release();
      renderer.current = null;
    };
  }, []);

  const id = photo?.id;
  // Load pixels, then faces and masks.
  useEffect(() => {
    const target = useStore.getState().photos.find((p) => p.id === id);
    if (!target) {
      setLoadedId(null);
      return;
    }
    let stale = false;
    setFault(null);
    void (async () => {
      try {
        const { source } = await getPreview(target);
        if (stale || !renderer.current) return;
        renderer.current.setSource(source);
        setView({ zoom: 1, x: 0, y: 0 });
        setLoadedId(target.id);
        setRevision((n) => n + 1);
      } catch (e) {
        if (!stale) setFault(`Không mở được ảnh: ${String(e)}`);
      }
    })();
    return () => {
      stale = true;
    };
  }, [id]);

  useEffect(() => {
    if (!loadedId || loadedId !== id || status === 'error') return;
    const target = useStore.getState().photos.find((p) => p.id === loadedId);
    if (!target) return;
    let stale = false;
    getAnalysis(target).then(
      (analysis) => {
        if (stale || !renderer.current) return;
        renderer.current.setAnalysis(analysis);
        setRevision((n) => n + 1);
      },
      () => {}, // the panel shows the error and offers a retry
    );
    return () => {
      stale = true;
    };
  }, [loadedId, id, status]);

  const edit = photo?.edit;
  const ready = !!photo && loadedId === photo.id;
  // The area being worked on, with the stroke being painted on it.
  const area = useStore((s) => s.region);
  const region = tab === 'region' && !showOriginal ? edit?.regions.find((r) => r.id === area.id) : undefined;
  const [live, setLive] = useState<Stroke | null>(null);
  // Or the part the seasons keep, with the stroke being painted on it.
  const keepBrush = useStore((s) => s.keepBrush);
  const keeping =
    tab === 'season' && !!keepBrush.paint && ready && !showOriginal && !!edit && (edit.season?.kind ?? 'none') !== 'none';
  const shown: Edit | undefined =
    edit && cropping
      ? { ...edit, crop: { ...edit.crop, ...FULL_FRAME } }
      : edit && keeping && live
        ? { ...edit, season: { ...edit.season, keep: [...(edit.season.keep ?? []), live] } }
        : edit && region && live
          ? { ...edit, regions: edit.regions.map((r) => (r === region ? { ...r, strokes: [...r.strokes, live] } : r)) }
          : edit;
  const marked = keeping ? KEEP_MARK : region && (area.peek || live || isPlain(region)) ? region.id : null;

  const draw = (e: Edit, amount: number, mark: string | null = null) => {
    try {
      renderer.current?.setBackground(getBackground(e));
      renderer.current?.setSkyImage(getSkyImage(e));
      renderer.current?.render(e, amount, mark);
      return true;
    } catch (error) {
      setFault(error instanceof Error ? error.message : String(error));
      return false;
    }
  };
  const amount = showOriginal ? 1 : compare && !cropping ? split : 0;
  const latest = useRef({ shown, amount, marked });
  latest.current = { shown, amount, marked };

  // Reading pixels back stalls the GPU, so the charts follow a drag at a lower rate.
  const scopes = useRef({ time: 0, timer: 0, original: '', cost: 0 });
  const measure = (e: Edit) => {
    const state = scopes.current;
    clearTimeout(state.timer);
    const run = () => {
      const start = performance.now();
      try {
        const key = `${loadedId}|${revision}|${JSON.stringify(e.crop)}`;
        if (key !== state.original) {
          publishFrame('original', renderer.current?.sample(e, 1) ?? null);
          state.original = key;
        }
        publishFrame('edited', renderer.current?.sample(e, 0) ?? null);
      } catch (error) {
        console.error(error);
      }
      // The charts are drawn right after this; what comes next tells how long it all took.
      state.time = performance.now();
      setTimeout(() => {
        state.time = performance.now();
        state.cost = state.time - start;
      });
    };
    // A slow machine spends at most a fifth of its time on them, so the photo stays in step.
    const wait = Math.max(SCOPE_MS, state.cost * 4) - (performance.now() - state.time);
    if (wait <= 0) run();
    else state.timer = window.setTimeout(run, wait);
  };
  useEffect(() => () => clearTimeout(scopes.current.timer), []);

  useEffect(() => {
    if (!ready || !shown) return;
    const frame = requestAnimationFrame(() => {
      if (draw(shown, amount, marked) && watched) measure(shown);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, edit, live, marked, cropping, amount, revision, watched]);

  useEffect(() => {
    if (!ready || !photo || !photo.past.length) return;
    if (needsAnalysis(photo.edit) && status !== 'done') return;
    const timer = setTimeout(() => {
      if (!draw(photo.edit, 0)) return;
      void updateThumb(photo.id, canvas.current!).catch(console.error);
      const now = latest.current;
      if (now.shown && (now.shown !== photo.edit || now.amount || now.marked)) draw(now.shown, now.amount, now.marked);
    }, 800);
    return () => clearTimeout(timer);
  }, [ready, edit, status]);

  // ------------------------------------------------------------ layout, zoom and pan

  const [pw, ph] = photo && shown ? outputSize(photo.width, photo.height, shown.crop) : [1, 1];
  const pad = cropping ? 48 : 24;
  const fit = Math.max(0.001, Math.min((box.w - pad * 2) / pw, (box.h - pad * 2) / ph, 1));
  const zoom = cropping ? 1 : view.zoom;
  const width = pw * fit * zoom;
  const height = ph * fit * zoom;
  const left = (box.w - width) / 2 + (cropping ? 0 : view.x);
  const top = (box.h - height) / 2 + (cropping ? 0 : view.y);

  useEffect(() => {
    const el = stage.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cx = e.clientX - r.left - r.width / 2;
      const cy = e.clientY - r.top - r.height / 2;
      setView((v) => {
        const next = clamp(v.zoom * Math.exp(-e.deltaY * 0.0015), 1, MAX_ZOOM);
        if (next === 1) return { zoom: 1, x: 0, y: 0 };
        const k = next / v.zoom;
        return { zoom: next, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // One pointer pans a zoomed photo; two fingers pinch.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const panMove = (e: PointerEvent) => {
    const points = touches.current;
    const last = points.get(e.pointerId);
    if (!last || cropping) return;
    const now = { x: e.clientX, y: e.clientY };
    points.set(e.pointerId, now);
    if (points.size === 1) {
      if (view.zoom > 1) setView((v) => ({ ...v, x: v.x + now.x - last.x, y: v.y + now.y - last.y }));
      return;
    }
    const other = [...points].find(([id]) => id !== e.pointerId)![1];
    const spread = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
    const k = spread(now) / spread(last);
    const r = stage.current!.getBoundingClientRect();
    const cx = (now.x + other.x) / 2 - r.left - r.width / 2;
    const cy = (now.y + other.y) / 2 - r.top - r.height / 2;
    setView((v) => {
      const next = clamp(v.zoom * k, 1, MAX_ZOOM);
      if (next === 1) return { zoom: 1, x: 0, y: 0 };
      const by = next / v.zoom;
      return {
        zoom: next,
        x: cx - (cx - v.x) * by + (now.x - last.x) / 2,
        y: cy - (cy - v.y) * by + (now.y - last.y) / 2,
      };
    });
  };
  const release = (e: PointerEvent) => touches.current.delete(e.pointerId);

  // ------------------------------------------------------------ healing brush

  const brush = useStore((s) => s.brush);
  const painting = (!!region && !!area.paint && ready) || keeping;
  const brushing = (brush.on && tab === 'heal' && ready && !showOriginal) || painting;
  const brushSize = keeping ? keepBrush.size : painting ? area.size : brush.size;
  const ring = useRef<HTMLDivElement>(null);
  /** The stroke being painted, in 0..1 of the frame. */
  const stroke = useRef<Point[] | null>(null);
  const [trail, setTrail] = useState<Point[]>([]);

  const framePoint = (e: PointerEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const moveRing = (e: PointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    ring.current?.style.setProperty('translate', `${e.clientX - r.left}px ${e.clientY - r.top}px`);
    ring.current?.toggleAttribute('data-visible', e.pointerType !== 'touch');
  };
  const dropStroke = () => {
    stroke.current = null;
    setTrail([]);
    setLive(null);
  };
  /** The brush's radius in the photo. */
  const reach = photo && edit ? (brushSize / 2 / width) * frameSpan(photo.width, photo.height, edit.crop) : 0;
  const paint = ([u, v]: Point) => {
    const at = renderer.current?.locate(edit!, u, v);
    if (!at) return;
    setLive((old) => {
      if (!old) return { r: reach, erase: keeping ? keepBrush.paint === 'free' : area.paint === 'erase', points: [at] };
      const last = old.points[old.points.length - 1];
      // Closer points would not show, only make the photo larger to store.
      return Math.hypot(at[0] - last[0], at[1] - last[1]) < reach * 0.12 ? old : { ...old, points: [...old.points, at] };
    });
  };
  const finishStroke = async () => {
    const points = stroke.current;
    const gl = renderer.current;
    stroke.current = null;
    if (!points || !gl || !photo || !edit) return setTrail([]);
    const path = points.map(([u, v]) => gl.locate(edit, u, v)!);
    try {
      const heal = await planHeal(photo, path, reach);
      const state = useStore.getState();
      if (state.currentId !== photo.id) return;
      if (heal) state.addHeal(heal);
      else set({ notice: 'Không tìm được vùng da sạch gần đó để lấp. Hãy thử cọ nhỏ hơn.' });
    } catch (error) {
      console.error(error);
      set({ notice: `Không xóa được vết: ${String(error)}` });
    } finally {
      setTrail([]);
    }
  };
  useEffect(dropStroke, [id, brushing]);

  return (
    <div
      ref={stage}
      className="stage"
      data-pan={(zoom > 1 && !brushing) || undefined}
      data-brush={brushing || undefined}
      onPointerDown={(e) => {
        touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        e.currentTarget.setPointerCapture(e.pointerId);
        if (!brushing) return;
        moveRing(e);
        if (touches.current.size > 1) return dropStroke(); // a second finger means zooming
        if (e.button !== 0) return e.preventDefault(); // the middle button pans
        const [u, v] = framePoint(e);
        if (u < 0 || v < 0 || u > 1 || v > 1) return;
        stroke.current = [[u, v]];
        if (painting) paint([u, v]);
        else setTrail(stroke.current);
      }}
      onPointerMove={(e) => {
        if (brushing) moveRing(e);
        if (!stroke.current) return panMove(e);
        touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        stroke.current = [...stroke.current, framePoint(e)];
        if (painting) paint(framePoint(e));
        else setTrail(stroke.current);
      }}
      onPointerUp={(e) => {
        release(e);
        if (!stroke.current) return;
        if (!painting) return void finishStroke();
        if (live && keeping) useStore.getState().addKeepStroke(live);
        else if (live && region) useStore.getState().addStroke(region.id, live);
        dropStroke();
      }}
      onPointerCancel={(e) => {
        release(e);
        dropStroke();
      }}
      onPointerLeave={() => ring.current?.removeAttribute('data-visible')}
      onDoubleClick={() => brushing || setView(view.zoom > 1 ? { zoom: 1, x: 0, y: 0 } : { zoom: 2.5, x: 0, y: 0 })}
    >
      {photo && !fault && <Ghost photo={photo} ready={ready} style={{ left, top, width, height }} />}
      <div
        className="frame"
        data-ready={ready || undefined}
        data-transparent={edit?.bg.mode === 'transparent' || undefined}
        style={{ left, top, width, height, visibility: ready ? 'visible' : 'hidden' }}
      >
        <canvas ref={canvas} aria-label={photo ? `Ảnh đang chỉnh: ${photo.name}` : undefined} />
        {compare && !cropping && !showOriginal && <SplitHandle value={split} onChange={setSplit} />}
        {ready && status === 'running' && <FaceSearch />}
        {trail.length > 0 && (
          <svg className="trail" viewBox={`0 0 ${width} ${height}`} aria-hidden>
            <polyline
              points={[...trail, trail[trail.length - 1]].map(([u, v]) => `${u * width},${v * height}`).join(' ')}
              strokeWidth={brushSize}
            />
          </svg>
        )}
        {ready && photo && region && !painting && <RegionHandles photo={photo} region={region} width={width} height={height} />}
        {ready && photo && (tab === 'portrait' || tab === 'makeup') && !showOriginal && (
          <FaceMarks photo={photo} width={width} height={height} />
        )}
        {cropping && photo && edit && (
          <CropOverlay crop={edit.crop} size={orientedSize(photo.width, photo.height, edit.crop)} />
        )}
      </div>
      {brushing && <div ref={ring} className="brush-ring" style={{ width: brushSize, height: brushSize }} aria-hidden />}
      {photo && !ready && !fault && (
        <p className="stage-note load-note" role="status">
          <Shutter /> Đang mở ảnh
        </p>
      )}
      {ready && !fault && <SearchNote key={id} status={analysis} />}
      {fault && (
        <p className="stage-note" role="alert">
          {fault}
        </p>
      )}
      {photo && (
        <div className="stage-info" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <span>{pw} × {ph}</span>
          <button onClick={() => setView({ zoom: 1, x: 0, y: 0 })} disabled={zoom === 1}>
            {Math.round(fit * zoom * 100)}%
          </button>
          <button
            onPointerDown={() => set({ showOriginal: true })}
            onPointerUp={() => set({ showOriginal: false })}
            onPointerLeave={() => set({ showOriginal: false })}
          >
            Giữ để xem gốc
          </button>
        </div>
      )}
    </div>
  );
});

function SplitHandle({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    onChange(clamp((e.clientX - r.left) / r.width));
  };
  return (
    <>
      <div
        className="split"
        role="slider"
        tabIndex={0}
        aria-label="Vị trí so sánh"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        style={{ left: `${value * 100}%` }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={move}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key];
          if (!by) return;
          e.stopPropagation();
          onChange(clamp(value + by));
        }}
      />
      <span className="split-label" style={{ right: `calc(${100 - value * 100}% + 10px)` }}>Gốc</span>
      <span className="split-label" style={{ left: `calc(${value * 100}% + 10px)` }}>Đã chỉnh</span>
    </>
  );
}

const HANDLES = [
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
];
const MIN_CROP = 0.05;

function CropOverlay({ crop, size }: { crop: Crop; size: [number, number] }) {
  const setCrop = useStore((s) => s.setCrop);
  const root = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; crop: Crop; hx: number; hy: number } | null>(null);

  const begin = (hx: number, hy: number) => (e: PointerEvent) => {
    e.stopPropagation();
    root.current!.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, y: e.clientY, crop, hx, hy };
  };
  const move = (e: PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const r = root.current!.getBoundingClientRect();
    const dx = (e.clientX - s.x) / r.width;
    const dy = (e.clientY - s.y) / r.height;
    const c = s.crop;
    if (!s.hx && !s.hy) {
      setCrop({ x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) });
      return;
    }
    // The side or corner opposite the handle stays put.
    const maxW = s.hx < 0 ? c.x + c.w : 1 - c.x;
    const maxH = s.hy < 0 ? c.y + c.h : 1 - c.y;
    let w = s.hx ? clamp(c.w + dx * s.hx, MIN_CROP, maxW) : c.w;
    let h = s.hy ? clamp(c.h + dy * s.hy, MIN_CROP, maxH) : c.h;
    if (c.aspect) {
      const k = c.aspect / (size[0] / size[1]); // w / h in normalised units
      if (!s.hx) w = h * k;
      w = Math.min(w, maxW, maxH * k);
      h = w / k;
    }
    setCrop({
      w,
      h,
      x: s.hx < 0 ? c.x + c.w - w : c.x,
      y: s.hy < 0 ? c.y + c.h - h : c.y,
    });
  };

  return (
    <div
      ref={root}
      className="crop"
      onPointerMove={move}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div
        className="crop-box"
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.w * 100}%`,
          height: `${crop.h * 100}%`,
        }}
        onPointerDown={begin(0, 0)}
      >
        {HANDLES.map(([x, y]) => (
          <i
            key={`${x}${y}`}
            style={{
              left: `${(x + 1) * 50}%`,
              top: `${(y + 1) * 50}%`,
              cursor: x && y ? (x === y ? 'nwse-resize' : 'nesw-resize') : x ? 'ew-resize' : 'ns-resize',
            }}
            onPointerDown={begin(x, y)}
          />
        ))}
      </div>
    </div>
  );
}
