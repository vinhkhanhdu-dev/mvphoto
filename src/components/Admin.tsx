import { Copy, FileKey, KeyRound, MessageCircle, RefreshCw, Search, Send, ShieldAlert, Ticket, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { dropAdminKey, isoDay, issue, issuedList, keepAdminKey, lastDayOf, messageOf, today, type Issued } from '../admin';
import { fromBase32 } from '../license';

// Not taken from ../media, which would bring the whole photo engine into KVPhoto Admin.
const isNative = Capacitor.isNativePlatform();
const DAY = 86_400_000;
const vn = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('vi-VN', { timeZone: 'UTC' });
const daysLeft = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / DAY);

/** A machine code as people type it: any case, with or without dashes, O for 0, I or L for 1. */
function machineOf(text: string) {
  const bytes = fromBase32(text);
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const ok = clean.length === 16 && bytes?.length === 10;
  return { clean, ok, bad: !bytes && clean.length > 0 };
}

const TERMS = [
  { label: 'Không giới hạn', days: undefined },
  { label: '30 ngày', days: 30 },
  { label: '3 tháng', days: 90 },
  { label: '6 tháng', days: 180 },
  { label: '1 năm', days: 365 },
] as const;

function useToast() {
  const [text, setText] = useState<string | null>(null);
  const timer = useRef<number>(undefined);
  const show = (t: string) => {
    setText(t);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setText(null), 1800);
  };
  return [text, show] as const;
}

/** Puts the private key on this device, from license/private.jwk chosen as a file or pasted. */
export function AdminKeyForm({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keep = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      await keepAdminKey(value);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không nạp được khóa.');
    }
    setBusy(false);
  };
  return (
    <main className="license">
      <div className="license-card">
        <div className="license-head">
          <span className="logo license-logo">
            <FileKey size={24} strokeWidth={2.25} aria-hidden />
          </span>
          <h1>Nạp khóa quản trị</h1>
          <p>KVPhoto Admin tạo mã kích hoạt cho app KVPhoto. Nạp khóa một lần là dùng được.</p>
        </div>
        <p className="note admin-warn">
          <ShieldAlert size={16} aria-hidden /> Chỉ nạp trên máy của chính bạn. Ai có khóa này tạo được mã kích hoạt cho bất kỳ máy nào.
        </p>
        <label className="button admin-file">
          <FileKey size={17} aria-hidden /> Chọn file private.jwk
          <input
            type="file"
            accept=".jwk,.json,application/json,text/plain,*/*"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void keep(await file.text());
            }}
          />
        </label>
        <div className="license-input">
          <textarea
            rows={4}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={'Hoặc dán nội dung file: {"kty":"EC", …}'}
            aria-label="Nội dung file khóa"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
          />
        </div>
        {error && (
          <p className="note note-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary license-go" disabled={busy || !text.trim()} onClick={() => void keep(text)}>
          <KeyRound size={17} aria-hidden /> {busy ? 'Đang nạp…' : 'Nạp khóa'}
        </button>
        <p className="license-foot">File nằm ở thư mục license/ trên máy tính đã tạo khóa. Sau khi nạp, nội dung khóa không đọc ra được nữa.</p>
      </div>
    </main>
  );
}

/** Making codes on the phone: the same as `npm run admin`, with sending through the share sheet. */
export function AdminScreen({ onDropped }: { onDropped: () => void }) {
  const [machine, setMachine] = useState('');
  const [name, setName] = useState('');
  const [term, setTerm] = useState<{ days?: number; until?: string; custom?: boolean }>({ days: 365 });
  const [made, setMade] = useState<Issued | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<Issued[]>([]);
  const [query, setQuery] = useState('');
  const [toast, show] = useToast();
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => void issuedList().then(setList), []);

  const { clean, ok, bad } = machineOf(machine);
  const before = ok ? list.filter((e) => e.machine.replace(/-/g, '') === clean) : [];
  const machineNote = !clean
    ? '16 ký tự, khách thấy trên màn hình kích hoạt.'
    : bad
      ? 'Có ký tự không thuộc mã máy.'
      : !ok
        ? `Còn thiếu ${Math.max(0, 16 - clean.length)} ký tự.`
        : before.length
          ? `Đúng dạng. Đã cấp ${before.length} mã cho máy này, gần nhất ${vn(before[0].at.slice(0, 10))}.`
          : 'Đúng dạng.';
  let termNote: string;
  let termOk = true;
  try {
    const last = lastDayOf(term);
    if (term.custom && term.days === undefined && !term.until) {
      termNote = 'Nhập số ngày, hoặc chọn ngày hết hạn.';
      termOk = false;
    } else termNote = last === null ? 'Dùng mãi mãi trên máy đó.' : `Dùng được đến hết ngày ${vn(isoDay(last))}.`;
  } catch (e) {
    termNote = (e as Error).message;
    termOk = false;
  }

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      show(`Đã sao chép ${what}`);
    } catch {
      show('Không sao chép được, hãy nhấn giữ để chọn');
    }
  };
  const send = (e: Issued) => Share.share({ text: messageOf(e, vn), dialogTitle: 'Gửi mã kích hoạt' }).catch(() => {});

  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const entry = await issue({ machine: clean, name, lastDay: lastDayOf(term) });
      setMade(entry);
      setList((l) => [entry, ...l]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không tạo được mã.');
    }
    setBusy(false);
  };

  const q = query.trim().toLowerCase().replace(/-/g, '');
  const rows = list.filter((e) => !q || e.name.toLowerCase().includes(q) || e.machine.toLowerCase().replace(/-/g, '').includes(q));

  return (
    <div className="admin">
      <div className="admin-body" ref={top}>
        <header className="admin-bar">
          <span className="logo">
            <Ticket size={17} strokeWidth={2.25} aria-hidden />
          </span>
          <h1>
            KVPhoto <b>Admin</b>
            <small>Tạo mã kích hoạt</small>
          </h1>
        </header>

        <section className="license-card admin-card">
          <h2>
            <KeyRound size={16} aria-hidden /> Tạo mã mới
          </h2>
          <label className="admin-field">
            <span>Mã máy khách gửi</span>
            <input
              className="admin-machine"
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              maxLength={24}
              value={machine}
              onChange={(e) => {
                const next = machineOf(e.target.value);
                setMachine(next.ok ? next.clean.match(/.{4}/g)!.join('-') : e.target.value);
                if (next.ok && !name) {
                  const known = list.find((x) => x.machine.replace(/-/g, '') === next.clean);
                  if (known) setName(known.name);
                }
              }}
            />
            <small data-bad={bad || undefined} data-ok={ok || undefined}>
              {machineNote}
            </small>
          </label>
          <label className="admin-field">
            <span>Tên khách (hiện trong app, không bắt buộc)</span>
            <input placeholder="Ví dụ: Studio Ánh Dương" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="admin-field">
            <span>Thời hạn</span>
            <div className="admin-chips">
              {TERMS.map((t) => (
                <button key={t.label} aria-pressed={!term.custom && term.days === t.days} onClick={() => setTerm({ days: t.days })}>
                  {t.label}
                </button>
              ))}
              <button aria-pressed={!!term.custom} onClick={() => setTerm({ custom: true })}>
                Tùy chọn…
              </button>
            </div>
            {term.custom && (
              <div className="admin-custom">
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  placeholder="Số ngày"
                  aria-label="Số ngày"
                  value={term.days ?? ''}
                  onChange={(e) => setTerm({ custom: true, days: e.target.value ? Number(e.target.value) : undefined })}
                />
                <input type="date" aria-label="Hoặc đến ngày" value={term.until ?? ''} onChange={(e) => setTerm({ custom: true, until: e.target.value || undefined })} />
              </div>
            )}
            <small data-bad={!termOk || undefined}>{termNote}</small>
          </div>
          {error && (
            <p className="note note-error" role="alert">
              {error}
            </p>
          )}
          <button className="primary license-go" disabled={!ok || !termOk || busy} onClick={() => void make()}>
            <Ticket size={17} aria-hidden /> {busy ? 'Đang tạo…' : 'Tạo mã kích hoạt'}
          </button>
        </section>

        {made && (
          <section className="license-card admin-card admin-made" aria-live="polite">
            <h2>
              <Ticket size={16} aria-hidden /> Mã vừa tạo
            </h2>
            <dl className="admin-facts">
              <dt>Máy</dt>
              <dd className="mono">{made.machine}</dd>
              {made.name && (
                <>
                  <dt>Khách</dt>
                  <dd>{made.name}</dd>
                </>
              )}
              <dt>Hạn dùng</dt>
              <dd>{made.lastDay ? `đến hết ${vn(made.lastDay)}` : 'không giới hạn'}</dd>
            </dl>
            <code className="admin-code">{made.code}</code>
            <div className="admin-actions">
              {isNative && (
                <button className="primary" onClick={() => void send(made)}>
                  <Send size={16} aria-hidden /> Gửi cho khách
                </button>
              )}
              <button className={isNative ? undefined : 'primary'} onClick={() => void copy(made.code, 'mã kích hoạt')}>
                <Copy size={16} aria-hidden /> Sao chép mã
              </button>
              <button onClick={() => void copy(messageOf(made, vn), 'tin nhắn')}>
                <MessageCircle size={16} aria-hidden /> Sao chép tin nhắn
              </button>
            </div>
          </section>
        )}

        <section className="license-card admin-card">
          <div className="admin-list-head">
            <h2>
              Mã đã cấp <span>{list.length ? `${list.length} mã` : ''}</span>
            </h2>
            <label className="admin-search">
              <Search size={15} aria-hidden />
              <input type="search" placeholder="Tìm tên hoặc mã máy" aria-label="Tìm mã đã cấp" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
          {!rows.length ? (
            <p className="admin-none">{list.length ? 'Không có mã nào khớp.' : 'Chưa cấp mã nào trên máy này.'}</p>
          ) : (
            <ul className="admin-list">
              {rows.map((e) => {
                const left = e.lastDay ? daysLeft(e.lastDay) : null;
                return (
                  <li key={e.at + e.machine}>
                    <div className="admin-row">
                      <b>{e.name || 'Không tên'}</b>
                      <span className="mono">{e.machine}</span>
                      <span className="admin-badge" data-state={left === null ? undefined : left < 0 ? 'old' : left < 15 ? 'soon' : undefined}>
                        {left === null ? 'Không giới hạn' : left < 0 ? `Hết hạn ${vn(e.lastDay!)}` : `Đến ${vn(e.lastDay!)} · còn ${left + 1} ngày`}
                      </span>
                      <small>Cấp ngày {vn(e.at.slice(0, 10))}</small>
                    </div>
                    <div className="admin-row-actions">
                      <button className="icon" aria-label={`Gửi lại mã cho ${e.name || e.machine}`} onClick={() => (isNative ? void send(e) : void copy(messageOf(e, vn), 'tin nhắn'))}>
                        {isNative ? <Send size={17} /> : <Copy size={17} />}
                      </button>
                      <button
                        className="icon"
                        aria-label={`Gia hạn cho ${e.name || e.machine}`}
                        onClick={() => {
                          setMachine(e.machine);
                          setName(e.name);
                          setMade(null);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                          show('Đã điền sẵn máy này, chọn thời hạn rồi tạo mã');
                        }}
                      >
                        <RefreshCw size={17} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <button
          className="link admin-drop"
          onClick={async () => {
            if (!confirm('Gỡ khóa quản trị và danh sách mã đã cấp khỏi máy này? Muốn tạo mã tiếp phải nạp lại file khóa.')) return;
            await dropAdminKey();
            onDropped();
          }}
        >
          <Trash2 size={14} aria-hidden /> Gỡ khóa quản trị khỏi máy này
        </button>
      </div>
      {toast && (
        <div className="admin-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
