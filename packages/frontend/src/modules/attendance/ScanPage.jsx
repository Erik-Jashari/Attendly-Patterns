import { ReviewStatus } from '@attendly/shared';
import { useEffect, useRef, useState } from 'react';
import { ScanCodeCollector } from '../sessions/ScanCodeCollector.js';
import { confirmPasskey, getScanChallenge, isPaymentOverdue, registerPasskey, sendScan, startPasskey } from './attendance-api.js';
import { confirmStudent } from './passkey.js';
import PaymentWarning from './PaymentWarning.jsx';
import { createQrReader } from './qr-reader.js';
import { canHearRoom, reportRoomSignal } from './room-signal.js';
import { locationSteps, signScan, watchLocation } from './scan-origin.js';

const STATUS_TEXT = { PRESENT: 'Prezenca u shënua.', LATE: 'U shënuat me vonesë.' };

/** The student is not in this session's groups: the lecture counts, with another group. */
const visitText = (visit) =>
  visit ? ` Ora u llogarit: e ndoqët me grupin ${visit.groups.join(' + ')}, jo me grupin tuaj ${visit.homeGroup}.` : '';

export default function ScanPage() {
  const videoRef = useRef(null);
  const locationRef = useRef(null); // the running watchLocation(), null when nothing is open
  const verificationRef = useRef(null); // proof of the face, fingerprint or PIN check, for one scan
  const [step, setStep] = useState('idle'); // idle → locating → (confirming) → camera
  const [passkey, setPasskey] = useState(null); // what to confirm, when an open class asks for it
  const [busy, setBusy] = useState(false); // the phone's prompt is open
  const [locationBlocked, setLocationBlocked] = useState(false); // stays visible after a refused scan
  const [message, setMessage] = useState(null);
  const [paymentOverdue, setPaymentOverdue] = useState(false); // asked only after an accepted scan
  const [listening, setListening] = useState(false); // only in the Android app, after an accepted scan

  const scanning = step === 'camera';

  /**
   * The position (and the confirmation, if a class asks for it) comes first: once the camera has read
   * the code, there is no time to wait for the GPS or for the phone's prompt.
   */
  async function open() {
    const watch = watchLocation();
    locationRef.current = watch;
    setLocationBlocked(false);
    setPaymentOverdue(false);
    setStep('locating');
    setMessage({ text: 'Duke marrë vendndodhjen…' });
    try {
      const [needed] = await Promise.all([startPasskey(), watch.ready]);
      if (locationRef.current !== watch) return; // stopped in the meantime
      setLocationBlocked(watch.blocked());
      if (needed.action === 'NONE') return openCamera(watch);
      setPasskey(needed);
      setMessage(null);
      setStep('confirming');
    } catch (err) {
      if (locationRef.current !== watch) return;
      stop();
      setMessage({ ok: false, text: err.message });
    }
  }

  function openCamera(watch) {
    // When it is blocked, the steps on the page already say so.
    const missing = !watch.latest() && !watch.blocked();
    setMessage(missing ? { text: 'Vendndodhja nuk u gjet. Nëse lënda e kërkon, skanimi do të refuzohet.' } : null);
    setStep('camera');
  }

  /** From its own button, because Safari shows the prompt only right after a tap. */
  async function confirm() {
    const watch = locationRef.current;
    setBusy(true);
    setMessage(null);
    try {
      const verification = await confirmStudent(passkey, { registerPasskey, confirmPasskey });
      if (locationRef.current !== watch) return;
      verificationRef.current = verification;
      openCamera(watch);
    } catch (err) {
      if (locationRef.current !== watch) return;
      stop(); // the server's request works once: start again
      setMessage({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  function stop() {
    locationRef.current?.stop();
    locationRef.current = null;
    verificationRef.current = null;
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
    const verification = verificationRef.current;
    stop();
    const token = code.trim(); // the server trims it too, and the signature must cover the same text
    // The position and this browser's signature go with the scan; the server decides what the course needs.
    setMessage({ text: 'Duke dërguar…' });
    try {
      const challenge = await getScanChallenge();
      const signed = await signScan({ challenge, token, location });
      const record = await sendScan(token, { ...signed, challenge, verification, location });
      const review = record.reviewStatus === ReviewStatus.PENDING ? ' Profesori do ta shqyrtojë skanimin.' : '';
      let text = STATUS_TEXT[record.status] + visitText(record.visit) + review;
      if (record.secondCheck) text = 'U konfirmua: jeni ende në sallë.';
      if (record.checkOut) text = 'Dalja u shënua.';
      setLocationBlocked(false); // this class did not need it
      setMessage({ ok: true, text });
      isPaymentOverdue().then(setPaymentOverdue, () => {}); // the scan is saved: a failure here changes nothing
      if (record.checkOut || !canHearRoom()) return; // leaving: the Bluetooth proof was for the first scan
      setListening(true);
      await reportRoomSignal(record.sessionId);
      setListening(false);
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
      {locationBlocked && (
        <div role="alert" style={{ marginTop: '1rem', padding: '0.75rem 1rem', border: '1px solid crimson', borderRadius: 8 }}>
          <strong>Vendndodhja është e bllokuar.</strong> Nëse lënda e kërkon, skanimi do të refuzohet. Për ta lejuar:
          <ol style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
            {locationSteps().map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ol>
        </div>
      )}
      {step === 'confirming' && (
        <div style={{ marginTop: '1rem' }}>
          <p>
            <strong>Kjo seancë kërkon konfirmim.</strong> Zhbllokoni telefonin me fytyrë, gjurmë ose PIN.
            {passkey.action === 'REGISTER' && ' Hera e parë krijon një çelës në këtë telefon.'}
          </p>
          <p className="muted">Fytyra ose gjurma nuk del nga telefoni juaj. Pastaj keni 2 minuta për të skanuar.</p>
          <button type="button" onClick={confirm} disabled={busy}>
            Konfirmo
          </button>
        </div>
      )}
      {scanning && <video ref={videoRef} muted playsInline style={{ width: '100%', maxWidth: 420 }} />}

      {message && (
        <p role="status" style={{ color: message.ok === false ? 'crimson' : undefined }}>
          {message.text}
        </p>
      )}
      {paymentOverdue && <PaymentWarning />}
      {listening && (
        <p className="muted" role="status">
          Telefoni po dëgjon për pak sekonda sinjalin Bluetooth të laptopit të profesorit dhe të telefonave afër, si provë që
          jeni pranë sallës. Për dy minuta dërgon edhe vetë një kod të rastësishëm. Mbajeni aplikacionin hapur.
        </p>
      )}
    </section>
  );
}
