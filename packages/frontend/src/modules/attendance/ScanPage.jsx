import { ReviewStatus } from '@attendly/shared';
import { useEffect, useRef, useState } from 'react';
import { ScanCodeCollector } from '../sessions/ScanCodeCollector.js';
import { getScanChallenge, sendScan } from './attendance-api.js';
import { createQrReader } from './qr-reader.js';
import { signScan, watchLocation } from './scan-origin.js';

const STATUS_TEXT = { PRESENT: 'Prezenca u shënua.', LATE: 'U shënuat me vonesë.' };

export default function ScanPage() {
  const videoRef = useRef(null);
  const locationRef = useRef(null); // the running watchLocation(), null when nothing is open
  const [step, setStep] = useState('idle'); // idle → locating → camera
  const [message, setMessage] = useState(null);

  const scanning = step === 'camera';

  /** The position comes first: once the camera has read the code, there is no time to wait for the GPS. */
  async function open() {
    const watch = watchLocation();
    locationRef.current = watch;
    setStep('locating');
    setMessage({ text: 'Duke marrë vendndodhjen…' });
    await watch.ready;
    if (locationRef.current !== watch) return; // stopped in the meantime
    setMessage(watch.latest() ? null : { text: 'Vendndodhja nuk u gjet. Nëse lënda e kërkon, skanimi do të refuzohet.' });
    setStep('camera');
  }

  function stop() {
    locationRef.current?.stop();
    locationRef.current = null;
    setStep('idle');
  }

  // Leaving the page stops the GPS too.
  useEffect(
    () => () => {
      locationRef.current?.stop();
      locationRef.current = null;
    },
    [],
  );

  async function submit(code) {
    const location = locationRef.current?.latest() ?? null;
    stop();
    const token = code.trim(); // the server trims it too, and the signature must cover the same text
    // The position and this browser's signature go with the scan; the server decides what the course needs.
    setMessage({ text: 'Duke dërguar…' });
    try {
      const challenge = await getScanChallenge();
      const signed = await signScan({ challenge, token, location });
      const record = await sendScan(token, { ...signed, challenge, location });
      const review = record.reviewStatus === ReviewStatus.PENDING ? ' Profesori do ta shqyrtojë skanimin.' : '';
      const text = record.secondCheck ? 'U konfirmua: jeni ende në sallë.' : STATUS_TEXT[record.status] + review;
      setMessage({ ok: true, text });
    } catch (err) {
      setMessage({ ok: false, text: err.message });
    }
  }

  // Camera runs only while `scanning` is true; the cleanup always releases it.
  useEffect(() => {
    if (!scanning) return undefined;
    let stopped = false;
    let stream;
    let timer;

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) return stream.getTracks().forEach((track) => track.stop());
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play();
        const readQr = createQrReader();
        const collector = new ScanCodeCollector();
        let told = false;
        const tick = async () => {
          const text = await readQr(video).catch(() => null);
          if (stopped) return;
          const code = text ? collector.add(text) : null;
          if (code) return submit(code);
          if (collector.waiting && !told) {
            told = true;
            setMessage({ text: 'U lexua kodi i parë. Mbajeni kamerën te ekrani, edhe një çast…' });
          }
          timer = setTimeout(tick, 200);
        };
        tick();
      } catch {
        if (stopped) return;
        stop();
        setMessage({ ok: false, text: 'Kamera nuk mund të hapet. Lejoni qasjen në kamerë.' });
      }
    }
    start();

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [scanning]);

  function toggle() {
    if (step === 'idle') return open();
    setMessage(null);
    stop();
  }

  return (
    <section>
      <h2>Skano kodin QR</h2>
      <p className="muted">
        Skanoni me telefonin tuaj, brenda sallës. Shfletuesi do të kërkojë vendndodhjen: lejojeni.
      </p>

      <button type="button" onClick={toggle}>
        {step === 'idle' ? 'Hap kamerën' : 'Ndalo'}
      </button>
      {scanning && <video ref={videoRef} muted playsInline style={{ width: '100%', maxWidth: 420 }} />}

      {message && (
        <p role="status" style={{ color: message.ok === false ? 'crimson' : undefined }}>
          {message.text}
        </p>
      )}
    </section>
  );
}
