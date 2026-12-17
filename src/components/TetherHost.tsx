import { ChevronLeft, MonitorSmartphone, SwitchCamera, VideoOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cameraProblem, openCamera, stopCamera, takePicture, type Facing } from '../camera';
import { codeOf, message, newCode, Tether as Link, toBase64 } from '../tether';

/** Longest side of the moving picture sent to the other phone; the photos go in full. */
const VIEW_SIDE = 960;

/** This phone as the camera of another one or of a computer: shows the code to connect, then does as it is told. */
export function TetherHost({ kept, onBack, onClose }: { kept: File[]; onBack: () => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [facing, setFacing] = useState<Facing>('environment');
  const [attempt, setAttempt] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState(newCode);
  const [own, setOwn] = useState<{ name: string; addresses: string[] } | null>(null);
  const [guest, setGuest] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const live = useRef<MediaStream | null>(null);
  /** The shutter on this phone was pressed. */
  const pressed = useRef(false);
  const [held, setHeld] = useState(0);

  useEffect(() => {
    let stale = false;
    let opened: MediaStream | null = null;
    setProblem(null);
    openCamera({ facing }).then(
      (s) => {
        if (stale) return stopCamera(s);
        opened = live.current = s;
        video.current!.srcObject = s;
        setStream(s);
      },
      (e: unknown) => !stale && setProblem(cameraProblem(e, true)),
    );
    return () => {
      stale = true;
      stopCamera(opened);
      live.current = null;
      setStream(null);
    };
  }, [facing, attempt]);

  useEffect(() => {
    if (!stream) return;
    const away = () => (document.hidden ? stopCamera(stream) : setAttempt((n) => n + 1));
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, [stream]);

  useEffect(() => {
    let stop = false;
    const canvas = document.createElement('canvas');

    const show = async () => {
      const v = video.current!;
      if (!live.current || v.readyState < 2) return false;
      const k = Math.min(1, VIEW_SIDE / Math.max(v.videoWidth, v.videoHeight));
      canvas.width = Math.round(v.videoWidth * k);
      canvas.height = Math.round(v.videoHeight * k);
      canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
      await Link.hostSend({ data: canvas.toDataURL('image/jpeg', 0.6).split(',')[1] });
      return true;
    };
    const shoot = async (guest: boolean) => {
      const track = live.current?.getVideoTracks()[0];
      if (!track) return Link.hostSend({ problem: 'Camera của điện thoại kia chưa sẵn sàng.' });
      setFlash((n) => n + 1);
      let file: File;
      try {
        file = await takePicture(video.current!, track, false);
      } catch (e) {
        console.error(e);
        return Link.hostSend({ problem: 'Điện thoại kia không chụp được. Hãy thử lại.' });
      }
      const keep = () => {
        kept.push(file);
        setHeld(kept.length);
      };
      if (!guest) return keep();
      try {
        await Link.hostSend({ data: await toBase64(file), name: file.name });
      } catch (e) {
        keep(); // the other side is gone, so the photo stays here
        throw e;
      }
    };

    void (async () => {
      try {
        const start = await Link.prepare().then(() => Link.startHost({ code }));
        if (stop) return;
        setOwn(start);
        let owed = false;
        while (!stop) {
          const wish = await Link.hostNext();
          if (stop) return;
          setGuest(wish.guest ?? null);
          if (wish.locked) return setCode(newCode());
          if (!wish.guest) owed = false;
          owed ||= wish.frame;
          try {
            if (wish.flip) setFacing((f) => (f === 'user' ? 'environment' : 'user'));
            if (wish.shoot || pressed.current) {
              pressed.current = false;
              await shoot(!!wish.guest);
            }
            if (owed && (await show())) owed = false;
          } catch (e) {
            if (codeOf(e) !== 'LOST') throw e;
            owed = false;
          }
          // Still owing a picture, the next look returns at once: give the camera time to start.
          if (owed) await new Promise((r) => setTimeout(r, 100));
        }
      } catch (e) {
        if (!stop) setProblem(message(e));
      }
    })();
    return () => {
      stop = true;
      void Link.stopHost();
    };
  }, [code]);

  return (
    <>
      <header className="camera-bar">
        <button className="icon" aria-label="Quay lại" onClick={onBack}>
          <ChevronLeft size={24} />
        </button>
        <span className="tether-name" data-on={guest ? true : undefined} role="status">
          <i /> <span>{guest ? `${guest} đang điều khiển` : 'Đang chờ kết nối'}</span>
        </span>
        <button className="icon" aria-label="Đóng" onClick={onClose}>
          <X size={22} />
        </button>
      </header>
      <div className="camera-view">
        <div className="camera-frame" data-off={!stream || undefined}>
          <video ref={video} autoPlay muted playsInline />
        </div>
        {flash > 0 && <i key={flash} className="camera-flash" aria-hidden />}
        {problem ? (
          <div className="camera-note" role="alert">
            <VideoOff size={30} aria-hidden />
            <span>{problem}</span>
            <button onClick={() => (own ? setAttempt((n) => n + 1) : setCode(newCode()))}>Thử lại</button>
          </div>
        ) : (
          !guest &&
          own && (
            <div className="tether-host">
              <MonitorSmartphone size={26} aria-hidden />
              <span>Trên máy tính hoặc điện thoại kia, mở EditPhoto, bấm Kết nối rồi nhập</span>
              <strong aria-label={`Mã ${code.split('').join(' ')}`}>{code}</strong>
              {own.addresses.length ? (
                <>
                  <span>IP của máy này</span>
                  {own.addresses.map((a) => (
                    <b key={a}>{a}</b>
                  ))}
                  <small>Điện thoại kia sẽ tự thấy tên {own.name}.</small>
                </>
              ) : (
                <small>Máy này chưa vào mạng Wi-Fi nào. Hãy nối Wi-Fi hoặc bật điểm truy cập.</small>
              )}
            </div>
          )
        )}
      </div>
      <footer className="camera-foot">
        {held > 0 && <span className="tether-held">Giữ {held} ảnh ở máy này</span>}
        <button className="shutter" aria-label="Chụp" disabled={!stream} onClick={() => (pressed.current = true)} />
        <button className="icon camera-flip" aria-label="Đổi camera" onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}>
          <SwitchCamera size={24} />
        </button>
      </footer>
    </>
  );
}
