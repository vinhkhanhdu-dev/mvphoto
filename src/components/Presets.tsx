import { Plus, X } from 'lucide-react';
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { DEFAULT_EDIT } from '../engine/edit';
import { Renderer } from '../engine/renderer';
import { getSmallPreview } from '../media';
import { COLOR_PRESETS, PORTRAIT_PRESETS, applyPreset, type Preset } from '../presets';
import { currentPhoto, useStore } from '../store';

/** The preset whose settings the photo currently has, if any. */
const isActive = (preset: Preset, edit: typeof DEFAULT_EDIT) => {
  const applied = applyPreset(edit, preset);
  return (
    JSON.stringify([applied.params, applied.curve]) === JSON.stringify([edit.params, edit.curve])
  );
};

export const Presets = memo(function Presets() {
  const id = useStore((s) => s.currentId);
  // Which preset matches can be worked out a moment later; a slider being dragged cannot wait.
  const edit = useDeferredValue(useStore((s) => currentPhoto(s)?.edit));
  const change = useStore((s) => s.change);
  const userPresets = useStore((s) => s.userPresets);
  const addUserPreset = useStore((s) => s.addUserPreset);
  const removeUserPreset = useStore((s) => s.removeUserPreset);
  const [name, setName] = useState('');
  const previews = useRef(new Map<string, HTMLCanvasElement>());
  const renderer = useRef<Renderer | null>(null);

  useEffect(() => {
    return () => {
      renderer.current?.destroy();
      renderer.current = null;
    };
  }, []);

  useEffect(() => {
    const photo = currentPhoto(useStore.getState());
    if (!photo) return;
    let stale = false;
    void (async () => {
      const bitmap = await getSmallPreview(photo, 220);
      if (!stale) {
        const r = (renderer.current ??= new Renderer(document.createElement('canvas')));
        r.setSource(bitmap);
        for (const preset of COLOR_PRESETS) {
          const target = previews.current.get(preset.id);
          if (!target) continue;
          r.render(applyPreset(DEFAULT_EDIT, preset));
          target.width = r.canvas.width;
          target.height = r.canvas.height;
          target.getContext('2d')!.drawImage(r.canvas, 0, 0);
          target.dataset.ready = '';
        }
      }
      bitmap.close();
    })().catch(console.error);
    return () => {
      stale = true;
    };
  }, [id]);

  const apply = (preset: Preset) => change((e) => applyPreset(e, preset));
  const matching = useMemo(() => {
    const all = [...PORTRAIT_PRESETS, ...COLOR_PRESETS, ...userPresets];
    return new Set(all.filter((p) => edit && isActive(p, edit)).map((p) => p.id));
  }, [edit, userPresets]);
  const active = (preset: Preset) => matching.has(preset.id);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    addUserPreset(name.trim());
    setName('');
  };

  return (
    <aside className="presets">
      <h2>Retouch nhanh</h2>
      <ul className="preset-list">
        {PORTRAIT_PRESETS.map((p) => (
          <li key={p.id}>
            <button aria-pressed={active(p)} disabled={!id} onClick={() => apply(p)}>
              {p.name}
            </button>
          </li>
        ))}
      </ul>

      <h2>Màu</h2>
      <ul className="preset-grid">
        {COLOR_PRESETS.map((p) => (
          <li key={p.id}>
            <button aria-pressed={active(p)} disabled={!id} onClick={() => apply(p)}>
              <canvas
                aria-hidden
                ref={(el) => {
                  if (el) previews.current.set(p.id, el);
                }}
              />
              <span>{p.name}</span>
            </button>
          </li>
        ))}
      </ul>

      <h2>Preset của tôi</h2>
      {userPresets.length > 0 && (
        <ul className="preset-list">
          {userPresets.map((p) => (
            <li key={p.id}>
              <button aria-pressed={active(p)} disabled={!id} onClick={() => apply(p)}>
                {p.name}
              </button>
              <button className="icon" aria-label={`Xóa preset ${p.name}`} onClick={() => removeUserPreset(p.id)}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="preset-save" onSubmit={save}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Lưu chỉnh sửa hiện tại…"
          aria-label="Tên preset mới"
          disabled={!id}
          maxLength={40}
        />
        <button className="icon" aria-label="Lưu preset" disabled={!id || !name.trim()}>
          <Plus size={16} />
        </button>
      </form>
    </aside>
  );
});
