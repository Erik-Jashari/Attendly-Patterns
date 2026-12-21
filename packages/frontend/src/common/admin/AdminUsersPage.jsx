import { useEffect, useState } from 'react';
import { adminApi, downloadText, formatDateTime, ROLE_LABELS } from './admin-api.js';
import CsvImportPanel from './CsvImportPanel.jsx';
import UserForm from './UserForm.jsx';
import './admin.css';

const PAGE_SIZE = 25;

/** Users: search, create, CSV import of students, edit, (de)activate, reset password, unlock, unlink. */
export default function AdminUsersPage() {
  const [filter, setFilter] = useState({ search: '', role: '', active: '', page: 1 });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [panel, setPanel] = useState(null); // 'create' | 'import' | {edit: user}
  const [secret, setSecret] = useState(null); // {who, password}: shown once
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    adminApi
      .listUsers({ ...filter, pageSize: PAGE_SIZE })
      .then((result) => active && (setData(result), setError(null)))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [filter, reload]);

  const refresh = () => setReload((n) => n + 1);
  const changeFilter = (field) => (event) => setFilter((f) => ({ ...f, [field]: event.target.value, page: 1 }));

  async function run(action) {
    setError(null);
    try {
      await action();
      refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCreate(body) {
    const { user, temporaryPassword } = await adminApi.createUser(body);
    setPanel(null);
    if (temporaryPassword) setSecret({ who: user.email, password: temporaryPassword });
    refresh();
  }

  async function handleUpdate(userId, body) {
    await adminApi.updateUser(userId, body);
    setPanel(null);
    refresh();
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Përdoruesit</h2>
        <div className="admin-actions">
          <button type="button" onClick={() => setPanel(panel === 'create' ? null : 'create')}>
            Shto përdorues
          </button>
          <button type="button" className="btn-secondary" onClick={() => setPanel(panel === 'import' ? null : 'import')}>
            Importo studentë (CSV)
          </button>
        </div>
      </div>

      {secret && (
        <div className="alert alert-warn">
          Fjalëkalimi i përkohshëm për <strong>{secret.who}</strong> (shfaqet vetëm tani; përdoruesi e ndryshon në kyçjen e
          parë): <span className="admin-secret">{secret.password}</span>{' '}
          <button type="button" className="btn-secondary" onClick={() => setSecret(null)}>
            E kopjova
          </button>
        </div>
      )}

      {panel === 'create' && <UserForm onSave={handleCreate} onCancel={() => setPanel(null)} />}
      {panel?.edit && (
        <UserForm user={panel.edit} onSave={(body) => handleUpdate(panel.edit.id, body)} onCancel={() => setPanel(null)} />
      )}
      {panel === 'import' && <StudentImport onDone={refresh} />}

      <div className="admin-toolbar">
        <label>
          Kërko
          <input type="search" placeholder="emri, email, numri" value={filter.search} onChange={changeFilter('search')} />
        </label>
        <label>
          Roli
          <select value={filter.role} onChange={changeFilter('role')}>
            <option value="">Të gjithë</option>
            {Object.entries(ROLE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Statusi
          <select value={filter.active} onChange={changeFilter('active')}>
            <option value="">Të gjithë</option>
            <option value="true">Aktiv</option>
            <option value="false">Joaktiv</option>
          </select>
        </label>
      </div>

      {error && <p className="alert alert-error">{error}</p>}

      {data && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Emri</th>
                <th>Email</th>
                <th>Roli</th>
                <th>Statusi</th>
                <th>Kyçja e fundit</th>
                <th>Veprime</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  onEdit={() => setPanel({ edit: user })}
                  onToggle={() => run(() => adminApi.setUserActive(user.id, !user.isActive))}
                  onReset={() =>
                    run(async () => {
                      if (!window.confirm(`Të vendoset një fjalëkalim i përkohshëm për ${user.email}?`)) return;
                      const { temporaryPassword } = await adminApi.resetPassword(user.id);
                      setSecret({ who: user.email, password: temporaryPassword });
                    })
                  }
                  onUnlock={() => run(() => adminApi.unlockUser(user.id))}
                  onResetDevice={() =>
                    run(async () => {
                      const question = `Të rivendoset pajisja e ${user.email}? Skanimi i ardhshëm do ta regjistrojë telefonin e ri.`;
                      if (window.confirm(question)) await adminApi.resetDevice(user.id);
                    })
                  }
                  onResetMfa={() =>
                    run(async () => {
                      const question = `Të çaktivizohet verifikimi me dy hapa për ${user.email}? (p.sh. ka humbur telefonin) Përdoruesi çkyçet nga të gjitha pajisjet.`;
                      if (window.confirm(question)) await adminApi.resetMfa(user.id);
                    })
                  }
                  onUnlink={(provider) =>
                    run(async () => {
                      if (window.confirm(`Të shkëputet llogaria ${provider} e ${user.email}?`)) {
                        await adminApi.unlinkIdentity(user.id, provider);
                      }
                    })
                  }
                />
              ))}
              {data.users.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    Asnjë përdorues.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {data && pages > 1 && (
        <div className="admin-pager">
          <button type="button" className="btn-secondary" disabled={filter.page <= 1} onClick={() => setFilter((f) => ({ ...f, page: f.page - 1 }))}>
            ‹ Mbrapa
          </button>
          <span className="muted">
            Faqja {filter.page} nga {pages} ({data.total} përdorues)
          </span>
          <button type="button" className="btn-secondary" disabled={filter.page >= pages} onClick={() => setFilter((f) => ({ ...f, page: f.page + 1 }))}>
            Para ›
          </button>
        </div>
      )}
    </section>
  );
}

function UserRow({ user, onEdit, onToggle, onReset, onUnlock, onResetDevice, onResetMfa, onUnlink }) {
  const locked = user.lockedUntil && new Date(user.lockedUntil) > new Date();
  return (
    <tr>
      <td>
        {user.firstName} {user.lastName}
        {user.studentNumber && <div className="muted">{user.studentNumber}</div>}
      </td>
      <td>{user.email}</td>
      <td>{ROLE_LABELS[user.role] ?? user.role}</td>
      <td>
        <div className="admin-badges">
          <span className={`badge ${user.isActive ? 'badge-ok' : 'badge-danger'}`}>{user.isActive ? 'Aktiv' : 'Joaktiv'}</span>
          {locked && <span className="badge badge-warn">I bllokuar</span>}
          {user.mustChangePassword && <span className="badge badge-warn">Fjalëkalim i përkohshëm</span>}
          {!user.hasPassword && <span className="badge">Pa fjalëkalim</span>}
          {user.totpEnabled && <span className="badge badge-info">2FA</span>}
          {user.identities.map((identity) => (
            <span key={identity.provider} className="badge badge-info" title={identity.email}>
              {identity.provider === 'MICROSOFT' ? 'Microsoft' : 'Google'}
            </span>
          ))}
        </div>
      </td>
      <td>{formatDateTime(user.lastLoginAt)}</td>
      <td>
        <div className="admin-row-actions">
          <button type="button" className="btn-secondary" onClick={onEdit}>
            Ndrysho
          </button>
          <button type="button" className={user.isActive ? 'btn-danger' : 'btn-ok'} onClick={onToggle}>
            {user.isActive ? 'Çaktivizo' : 'Aktivizo'}
          </button>
          <button type="button" className="btn-secondary" onClick={onReset}>
            Fjalëkalim i ri
          </button>
          {locked && (
            <button type="button" className="btn-secondary" onClick={onUnlock}>
              Zhblloko
            </button>
          )}
          {user.role === 'STUDENT' && (
            <button type="button" className="btn-secondary" onClick={onResetDevice} title="Studenti ka telefon të ri">
              Rivendos pajisjen
            </button>
          )}
          {user.totpEnabled && (
            <button type="button" className="btn-secondary" onClick={onResetMfa} title="Përdoruesi ka humbur telefonin me aplikacionin e autentikimit">
              Rivendos 2FA
            </button>
          )}
          {user.identities.map((identity) => (
            <button key={identity.provider} type="button" className="btn-secondary" onClick={() => onUnlink(identity.provider)}>
              Shkëput {identity.provider === 'MICROSOFT' ? 'Microsoft' : 'Google'}
            </button>
          ))}
        </div>
      </td>
    </tr>
  );
}

function StudentImport({ onDone }) {
  const [withPasswords, setWithPasswords] = useState(false);

  async function handleImport(csv) {
    const result = await adminApi.importStudents(csv, withPasswords);
    if (result.created > 0) onDone();
    return result;
  }

  return (
    <CsvImportPanel
      title="Importo studentë"
      help={
        <>
          Kolonat: <code>emri, mbiemri, email, numri i studentit</code> (të detyrueshme), <code>programi, viti</code> (opsionale).
          Nëse një rresht ka gabim, nuk ruhet asnjë student.
        </>
      }
      onImport={handleImport}
      renderResult={(result) => (
        <div className="alert alert-ok">
          U krijuan {result.created} studentë.
          {result.credentials.length > 0 && (
            <>
              {' '}
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  downloadText(
                    'fjalekalimet-e-perkohshme.csv',
                    `email,fjalekalimi\n${result.credentials.map((c) => `${c.email},${c.temporaryPassword}`).join('\n')}\n`,
                  )
                }
              >
                Shkarko fjalëkalimet e përkohshme
              </button>
            </>
          )}
        </div>
      )}
    >
      <label className="admin-check admin-wide">
        <input type="checkbox" checked={withPasswords} onChange={(e) => setWithPasswords(e.target.checked)} />
        Krijo fjalëkalime të përkohshme (pa to, studentët kyçen vetëm me Microsoft/Google)
      </label>
    </CsvImportPanel>
  );
}
