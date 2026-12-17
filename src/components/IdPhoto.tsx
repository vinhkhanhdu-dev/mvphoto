import { AlertTriangle, ArrowUp, Camera as CameraIcon, Check, Download, IdCard, ImagePlus, LayoutGrid, LogIn, Plus, Printer, Redo2, RotateCcw, SlidersHorizontal, Smartphone, Sparkles, Undo2, User, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BLUE, ID_SPECS, NO_ADJUST, planSheet, SHEETS, WHITE, type Adjust } from '../engine/idspec';
import { askCodex, bodyMissing, CodexError, cutOut, draw, drawSheet, fitBody, miniature, openPhoto, photoFile, printSheet, remake, sheetFile, signIn, STUDIO, TASKS, WISH_LENGTH, type Look, type Source, type Task } from '../idphoto';
import { isNative, saveBlobs } from '../media';
import { Camera } from './Camera';
import { Choice, Slider } from './controls';
import { Shutter } from './Loading';

/** One state of the photo to go on from or to come back to. The first is what this device made. */
interface Step {
  id: string;
  label: string;
  source: Source;
  thumb: string;
  task?: Task;
  from?: Step;
}
const MOST_STEPS = 10;

interface Person {
  id: string;
  name: string;
  thumb: string;
  step: string | null;
  problem?: string;
  own?: Source;
  steps: Step[];
  /** The step that is shown, saved and gone on from. */
  at: number;
  doing?: string;
  /** Set while Codex is at it: when it began, or 0 while waiting for its turn. */
  since?: number;
  cut?: ImageBitmap;
  adjust: Adjust;
}

const COLORS = [
  { value: WHITE, label: 'Trắng' },
  { value: BLUE, label: 'Xanh dương' },
  { value: '#8ec5ee', label: 'Xanh nhạt' },
  { value: '#c8202f', label: 'Đỏ' },
  { value: '#e3e6e8', label: 'Xám nhạt' },
];

const shown = (p: Person) => p.steps[p.at]?.source;

/** Remembered once chosen, as it sends photos to OpenAI. */
const CODEX_KEY = 'editphoto-id-codex';

/** From any portraits to photos for papers: cut out, straightened, on a plain background, ready to print. */
export function IdPhoto({ files, accept, onEdit, onClose }: { files: File[]; accept: string; onEdit: (file: File) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [spec, setSpec] = useState(ID_SPECS[0]);
  const [bg, setBg] = useState(ID_SPECS[0].bg);
  const [light, setLight] = useState(true);
  const [retouch, setRetouch] = useState(false);
  const [paper, setPaper] = useState(SHEETS[0]);
  const [view, setView] = useState<'photo' | 'sheet'>('photo');
  const [shooting, setShooting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [wish, setWish] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [codex, setCodex] = useState<{ installed: boolean; ready: boolean } | null>(null);
  const [wanted, setWanted] = useState(() => !isNative && localStorage.getItem(CODEX_KEY) === '1');
  const [signingIn, setSigningIn] = useState<AbortController | null>(null);
  const alive = useRef(true);
  const work = useRef<Promise<unknown>>(Promise.resolve());
  /** Photos are with Codex a few at a time, each in a lane of its own. */
  const lanes = useRef(Array.from({ length: 3 }, () => ({ queued: 0, last: Promise.resolve() as Promise<unknown> })));
  const jobs = useRef(new Map<string, AbortController>());

  const change = (id: string, patch: Partial<Person>) =>
    alive.current && setPeople((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  const add = (list: File[]) => {
    const fresh = list.map((file): { file: File; person: Person } => ({
      file,
      person: { id: crypto.randomUUID(), name: file.name.replace(/\.[^.]+$/, ''), thumb: URL.createObjectURL(file), step: 'Đang chờ', steps: [], at: 0, adjust: NO_ADJUST },
    }));
    if (!fresh.length) return;
    setPeople((p) => [...p, ...fresh.map((f) => f.person)]);
    setCurrentId(fresh[0].person.id);
    for (const { file, person } of fresh) {
      work.current = work.current.then(async () => {
        if (!alive.current) return;
        change(person.id, { step: 'Tìm khuôn mặt và tách phông' });
        try {
          const own = await openPhoto(file, (n) => change(person.id, { step: n < 1 ? `Tải mô hình AI ${Math.round(n * 100)}%` : 'Tìm khuôn mặt và tách phông' }));
          change(person.id, { own, steps: [{ id: person.id, label: 'Trên máy', source: own, thumb: miniature(own) }], step: 'Căn khung và cân sáng' });
        } catch (e) {
          console.error(e);
          change(person.id, { step: null, problem: e instanceof Error ? e.message : String(e) });
        }
      });
    }
  };

  useEffect(() => {
    alive.current = true;
    dialog.current!.showModal();
    if (files.length) add(files);
    if (!isNative) void askCodex().then((c) => alive.current && setCodex(c));
    return () => {
      alive.current = false;
      for (const job of jobs.current.values()) job.abort();
    };
  }, []);

  const on = wanted && !!codex?.ready;

  /** Codex takes the step `from` and does `task` to it; what comes out is a new step. */
  const goOn = (p: Person, task: Task, from: Step) => {
    jobs.current.get(p.id)?.abort();
    const job = new AbortController();
    jobs.current.set(p.id, job);
    last.current.set(p.id, { task, from });
    setNote(null);
    change(p.id, { since: 0, doing: task.label });
    const lane = lanes.current.reduce((best, l) => (l.queued < best.queued ? l : best));
    lane.queued++;
    lane.last = lane.last.then(async () => {
      if (job.signal.aborted) return;
      change(p.id, { since: Date.now() });
      try {
        const source = await remake(from.source, p.own!, task, job.signal);
        const step: Step = { id: crypto.randomUUID(), task, from, label: task.label, source, thumb: miniature(source) };
        if (alive.current && !job.signal.aborted)
          setPeople((list) =>
            list.map((q) => {
              if (q.id !== p.id) return q;
              // The oldest results go when there are many; the first step is the photo itself.
              const steps = [...q.steps, step].filter((_, i, all) => i === 0 || i > all.length - MOST_STEPS);
              return { ...q, steps, at: steps.length - 1 };
            }),
          );
      } catch (e) {
        if (job.signal.aborted || !alive.current) return;
        console.warn(e);
        setNote(e instanceof CodexError ? e.message : 'Không xử lý được bằng Codex, vẫn giữ ảnh trước đó.');
        if (e instanceof CodexError && e.kind === 'login') setCodex({ installed: true, ready: false });
        else failed.current.add(p.id);
      } finally {
        if (jobs.current.get(p.id) === job) {
          jobs.current.delete(p.id);
          change(p.id, { since: undefined });
        }
      }
    }).finally(() => lane.queued--);
  };
  /** What was asked for last, to ask again. */
  const last = useRef(new Map<string, { task: Task; from: Step }>());
  /** Not tried again by itself; the user can ask for it. */
  const failed = useRef(new Set<string>());
  const stopOne = (p: Person) => {
    failed.current.add(p.id);
    jobs.current.get(p.id)?.abort();
    jobs.current.delete(p.id);
    change(p.id, { since: undefined });
  };

  // Everyone goes through Codex by themselves once it is switched on.
  useEffect(() => {
    if (!on) {
      for (const p of people) if (jobs.current.has(p.id)) (stopOne(p), failed.current.delete(p.id));
      return;
    }
    for (const p of people) if (p.steps.length === 1 && !jobs.current.has(p.id) && !failed.current.has(p.id)) goOn(p, STUDIO, p.steps[0]);
  }, [people, on]);

  const choose = (yes: boolean) => {
    localStorage.setItem(CODEX_KEY, yes ? '1' : '0');
    failed.current.clear();
    setNote(null);
    setWanted(yes);
    setPeople((list) => list.map((p) => ({ ...p, at: yes ? Math.max(0, p.steps.length - 1) : 0 })));
  };
  const logIn = async () => {
    const stop = new AbortController();
    setSigningIn(stop);
    setNote(null);
    const ok = await signIn(stop.signal).catch(() => false);
    if (!alive.current) return;
    setSigningIn(null);
    if (ok) setCodex({ installed: true, ready: true });
    else if (!stop.signal.aborted) setNote('Chưa đăng nhập được OpenAI. Hãy thử lại.');
  };

  const way = !isNative && (
    <div className="id-way">
      <div className="segments" role="radiogroup" aria-label="Cách xử lý">
        <button role="radio" aria-checked={!wanted} onClick={() => choose(false)}>
          <Smartphone size={14} aria-hidden /> Trên máy, vài giây
        </button>
        <button role="radio" aria-checked={wanted} disabled={!codex?.installed} onClick={() => choose(true)}>
          <Sparkles size={14} aria-hidden /> Codex, kỹ hơn
        </button>
      </div>
      {codex && !codex.installed ? (
        <p className="hint">Codex chỉ dùng được khi chạy web này trên máy tính đã cài Codex CLI.</p>
      ) : !wanted ? (
        <p className="hint">Ảnh không rời khỏi máy. Chọn Codex nếu mép tóc, vai hoặc ánh sáng chưa đẹp.</p>
      ) : codex && !codex.ready ? (
        <>
          <button className="primary" disabled={!!signingIn} onClick={() => void logIn()}>
            {signingIn ? <Shutter size={16} /> : <LogIn size={16} aria-hidden />} {signingIn ? 'Đang chờ bạn đăng nhập trên trình duyệt' : 'Đăng nhập OpenAI'}
          </button>
          {signingIn && (
            <button className="link" onClick={() => signingIn.abort()}>
              Hủy đăng nhập
            </button>
          )}
        </>
      ) : (
        <p className="hint">Ảnh được gửi tới OpenAI bằng tài khoản ChatGPT của bạn, mỗi ảnh khoảng một phút. Tóc, cổ, vai và ánh sáng được vẽ lại; khuôn mặt ghép lại từ ảnh gốc.</p>
      )}
    </div>
  );

  // The cut-out is made anew whenever the person or the finish changes; moving it around is not.
  const made = useRef(new Map<string, string>());
  useEffect(() => {
    for (const p of people) {
      const source = shown(p);
      const key = `${p.steps[p.at]?.id}|${light}|${retouch}`;
      if (!source || made.current.get(p.id) === key) continue;
      made.current.set(p.id, key);
      void cutOut(source, { light, retouch }).then(
        (cut) => made.current.get(p.id) === key && change(p.id, { cut, step: null }),
        (e) => change(p.id, { step: null, problem: String(e) }),
      );
    }
  }, [people, light, retouch]);

  const current = people.find((p) => p.id === currentId) ?? null;
  const here = current ? current.steps[current.at] : undefined;
  const source = here?.source;
  const working = current?.since !== undefined;
  const move = (by: number) => {
    if (current) change(current.id, { at: Math.max(0, Math.min(current.steps.length - 1, current.at + by)) });
  };
  const ready = people.filter((p) => p.cut && shown(p));
  const lookOf = (p: Person): Look => ({ cut: p.cut!, head: shown(p)!.head, spec, bg, adjust: fitBody(shown(p)!, spec, p.adjust) });
  const plan = useMemo(() => planSheet(paper, spec), [paper, spec]);
  const perSheet = plan.cols * plan.rows;
  const checks = source && current
    ? [...source.checks, ...(bodyMissing(source, spec, fitBody(source, spec, current.adjust)) ? [{ ok: false, text: 'Ảnh thiếu phần vai, hãy phóng to mặt hoặc chụp rộng hơn' }] : [])]
    : [];

  const save = async (what: 'photo' | 'sheet') => {
    setSaving(true);
    setNote(null);
    try {
      const used = new Set<string>();
      const items = [];
      for (const p of ready) {
        const kind = what === 'photo' ? spec.id : `${spec.id}-to-${paper.id}`;
        let name = `${p.name}-${kind}.jpg`;
        for (let n = 2; used.has(name); n++) name = `${p.name}-${kind} (${n}).jpg`;
        used.add(name);
        items.push({ name, blob: await (what === 'photo' ? photoFile(lookOf(p)) : sheetFile(lookOf(p), paper)) });
      }
      await saveBlobs(items, `${what === 'photo' ? 'Anh-the' : 'To-in'}-${spec.id}.zip`);
      setNote(`Đã lưu ${items.length} ${what === 'photo' ? 'ảnh' : 'tờ in'}${isNative ? ' vào thư mục Pictures/EditPhoto' : ''}.`);
    } catch (e) {
      console.error(e);
      setNote('Không lưu được ảnh. Hãy thử lại.');
    } finally {
      setSaving(false);
    }
  };

  const edit = async () => {
    setSaving(true);
    try {
      onEdit(new File([await photoFile(lookOf(current!))], `${current!.name}-${spec.id}.jpg`, { type: 'image/jpeg' }));
      dialog.current!.close();
    } catch (e) {
      console.error(e);
      setNote('Không mở được ảnh này. Hãy thử lại.');
      setSaving(false);
    }
  };

  const adjust = (patch: Partial<Adjust>) => current && change(current.id, { adjust: { ...current.adjust, ...patch } });

  return (
    <dialog
      ref={dialog}
      className="idphoto"
      aria-labelledby="id-title"
      onKeyDown={(e) => {
        const key = e.key.toLowerCase();
        if (!(e.ctrlKey || e.metaKey) || (key !== 'z' && key !== 'y') || (e.target as HTMLElement).matches('input[type=text], input[type=number]')) return;
        e.preventDefault();
        move(key === 'y' || e.shiftKey ? 1 : -1);
      }}
      onClose={(e) => e.target === dialog.current && onClose()}
    >
      <header className="id-bar">
        <IdCard size={20} aria-hidden />
        <h2 id="id-title">Ảnh thẻ, giấy tờ</h2>
        <button className="icon" aria-label="Đóng" onClick={() => dialog.current!.close()}>
          <X size={20} />
        </button>
      </header>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(e) => {
          add([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />

      {!people.length ? (
        <div className="id-start">
          <div className="id-sample" aria-hidden>
            <User />
            <i />
          </div>
          <h3>Từ ảnh chân dung bất kỳ thành ảnh giấy tờ</h3>
          <ol className="tether-steps">
            <li>Tự tìm khuôn mặt, dựng thẳng đầu và căn đúng tỷ lệ.</li>
            <li>Tự tách người, thay phông trắng hoặc xanh, cân lại ánh sáng.</li>
            <li>Lưu ảnh lẻ hoặc tờ in nhiều ảnh có sẵn đường cắt.</li>
          </ol>
          <div className="home-start">
            <button onClick={() => setShooting(true)}>
              <CameraIcon size={18} aria-hidden /> Chụp ảnh
            </button>
            <button className="primary" onClick={() => input.current!.click()}>
              <ImagePlus size={18} aria-hidden /> Chọn ảnh
            </button>
          </div>
          {way}
          <p className="hint">Chọn được nhiều người một lượt. Nên nhìn thẳng, thấy đủ đầu và hai vai.</p>
        </div>
      ) : (
        <div className="id-work">
          <section className="id-stage">
            <div className="segments" role="radiogroup" aria-label="Xem">
              <button role="radio" aria-checked={view === 'photo'} onClick={() => setView('photo')}>
                <User size={14} aria-hidden /> Ảnh
              </button>
              <button role="radio" aria-checked={view === 'sheet'} onClick={() => setView('sheet')}>
                <LayoutGrid size={14} aria-hidden /> Tờ in {paper.label}
              </button>
            </div>
            <div className="id-view">
              {current?.cut && source ? (
                <Preview look={lookOf(current)} paper={view === 'sheet' ? paper : null} />
              ) : (
                current && <img className="id-raw" data-busy={current.step ? true : undefined} src={current.thumb} alt="" />
              )}
              {current?.step && (
                <p className="tether-note" role="status">
                  <Shutter size={16} /> {current.step}
                </p>
              )}
              {current && !current.step && current.since !== undefined && (
                <p className="tether-note" role="status">
                  <Shutter size={16} /> {current.since ? <Elapsed what={current.doing ?? ''} since={current.since} /> : 'Đang chờ đến lượt Codex'}
                  <button className="link" onClick={() => stopOne(current)}>
                    Hủy
                  </button>
                </p>
              )}
              {current?.problem && (
                <p className="tether-note" data-bad role="alert">
                  {current.problem}
                </p>
              )}
            </div>
            <ul className="id-checks" aria-label="Kiểm tra ảnh">
              {checks.map((c) => (
                <li key={c.text} data-bad={!c.ok || undefined}>
                  {c.ok ? <Check size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />} {c.text}
                </li>
              ))}
            </ul>
            <ul className="id-people">
              {people.length > 1 &&
                people.map((p) => (
                  <li key={p.id}>
                    <button aria-label={p.name} aria-pressed={p.id === currentId} data-bad={p.problem ? true : undefined} onClick={() => setCurrentId(p.id)}>
                      <img src={p.thumb} alt="" />
                      {(p.step || p.since !== undefined) && <Shutter size={16} />}
                    </button>
                  </li>
                ))}
              <li>
                <button className="id-add" aria-label="Thêm người" title="Thêm người" onClick={() => input.current!.click()}>
                  <Plus size={18} />
                </button>
              </li>
            </ul>
          </section>

          <section className="id-side">
            <div className="id-tools">
              {way && <h3>Cách xử lý</h3>}
              {way}
              {current && current.steps.length > 1 && (
                <>
                  <h3>
                    Lịch sử
                    <span className="id-moves">
                      <button className="icon" aria-label="Lùi một bước" title="Lùi một bước (Ctrl+Z)" disabled={!current.at} onClick={() => move(-1)}>
                        <Undo2 size={16} />
                      </button>
                      <button className="icon" aria-label="Tới một bước" title="Tới một bước (Ctrl+Shift+Z)" disabled={current.at >= current.steps.length - 1} onClick={() => move(1)}>
                        <Redo2 size={16} />
                      </button>
                    </span>
                  </h3>
                  <ol className="id-steps" aria-label="Lịch sử xử lý">
                    {current.steps.map((s, i) => {
                      const base = s.from ? current.steps.indexOf(s.from) : -1;
                      return (
                        <li key={s.id} ref={i === current.at ? intoView : undefined}>
                          <button aria-current={i === current.at ? 'step' : undefined} title={s.label} onClick={() => change(current.id, { at: i })}>
                            <img src={s.thumb} alt="" />
                            <b>{i + 1}</b>
                            <span>{s.label}</span>
                            {base >= 0 && base !== i - 1 && <small>từ bước {base + 1}</small>}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </>
              )}
              {on && here && current && (
                <>
                  <h3>
                    {current.steps.length > 1 ? `Làm tiếp từ bước ${current.at + 1}` : 'Làm tiếp bằng Codex'}
                    {last.current.has(current.id) && (
                      <button className="link" disabled={working} onClick={() => goOn(current, last.current.get(current.id)!.task, last.current.get(current.id)!.from)}>
                        <RotateCcw size={13} aria-hidden /> Làm lại
                      </button>
                    )}
                  </h3>
                  <div className="choice">
                    {(current.steps.length > 1 ? TASKS : [STUDIO, ...TASKS]).map((t) => (
                      <button key={t.id} disabled={working} onClick={() => goOn(current, t, here)}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <form
                    className="id-wish"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const text = wish.trim();
                      if (!text || working) return;
                      goOn(current, { id: 'wish', label: text, wish: text }, here);
                      setWish('');
                    }}
                  >
                    <input type="text" aria-label="Yêu cầu khác" placeholder="Yêu cầu khác, ví dụ: cà vạt màu đỏ đô" maxLength={WISH_LENGTH} value={wish} onChange={(e) => setWish(e.target.value)} />
                    <button className="icon" aria-label="Gửi yêu cầu" title="Gửi yêu cầu" disabled={working || !wish.trim()}>
                      <ArrowUp size={17} />
                    </button>
                  </form>
                  <p className="hint">Sửa được tóc, trang phục, cổ, vai và ánh sáng. Khuôn mặt luôn lấy từ ảnh gốc nên không đổi.</p>
                </>
              )}
              {current?.cut && (
                <button className="id-edit" disabled={saving} onClick={() => void edit()}>
                  <SlidersHorizontal size={15} aria-hidden /> Mở ảnh này trong trình chỉnh sửa
                </button>
              )}
              {current && current.steps.length > 1 && <p className="hint">Lịch sử mất khi đóng phần ảnh thẻ. Hãy lưu ảnh cần giữ trước.</p>}

              <h3>Khổ ảnh (cm)</h3>
              <div className="id-specs" role="radiogroup" aria-label="Khổ ảnh">
                {ID_SPECS.map((s) => (
                  <button
                    key={s.id}
                    role="radio"
                    aria-checked={s.id === spec.id}
                    onClick={() => {
                      setSpec(s);
                      setBg(s.bg);
                    }}
                  >
                    <i style={{ aspectRatio: `${s.w} / ${s.h}` }} />
                    <b>{s.label}</b>
                    <span>{s.hint}</span>
                  </button>
                ))}
              </div>
              {spec.note && <p className="note">{spec.note}</p>}

              <h3>Phông nền</h3>
              <div className="id-colors" role="radiogroup" aria-label="Phông nền">
                {COLORS.map((c) => (
                  <button key={c.value} role="radio" aria-checked={bg === c.value} aria-label={c.label} title={c.label} style={{ background: c.value }} onClick={() => setBg(c.value)} />
                ))}
                <input type="color" aria-label="Màu khác" title="Màu khác" value={bg} onChange={(e) => setBg(e.target.value)} />
              </div>

              <h3>Hoàn thiện</h3>
              <div className="choice">
                <button role="checkbox" aria-checked={light} onClick={() => setLight(!light)}>
                  Tự cân sáng
                </button>
                <button role="checkbox" aria-checked={retouch} onClick={() => setRetouch(!retouch)}>
                  Mịn da nhẹ
                </button>
              </div>

              {current?.own && (
                <>
                  <h3>
                    Căn khung
                    <button className="link" disabled={current.adjust === NO_ADJUST} onClick={() => change(current.id, { adjust: NO_ADJUST })}>
                      <RotateCcw size={13} aria-hidden /> Tự động
                    </button>
                  </h3>
                  <Slider label="Cỡ mặt" min={-25} max={25} def={0} value={current.adjust.size} onChange={(size) => adjust({ size })} />
                  <Slider label="Lên / xuống" min={-15} max={15} def={0} value={current.adjust.y} onChange={(y) => adjust({ y })} />
                  <Slider label="Trái / phải" min={-15} max={15} def={0} value={current.adjust.x} onChange={(x) => adjust({ x })} />
                  <Slider label="Xoay" min={-10} max={10} def={0} step={0.5} value={current.adjust.turn} onChange={(turn) => adjust({ turn })} />
                </>
              )}

              <h3>Giấy in</h3>
              <Choice label="Giấy in" options={SHEETS.map((s) => ({ value: s.id, label: s.label }))} value={paper.id} onChange={(id) => setPaper(SHEETS.find((s) => s.id === id)!)} />
              <p className="hint">
                Mỗi tờ {perSheet} ảnh {spec.label} cm, có đường cắt. Khi in, chọn đúng khổ giấy và tỷ lệ 100%.
              </p>
            </div>

            <footer className="id-actions">
              {note && (
                <p className="hint" role="status">
                  {note}
                </p>
              )}
              {!isNative && (
                <button className="icon" aria-label="In tờ này" title="In tờ này" disabled={!current?.cut} onClick={() => void printSheet(lookOf(current!), paper)}>
                  <Printer size={18} />
                </button>
              )}
              <button disabled={saving || !ready.length} onClick={() => void save('sheet')}>
                <LayoutGrid size={16} aria-hidden /> Lưu tờ in
              </button>
              <button className="primary" disabled={saving || !ready.length} onClick={() => void save('photo')}>
                {saving ? <Shutter size={16} /> : <Download size={16} aria-hidden />} {ready.length > 1 ? `Lưu ${ready.length} ảnh` : 'Lưu ảnh'}
              </button>
            </footer>
          </section>
        </div>
      )}

      {shooting && (
        <Camera
          onClose={() => setShooting(false)}
          onShot={(file) => {
            setShooting(false);
            add([file]);
          }}
        />
      )}
    </dialog>
  );
}

/** Keeps the chosen step in sight without moving the panel around it. */
const intoView = (li: HTMLLIElement | null) => {
  const row = li?.parentElement;
  if (row) row.scrollTo({ left: li.offsetLeft - row.offsetLeft - (row.clientWidth - li.offsetWidth) / 2, behavior: 'smooth' });
};

function Elapsed({ what, since }: { what: string; since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  return (
    <>
      <span className="id-doing">Codex: {what}</span> {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </>
  );
}

function Preview({ look, paper }: { look: Look; paper: { w: number; h: number } | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { cut, head, spec, bg, adjust } = look;
  useEffect(() => {
    const c = canvas.current!;
    if (paper) {
      const sheet = drawSheet(look, paper, 130).canvas;
      c.width = sheet.width;
      c.height = sheet.height;
      c.getContext('2d')!.drawImage(sheet, 0, 0);
    } else {
      c.width = spec.w * 18;
      c.height = spec.h * 18;
      draw(c.getContext('2d')!, cut, head, spec, bg, adjust);
    }
  }, [cut, head, spec, bg, adjust.size, adjust.x, adjust.y, adjust.turn, paper]);
  return <canvas key={paper ? 'sheet' : spec.id} ref={canvas} className="id-photo" role="img" aria-label={paper ? 'Tờ in' : `Ảnh ${spec.label} cm`} />;
}
