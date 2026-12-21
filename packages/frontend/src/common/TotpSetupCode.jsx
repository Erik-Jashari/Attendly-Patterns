import { QRCodeSVG } from 'qrcode.react';

/** Groups of 4 are easier to type into the app by hand. */
const grouped = (secret) => secret.replace(/(.{4})/g, '$1 ').trim();

/** The QR code an authenticator app scans, plus the key to type in when the camera is not an option. */
export default function TotpSetupCode({ secret, otpauthUrl }) {
  return (
    <div className="totp-setup">
      <ol className="totp-steps">
        <li>Hapni aplikacionin e autentikimit (Google Authenticator, Microsoft Authenticator, …).</li>
        <li>Shtoni llogari të re dhe skanoni kodin QR.</li>
        <li>Shkruani më poshtë kodin me 6 shifra që shfaq aplikacioni.</li>
      </ol>
      <div className="totp-qr">
        <QRCodeSVG value={otpauthUrl} size={176} marginSize={2} title="Kodi QR për aplikacionin e autentikimit" />
      </div>
      <p className="muted totp-secret">
        Nuk mund të skanoni? Shkruani çelësin: <code>{grouped(secret)}</code>
      </p>
    </div>
  );
}

/** The 6-digit code field (numeric keyboard on phones, filled by the OS from SMS/app where supported). */
export function TotpCodeField({ value, onChange, autoFocus = false }) {
  return (
    <label className="login-field">
      Kodi nga aplikacioni
      <input
        className="totp-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoFocus={autoFocus}
        placeholder="123456"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
    </label>
  );
}
