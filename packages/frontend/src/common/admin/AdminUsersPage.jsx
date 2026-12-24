import { UserRole, roleText } from '@attendly/shared';
import { useEffect, useState } from 'react';
import { adminApi, downloadText, formatDateTime, ROLE_LABELS } from './admin-api.js';
import CsvImportPanel from './CsvImportPanel.jsx';
import PaymentMarksPanel from './PaymentMarksPanel.jsx';
import StudentBans from './StudentBans.jsx';
import UserAccountActions from './UserAccountActions.jsx';
import UserForm from './UserForm.jsx';
import './admin.css';

const PAGE_SIZE = 25;

/**
 * Users: search, create and CSV import of students. "Menaxho" opens one user: the data to edit and
 * the rarer account actions (UserAccountActions), so the list itself stays short.
 */
export default function AdminUsersPage() {
  const [filter, setFilter] = useState({ search: '', role: '', active: '', page: 1 });
  const [data, setData] = useState(null);
  const [structure, setStructure] = useState({ groups: [], departments: [] }); // the lists of the form
  const [error, setError] = useState(null);
  const [panel, setPanel] = useState(null); // 'create' | 'import' | 'payment' | {edit: user id}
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

  useEffect(() => {
    let active = true;
    Promise.all([adminApi.listGroups(), adminApi.listDepartments()])
      .then(([groups, departments]) => active && setStructure({ groups, departments }))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, []);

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

  /** Asks first, then runs the action on `user`. */
  const confirmed = (question, action) => () => {
    if (window.confirm(question)) run(action);
  };

  const accountActions = (user) => ({
    unlock: () => run(() => adminApi.unlockUser(user.id)),
    resetPassword: confirmed(`Të vendoset një fjalëkalim i përkohshëm për ${user.email}?`, async () => {
      const { temporaryPassword } = await adminApi.resetPassword(user.id);
      setSecret({ who: user.email, password: temporaryPassword });
    }),
    resetDevice: confirmed(`Të rivendoset pajisja e ${user.email}? Skanimi i ardhshëm do ta regjistrojë telefonin e ri.`, () =>
      adminApi.resetDevice(user.id),
    ),
    resetMfa: confirmed(`Të çaktivizohet verifikimi me dy hapa për ${user.email}? Përdoruesi çkyçet nga të gjitha pajisjet.`, () =>
      adminApi.resetMfa(user.id),
    ),
    unlink: (provider) => confirmed(`Të shkëputet llogaria ${provider} e ${user.email}?`, () => adminApi.unlinkIdentity(user.id, provider))(),
    toggle: confirmed(`Të ${user.isActive ? 'çaktivizohet' : 'aktivizohet'} ${user.email}?`, () => adminApi.setUserActive(user.id, !user.isActive)),
  });

  // Always the fresh row, so the panel follows what an action just changed.
  const editing = data?.users.find((user) => user.id === panel?.edit);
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
          <button type="button" className="btn-secondary" onClick={() => setPanel(panel === 'payment' ? null : 'payment')}>
            Vonesat në pagesë (CSV)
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

      {panel === 'create' && <UserForm {...structure} onSave={handleCreate} onCancel={() => setPanel(null)} />}
      {error && <p className="alert alert-error">{error}</p>}
      {editing && (
        <UserForm key={editing.id} {...structure} user={editing} onSave={(body) => handleUpdate(editing.id, body)} onCancel={() => setPanel(null)}>
          {editing.role === UserRole.STUDENT && <StudentBans studentId={editing.id} />}
          <UserAccountActions user={editing} on={accountActions(editing)} />
        </UserForm>
      )}
      {panel === 'import' && <StudentImport onDone={refresh} />}
      {panel === 'payment' && <PaymentMarksPanel onDone={refresh} />}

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

      {data && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Përdoruesi</th>
                <th>Roli</th>
                <th>Statusi</th>
                <th>Kyçja e fundit</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  selected={user.id === editing?.id}
                  onManage={() => setPanel(user.id === panel?.edit ? null : { edit: user.id })}
                />
              ))}
              {data.users.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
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

/** One user. The badges show only what needs attention, next to active/inactive. */
function UserRow({ user, selected, onManage }) {
  const locked = user.lockedUntil && new Date(user.lockedUntil) > new Date();
  return (
    <tr className={selected ? 'admin-selected' : undefined}>
      <td>
        <strong>
          {user.firstName} {user.lastName}
        </strong>
        <div className="muted admin-sub">
          {user.email}
          {user.studentNumber && ` · ${user.studentNumber}`}
          {user.homeGroup && ` · ${user.homeGroup.name}`}
        </div>
      </td>
      <td>{roleText(user)}</td>
      <td>
        <div className="admin-badges">
          <span className={`badge ${user.isActive ? 'badge-ok' : 'badge-danger'}`}>{user.isActive ? 'Aktiv' : 'Joaktiv'}</span>
          {locked && <span className="badge badge-warn">I bllokuar</span>}
          {user.paymentOverdue && <span className="badge badge-warn">Vonesë në pagesë</span>}
          {user.mustChangePassword && <span className="badge badge-warn">Fjalëkalim i përkohshëm</span>}
        </div>
      </td>
      <td>{formatDateTime(user.lastLoginAt)}</td>
      <td className="admin-end">
        <button type="button" className="btn-secondary" aria-expanded={selected} onClick={onManage}>
          Menaxho
        </button>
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
          Kolonat: <code>emri, mbiemri, email, numri i studentit</code> (të detyrueshme), <code>grupi, lokacioni, viti</code>{' '}
          (opsionale). Lokacioni ose viti duhen vetëm kur ka disa grupe me të njëjtin emër.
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
