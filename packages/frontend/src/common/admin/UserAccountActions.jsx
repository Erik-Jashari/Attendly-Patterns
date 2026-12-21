const PROVIDER_LABELS = { MICROSOFT: 'Microsoft', GOOGLE: 'Google' };

/**
 * The rarer account actions of one user, each with a line that says when it is needed. Only the
 * actions that apply to this user are shown. `on` holds the handlers (they ask for confirmation).
 */
export default function UserAccountActions({ user, on }) {
  const locked = user.lockedUntil && new Date(user.lockedUntil) > new Date();
  const actions = [
    locked && { label: 'Zhblloko', hint: 'Llogaria u bllokua pas shumë tentimeve të gabuara.', onClick: on.unlock },
    { label: 'Fjalëkalim i ri', hint: 'Përdoruesi e ka harruar fjalëkalimin.', onClick: on.resetPassword },
    user.role === 'STUDENT' && { label: 'Rivendos pajisjen', hint: 'Studenti ka telefon të ri për skanim.', onClick: on.resetDevice },
    user.totpEnabled && { label: 'Rivendos 2FA', hint: 'Përdoruesi ka humbur telefonin me aplikacionin e kodeve.', onClick: on.resetMfa },
    ...user.identities.map(({ provider }) => ({
      label: `Shkëput ${PROVIDER_LABELS[provider] ?? provider}`,
      hint: 'Llogaria e jashtme është ndërruar.',
      onClick: () => on.unlink(provider),
    })),
    user.isActive
      ? { label: 'Çaktivizo', hint: 'Përdoruesi nuk mund të kyçet ose të skanojë më.', onClick: on.toggle, danger: true }
      : { label: 'Aktivizo', hint: 'Përdoruesi mund të kyçet përsëri.', onClick: on.toggle },
  ].filter(Boolean);

  return (
    <ul className="admin-account-actions">
      {actions.map(({ label, hint, onClick, danger }) => (
        <li key={label}>
          <span>{hint}</span>
          <button type="button" className={danger ? 'btn-danger' : 'btn-secondary'} onClick={onClick}>
            {label}
          </button>
        </li>
      ))}
    </ul>
  );
}
