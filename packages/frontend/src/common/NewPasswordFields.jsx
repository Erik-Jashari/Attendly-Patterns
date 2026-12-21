/** "New password" + "repeat it", shared by the reset and change-password forms. */
export default function NewPasswordFields({ password, repeat, onPassword, onRepeat }) {
  return (
    <>
      <label className="login-field">
        Fjalëkalimi i ri
        <input
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={128}
          value={password}
          onChange={(e) => onPassword(e.target.value)}
        />
        <span className="muted login-hint">Së paku 10 karaktere. Një fjali e shkurtër është e mirë.</span>
      </label>
      <label className="login-field">
        Përsëriteni
        <input
          type="password"
          autoComplete="new-password"
          required
          value={repeat}
          onChange={(e) => onRepeat(e.target.value)}
        />
      </label>
    </>
  );
}
