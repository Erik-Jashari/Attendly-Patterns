import { ReviewStatus } from '@attendly/shared';
import { useEffect, useRef, useState } from 'react';
import { getScanChallenge, sendScan } from './attendance-api.js';
import { createQrReader } from './qr-reader.js';
import { getLocation, signScan } from './scan-origin.js';

const STATUS_TEXT = { PRESENT: 'Prezenca u shënua.', LATE: 'U shënuat me vonesë.' };

export default function ScanPage() {
  const videoRef = useRef(null);
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState(null);
  const [manualToken, setManualToken] = useState('');

  async function submit(code) {
    setScanning(false);
    const token = code.trim(); // the server trims it too, and the signature must cover the same text
    // The position and this browser's signature go with the scan; the server decides what the course needs.
    setMessage({ text: 'Duke marrë vendndodhjen…' });
    const location = await getLocation();
    setMessage({ text: 'Duke dërguar…' });
    try {
      // Asked for after the location: a slow GPS must not use up its 30 seconds.
      const challenge = await getScanChallenge();
      const signed = await signScan({ challenge, token, location });
      const record = await sendScan(token, { ...signed, challenge, location });
      const review = record.reviewStatus === ReviewStatus.PENDING ? ' Profesori do ta shqyrtojë skanimin.' : '';
      setMessage({ ok: true, text: STATUS_TEXT[record.status] + review });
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
        const tick = async () => {
          const code = await readQr(video).catch(() => null);
          if (stopped) return;
          if (code) submit(code);
          else timer = setTimeout(tick, 200);
        };
        tick();
      } catch {
        if (stopped) return;
        setScanning(false);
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

  function handleManualSubmit(event) {
    event.preventDefault();
    if (manualToken.trim()) submit(manualToken.trim());
  }

  return (
    <section>
      <h2>Skano kodin QR</h2>
      <p className="muted">
        Skanoni me telefonin tuaj, brenda sallës. Shfletuesi do të kërkojë vendndodhjen: lejojeni.
      </p>

      <button type="button" onClick={() => { setMessage(null); setScanning(!scanning); }}>
        {scanning ? 'Ndalo' : 'Hap kamerën'}
      </button>
      {scanning && <video ref={videoRef} muted playsInline style={{ width: '100%', maxWidth: 420 }} />}

      <form onSubmit={handleManualSubmit}>
        <label>
          Ose shkruani kodin:{' '}
          <input value={manualToken} onChange={(e) => setManualToken(e.target.value)} />
        </label>{' '}
        <button type="submit">Dërgo</button>
      </form>

      {message && (
        <p role="status" style={{ color: message.ok === false ? 'crimson' : undefined }}>
          {message.text}
        </p>
      )}
    </section>
  );
}
