import { Aperture, Check as CheckIcon, ClipboardPaste, Copy, KeyRound, Send, ShieldCheck, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Share } from '@capacitor/share';
import { dateOfDay, machineCode, type Check, type License } from '../license';
import { check, current, deviceId } from '../licenseState';
import { isNative } from '../media';

const day = (d: number) => dateOfDay(d).toLocaleDateString('vi-VN', { timeZone: 'UTC' });

function problem(result: Check | null): string | null {
  if (!result || result.ok) return null;
  switch (result.reason) {
    case 'format':
      return 'Mã chưa đúng dạng. Hãy dán nguyên mã, bắt đầu bằng KVP1.';
    case 'signature':
      return 'Mã không hợp lệ. Kiểm tra lại xem có thiếu hay thừa ký tự nào không.';
    case 'device':
      return `Mã này dành cho máy ${machineCode(result.license!.device)}, không phải máy này. Hãy gửi đúng mã máy ở trên để nhận mã mới.`;
    case 'expired':
      return `Mã đã hết hạn sau ngày ${day(result.license!.lastDay!)}. Liên hệ để gia hạn và nhận mã mới.`;
  }
}

const Licensed = createContext<{ license: License; change: () => void } | null>(null);

/** Nothing of the app shows until this device has a good activation code. */
export function LicenseGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Check | null | undefined>(undefined);
  const [changing, setChanging] = useState(false);
  const refresh = useCallback(() => void current().then(setState, () => setState(null)), []);
  useEffect(() => {
    refresh();
    // A code that runs out while the app stays open counts from the next time it is looked at.
    const again = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', again);
    const timer = setInterval(refresh, 30 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', again);
      clearInterval(timer);
    };
  }, [refresh]);
  if (state === undefined) return null;
  if (!state?.ok) return <Activate kept={state} onDone={setState} />;
  return (
    <Licensed.Provider value={{ license: state.license, change: () => setChanging(true) }}>
      {children}
      {changing && (
        <div className="license-over" role="dialog" aria-modal="true" aria-label="Đổi mã kích hoạt">
          <Activate
            kept={null}
            onClose={() => setChanging(false)}
            onDone={(next) => {
              setState(next);
              setChanging(false);
            }}
          />
        </div>
      )}
    </Licensed.Provider>
  );
}

function Activate({ kept, onDone, onClose }: { kept: Check | null; onDone: (c: Check) => void; onClose?: () => void }) {
  const machine = machineCode(deviceId());
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(problem(kept));
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(machine);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setError('Không sao chép được, hãy chép tay mã máy ở trên.');
    }
  };
  const send = () => Share.share({ text: `Mã máy KVPhoto: ${machine}`, dialogTitle: 'Gửi mã máy' }).catch(() => {});
  const paste = async () => {
    try {
      setCode((await navigator.clipboard.readText()).trim());
      setError(null);
    } catch {
      setError('Không đọc được bộ nhớ tạm, hãy nhấn giữ vào ô bên dưới rồi chọn Dán.');
    }
  };
  const activate = async () => {
    setBusy(true);
    const result = await check(code, true).catch((): Check => ({ ok: false, reason: 'signature' }));
    setBusy(false);
    if (result.ok) onDone(result);
    else setError(problem(result));
  };

  return (
    <main className="license">
      <div className="license-card">
        {onClose && (
          <button className="icon license-close" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        )}
        <div className="license-head">
          <span className="logo license-logo">
            <Aperture size={26} strokeWidth={2.25} aria-hidden />
          </span>
          <h1>
            {onClose ? 'Đổi mã kích hoạt' : (
              <>
                Kích hoạt KV<b>Photo</b>
              </>
            )}
          </h1>
          <p>{onClose ? 'Nhập mã mới để gia hạn hoặc chuyển sang mã khác.' : 'Cần mã kích hoạt để dùng ứng dụng trên máy này.'}</p>
        </div>

        <ol className="license-steps">
          <li>
            <span>Gửi mã máy này cho người bán:</span>
            <div className="license-machine">
              <code aria-label="Mã máy">{machine}</code>
              <button onClick={() => void copy()} aria-label="Sao chép mã máy">
                {copied ? <CheckIcon size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
                {copied ? 'Đã chép' : 'Sao chép'}
              </button>
              {isNative && (
                <button onClick={() => void send()} aria-label="Gửi mã máy">
                  <Send size={16} aria-hidden /> Gửi
                </button>
              )}
            </div>
          </li>
          <li>
            <label htmlFor="license-code">Dán mã kích hoạt nhận được:</label>
            <div className="license-input">
              <textarea
                id="license-code"
                rows={3}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                placeholder="KVP1.…"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setError(null);
                }}
              />
              <button className="icon" onClick={() => void paste()} aria-label="Dán từ bộ nhớ tạm" title="Dán">
                <ClipboardPaste size={17} />
              </button>
            </div>
          </li>
        </ol>

        {error && (
          <p className="note note-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary license-go" disabled={busy || !code.trim()} onClick={() => void activate()}>
          <KeyRound size={17} aria-hidden /> {busy ? 'Đang kiểm tra…' : 'Kích hoạt'}
        </button>
        <p className="license-foot">Mã chỉ dùng được trên máy có mã máy ở trên. Không cần mạng để kích hoạt.</p>
      </div>
    </main>
  );
}

/** Who the copy is licensed to and until when, with a way to put in a new code. */
export function LicenseLine() {
  const licensed = useContext(Licensed);
  if (!licensed) return null;
  const { license, change } = licensed;
  return (
    <p className="version license-line">
      <ShieldCheck size={14} aria-hidden />
      Đã kích hoạt{license.name && ` cho ${license.name}`} · {license.lastDay === null ? 'không giới hạn' : `đến hết ${day(license.lastDay)}`}
      <button className="link" onClick={change}>
        Đổi mã
      </button>
    </p>
  );
}
