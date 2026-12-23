import { useEffect, useRef, useState } from 'react';
import { ScanCodeCollector } from '../sessions/ScanCodeCollector.js';
import { sendScan } from './attendance-api.js';
import { createQrReader } from './qr-reader.js';
import { getDeviceId, getLocation } from './scan-origin.js';

const STATUS_TEXT = { PRESENT: 'Prezenca u shënua.', LATE: 'U shënuat me vonesë.' };

export default function ScanPage() {
  const videoRef = useRef(null);
  // Read before the camera opens: the codes change too fast to wait for the position after scanning.
  const locationRef = useRef(null);
  const [locating, setLocating] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState(null);

  async function toggleCamera() {
    setMessage(null);
    if (scanning) {
      setScanning(false);
      return;
    }
    setLocating(true);
    setMessage({ text: 'Duke marrë vendndodhjen…' });
    locationRef.current = await getLocation();
    setLocating(false);
    setMessage(null);
    setScanning(true);
  }

  async function submit(code) {
    setScanning(false);
    setMessage({ text: 'Duke dërguar…' });
    try {
      // The position and this browser's device id go with the scan; the server decides what the course needs.
      const record = await sendScan(code, { deviceId: getDeviceId(), location: locationRef.current });
      setMessage({ ok: true, text: record.secondCheck ? 'U konfirmua: jeni ende në sallë.' : STATUS_TEXT[record.status] });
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

  return (
    <section>
      <h2>Skano kodin QR</h2>
      <p className="muted">
        Skanoni me telefonin tuaj, brenda sallës. Shfletuesi do të kërkojë vendndodhjen: lejojeni.
      </p>

      <button type="button" onClick={toggleCamera} disabled={locating}>
        {scanning ? 'Ndalo' : 'Hap kamerën'}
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
