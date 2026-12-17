import { Cable, ChevronRight, Grid3x3, Images, MonitorSmartphone, Smartphone, SwitchCamera, Timer, Unplug, Wifi, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isNative } from '../media';
import { codeOf, deviceName, message, remote, Tether as Plugin, type Device } from '../tether';
import { Shutter } from './Loading';
import { TetherHost } from './TetherHost';

const DELAYS = [0, 3, 10];
/** A photo takes a while to arrive, but after this long something is probably wrong. */
const SLOW_MS = 12_000;
const ICONS = { usb: Cable, wifi: Wifi, phone: Smartphone };
const KINDS = { usb: 'Cáp USB', wifi: 'Wi-Fi', phone: 'Điện thoại có EditPhoto' };
const IP = /^\d{1,3}(\.\d{1,3}){3}$/;
const LAST_PHONE = 'editphoto.phone';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Step =
  | { at: 'find'; problem?: string }
  | { at: 'code'; device: Device; problem?: string }
  | { at: 'pair'; problem?: string }
  | { at: 'opening'; device: Device }
  | { at: 'live'; device: Device; name: string }
  | { at: 'host' };

/** A page cannot look around in the network, so there the phone's address is typed in. */
const start = (problem?: string): Step => ({ at: isNative ? 'find' : 'pair', problem });

/** Finds a camera or another phone, then takes pictures with it. What was taken is handed over on closing. */
export function Tether({ onDone }: { onDone: (files: File[]) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const shots = useRef<File[]>([]);
  const [step, setStep] = useState<Step>(start);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    dialog.current!.showModal();
    return () => {
      alive.current = false;
      void remote.close();
    };
  }, []);

  const open = async (device: Device, code?: string) => {
    if (device.kind === 'phone' && !code) return setStep({ at: 'code', device });
    if (!isNative) localStorage.setItem(LAST_PHONE, device.address);
    setStep({ at: 'opening', device });
    try {
      const { name } = await remote.open({ ...device, code });
      if (alive.current) setStep({ at: 'live', device, name: name || deviceName(device) });
    } catch (e) {
      if (!alive.current || codeOf(e) === 'CANCELLED') return;
      if (!isNative) return setStep(start(message(e)));
      setStep(code && codeOf(e) === 'REFUSED' ? { at: 'code', device, problem: message(e) } : { at: 'find', problem: message(e) });
    }
  };
  const back = (problem?: string) => {
    void remote.close();
    setStep(start(problem));
  };
  const leave = () => dialog.current!.close();

  return (
    <dialog ref={dialog} className="camera tether" aria-label="Kết nối máy ảnh" onClose={() => onDone(shots.current)}>
      {step.at === 'find' && <Find problem={step.problem} onPick={(d) => void open(d)} onHost={() => setStep({ at: 'host' })} onClose={leave} />}
      {step.at === 'pair' && <Pair problem={step.problem} onPair={(address, code) => void open({ kind: 'phone', address, name: '' }, code)} onClose={leave} />}
      {step.at === 'code' && <Code device={step.device} problem={step.problem} onCode={(code) => void open(step.device, code)} onBack={() => back()} />}
      {step.at === 'opening' && (
        <div className="tether-wait" role="status">
          <Shutter size={54} />
          <b>Đang kết nối…</b>
          <em>{deviceName(step.device)}</em>
          <span>
            {step.device.kind === 'usb'
              ? 'Nếu điện thoại hỏi, hãy cho phép EditPhoto dùng máy ảnh.'
              : step.device.kind === 'wifi'
                ? 'Lần đầu, hãy chấp nhận điện thoại này trên màn hình máy ảnh.'
                : isNative
                  ? 'Đang kiểm tra mã.'
                  : 'Nếu trình duyệt hỏi quyền vào mạng nội bộ, hãy cho phép.'}
          </span>
          <button onClick={() => back()}>Hủy</button>
        </div>
      )}
      {step.at === 'live' && <Live device={step.device} name={step.name} shots={shots.current} onLost={back} onDone={leave} />}
      {step.at === 'host' && <TetherHost kept={shots.current} onBack={() => setStep({ at: 'find' })} onClose={leave} />}
    </dialog>
  );
}

// ---------------------------------------------------------------- finding

function Find(props: { problem?: string; onPick: (d: Device) => void; onHost: () => void; onClose: () => void }) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [network, setNetwork] = useState(true);
  const [address, setAddress] = useState('');
  const [asking, setAsking] = useState(false);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let stop = false;
    void (async () => {
      // A camera on the Wi-Fi is noted once; knocking again and again would disturb it.
      let wifi: Device[] = [];
      const allowed = await Plugin.prepare().catch(() => ({ network: false }));
      if (!stop) setNetwork(allowed.network);
      while (!stop) {
        try {
          if (!document.hidden) {
            const { devices: found } = await Plugin.find({ known: wifi.map((d) => d.address) });
            wifi = [...wifi, ...found.filter((d) => d.kind === 'wifi')];
            if (!stop) setDevices([...found.filter((d) => d.kind !== 'wifi'), ...wifi]);
          }
        } catch (e) {
          console.warn(e); // the next search may fare better
        }
        await wait(1500);
      }
    })();
    return () => void (stop = true);
  }, []);

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    const at = address.trim();
    if (!IP.test(at)) return setMissing(true);
    setAsking(true);
    setMissing(false);
    try {
      const { devices: found } = await Plugin.find({ address: at });
      if (found[0]) props.onPick(found[0]);
      else setMissing(true);
    } catch {
      setMissing(true);
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="tether-find">
      <header className="camera-bar">
        <button className="icon" aria-label="Đóng" onClick={props.onClose}>
          <X size={22} />
        </button>
      </header>
      <div className="tether-body">
        <div className="radar" aria-hidden>
          <i />
          <i />
          <i />
          <Wifi size={26} />
        </div>
        <h2>Kết nối máy ảnh</h2>
        <p role="status">{devices.length ? 'Chọn máy để bắt đầu chụp.' : 'Đang tìm máy ảnh và điện thoại gần đây…'}</p>
        {props.problem && (
          <p className="note note-error" role="alert">
            {props.problem}
          </p>
        )}
        {!network && <p className="note">App chưa được phép tìm thiết bị trong mạng Wi-Fi. Cáp USB vẫn dùng được. Muốn dùng Wi-Fi, vào Cài đặt &gt; Ứng dụng &gt; EditPhoto &gt; Quyền.</p>}
        <ul className="tether-list">
          {devices.map((d) => {
            const Icon = ICONS[d.kind];
            return (
              <li key={d.kind + d.address}>
                <button onClick={() => props.onPick(d)}>
                  <Icon size={22} aria-hidden />
                  <span>
                    <b>{deviceName(d)}</b>
                    <small>
                      {KINDS[d.kind]}
                      {d.kind === 'wifi' && ` · ${d.address}`}
                    </small>
                  </span>
                  <ChevronRight size={18} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
        <ul className="tether-how">
          <li>
            <Cable size={19} aria-hidden />
            <span>
              <b>Cáp USB</b> Cắm máy ảnh vào điện thoại rồi bật máy. Nếu máy hỏi kiểu USB, chọn PC Remote hoặc PTP. Cách này ổn định nhất.
            </span>
          </li>
          <li>
            <Wifi size={19} aria-hidden />
            <span>
              <b>Wi-Fi</b> Trên máy ảnh, bật điều khiển từ máy tính qua Wi-Fi (Canon: EOS Utility). Nối điện thoại vào cùng mạng đó.
            </span>
          </li>
          <li>
            <Smartphone size={19} aria-hidden />
            <span>
              <b>Điện thoại khác</b> Mở màn này trên máy kia và bấm nút bên dưới. Hai máy dùng chung Wi-Fi hoặc điểm truy cập.
            </span>
          </li>
        </ul>
        <button className="wide" onClick={props.onHost}>
          <Smartphone size={17} aria-hidden /> Dùng máy này làm máy ảnh
        </button>
        <form className="tether-ip" onSubmit={(e) => void ask(e)}>
          <input inputMode="decimal" aria-label="Địa chỉ IP" placeholder="Hoặc nhập địa chỉ IP" value={address} onChange={(e) => setAddress(e.target.value)} />
          <button disabled={asking || !address}>{asking ? <Shutter size={16} /> : 'Tìm'}</button>
        </form>
        {missing && <p className="note">Không thấy máy nào ở địa chỉ này.</p>}
      </div>
    </div>
  );
}

/** On a computer: what the phone shows is entered here. */
function Pair(props: { problem?: string; onPair: (address: string, code: string) => void; onClose: () => void }) {
  const [address, setAddress] = useState(() => localStorage.getItem(LAST_PHONE) ?? '');
  const [code, setCode] = useState('');
  const known = useRef(!!address);
  const ready = IP.test(address.trim()) && code.length === 4;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) props.onPair(address.trim(), code);
  };
  return (
    <div className="tether-find">
      <header className="camera-bar">
        <button className="icon" aria-label="Đóng" onClick={props.onClose}>
          <X size={22} />
        </button>
      </header>
      <div className="tether-body">
        <div className="radar" aria-hidden>
          <i />
          <i />
          <i />
          <MonitorSmartphone size={28} />
        </div>
        <h2>Chụp bằng điện thoại</h2>
        <p>Điện thoại là máy ảnh, máy tính là màn hình và nút chụp. Ảnh về thẳng máy tính.</p>
        <ol className="tether-steps">
          <li>Nối điện thoại và máy tính vào cùng một Wi-Fi.</li>
          <li>
            Trên điện thoại, mở app EditPhoto, bấm <b>Kết nối</b> rồi <b>Dùng máy này làm máy ảnh</b>.
          </li>
          <li>Nhập IP và mã đang hiện trên điện thoại.</li>
        </ol>
        {props.problem && (
          <p className="note note-error" role="alert">
            {props.problem}
          </p>
        )}
        <form className="tether-pair" onSubmit={submit}>
          <label>
            Địa chỉ IP
            <input autoFocus={!known.current} inputMode="decimal" placeholder="192.168.1.23" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <label>
            Mã 4 số
            <input
              autoFocus={known.current}
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <button className="primary" disabled={!ready}>
            Kết nối
          </button>
        </form>
      </div>
    </div>
  );
}

function Code(props: { device: Device; problem?: string; onCode: (code: string) => void; onBack: () => void }) {
  const [code, setCode] = useState('');
  return (
    <div className="tether-wait">
      <Smartphone size={40} aria-hidden />
      <b>{deviceName(props.device)}</b>
      <span>Nhập mã 4 số đang hiện trên điện thoại kia.</span>
      <input
        className="tether-code"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        aria-label="Mã kết nối"
        maxLength={4}
        value={code}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, '');
          setCode(next);
          if (next.length === 4) props.onCode(next);
        }}
      />
      {props.problem && (
        <span className="tether-problem" role="alert">
          {props.problem}
        </span>
      )}
      <button onClick={props.onBack}>Quay lại</button>
    </div>
  );
}

// ---------------------------------------------------------------- shooting

function Live(props: { device: Device; name: string; shots: File[]; onLost: (problem: string) => void; onDone: () => void }) {
  const { device, shots } = props;
  const image = useRef<HTMLImageElement>(null);
  const waiting = useRef(0);
  const [seen, setSeen] = useState(false);
  const [view, setView] = useState(true);
  const [grid, setGrid] = useState(true);
  const [delay, setDelay] = useState(0);
  const [count, setCount] = useState(0);
  const [pending, setPending] = useState(false);
  const [slow, setSlow] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [taken, setTaken] = useState(shots.length);
  const [last, setLast] = useState<string | null>(null);

  const expect = (on: boolean) => {
    waiting.current = on ? performance.now() : 0;
    setPending(on);
    setSlow(false);
  };

  useEffect(() => {
    let stop = false;
    void (async () => {
      while (!stop) {
        try {
          // Each picture is asked for once the one before is shown, so none pile up.
          const look = await remote.next();
          for (const file of look.files) {
            shots.push(file);
            if (stop) continue;
            setTaken(shots.length);
            setLast(/\.(jpe?g)$/i.test(file.name) ? URL.createObjectURL(file) : null);
            setNote(null);
            expect(false);
          }
          if (stop) {
            if (look.frame) URL.revokeObjectURL(look.frame);
            return;
          }
          if (look.problem) {
            setNote(look.problem);
            expect(false);
          }
          setView(look.view);
          if (waiting.current && performance.now() - waiting.current > SLOW_MS) setSlow(true);
          if (look.frame && image.current) {
            const before = image.current.src;
            image.current.src = look.frame;
            await image.current.decode().catch(() => {});
            URL.revokeObjectURL(before);
            setSeen(true);
          }
        } catch (e) {
          if (stop || codeOf(e) === 'CANCELLED') return;
          console.warn(e);
          return props.onLost(message(e));
        }
      }
    })();
    return () => void (stop = true);
  }, []);
  useEffect(() => () => void (last && URL.revokeObjectURL(last)), [last]);

  const shoot = async () => {
    setNote(null);
    expect(true);
    navigator.vibrate?.(20);
    try {
      await remote.shoot();
    } catch (e) {
      expect(false);
      if (codeOf(e) !== 'LOST') setNote(message(e)); // a lost connection is told by the loop above
    }
  };
  useEffect(() => {
    if (!count) return;
    const timer = setTimeout(() => {
      setCount(count - 1);
      if (count === 1) void shoot();
    }, 1000);
    return () => clearTimeout(timer);
  }, [count]);

  const Icon = ICONS[device.kind];
  return (
    <>
      <header className="camera-bar">
        <button className="icon" aria-label="Ngắt kết nối và đóng" title="Đóng" onClick={props.onDone}>
          <X size={22} />
        </button>
        <span className="tether-name">
          <Icon size={15} aria-hidden /> <span>{props.name}</span>
        </span>
        <button
          aria-label={delay ? `Hẹn giờ ${delay} giây` : 'Hẹn giờ: tắt'}
          aria-pressed={delay > 0}
          disabled={count > 0}
          onClick={() => setDelay(DELAYS[(DELAYS.indexOf(delay) + 1) % DELAYS.length])}
        >
          <Timer size={18} aria-hidden /> {delay ? `${delay}s` : 'Tắt'}
        </button>
        <button className="icon" aria-label="Lưới bố cục" aria-pressed={grid} onClick={() => setGrid(!grid)}>
          <Grid3x3 size={20} />
        </button>
      </header>

      <div className="camera-view">
        <div className="camera-frame" data-off={!seen || !view || undefined}>
          <img ref={image} alt="Hình từ máy ảnh" />
          {grid && <i className="camera-grid" aria-hidden />}
        </div>
        {(!seen || !view) && (
          <div className="camera-note" role="status">
            {view ? <Shutter size={34} /> : <Unplug size={30} aria-hidden />}
            <span>{view ? 'Đang chờ hình từ máy ảnh…' : 'Máy này không gửi hình xem trước. Ngắm trên máy ảnh, bấm nút dưới để chụp.'}</span>
          </div>
        )}
        {count > 0 && (
          <b key={count} className="camera-count" role="status">
            {count}
          </b>
        )}
        {(pending || note) && (
          <p className="tether-note" role="status" data-bad={note ? true : undefined}>
            {!note && <Shutter size={16} />}
            {note ?? (slow ? 'Chưa nhận được ảnh. Máy có thể chưa lấy được nét hoặc đang phơi sáng lâu.' : 'Đang chụp và nhận ảnh…')}
          </p>
        )}
      </div>

      <footer className="camera-foot">
        <button className="tether-taken" disabled={!taken || (pending && !slow)} onClick={props.onDone} aria-label={`Xong, chỉnh ${taken} ảnh đã chụp`}>
          {last ? <img key={last} src={last} alt="" /> : <Images size={22} aria-hidden />}
          <span>{taken ? `Xong (${taken})` : 'Chưa có ảnh'}</span>
        </button>
        <button
          className="shutter"
          autoFocus
          data-counting={count > 0 || undefined}
          disabled={pending && !slow}
          aria-label={count ? 'Hủy hẹn giờ' : 'Chụp'}
          onClick={() => (count ? setCount(0) : delay ? setCount(delay) : void shoot())}
        />
        {device.kind === 'phone' && (
          <button className="icon camera-flip" aria-label="Đổi camera của điện thoại kia" onClick={() => void remote.flip().catch(() => {})}>
            <SwitchCamera size={24} />
          </button>
        )}
      </footer>
    </>
  );
}

