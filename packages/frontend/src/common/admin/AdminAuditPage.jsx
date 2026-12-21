import { Fragment, useEffect, useState } from 'react';
import { adminApi, formatDateTime } from './admin-api.js';
import { actionText, isSuspicious } from './audit-labels.js';
import './admin.css';

const PAGE_SIZE = 20;

const AREAS = [
  { value: '', label: 'Të gjitha' },
  { value: 'auth.', label: 'Kyçjet' },
  { value: 'admin.', label: 'Administrimi' },
  { value: 'attendance.', label: 'Prezenca' },
  { value: 'justification.', label: 'Arsyetimet' },
  { value: 'session.', label: 'Seancat' },
];

/**
 * The audit log: who did what and when (read-only, newest first). "Detaje" opens the technical
 * part of one entry (action code, object, values, IP address).
 */
export default function AdminAuditPage() {
  const [filter, setFilter] = useState({ action: '', from: '', to: '', page: 1 });
  const [data, setData] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    adminApi
      .searchAudit({
        action: filter.action,
        // the "to" day is included up to its end
        from: filter.from ? new Date(`${filter.from}T00:00:00`).toISOString() : '',
        to: filter.to ? new Date(`${filter.to}T23:59:59.999`).toISOString() : '',
        page: filter.page,
        pageSize: PAGE_SIZE,
      })
      .then((result) => active && (setData(result), setError(null)))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [filter]);

  const change = (field) => (e) => setFilter((f) => ({ ...f, [field]: e.target.value, page: 1 }));
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Auditimi</h2>
        <span className="muted">Çdo kyçje dhe ndryshim i rëndësishëm regjistrohet këtu.</span>
      </div>

      <div className="admin-toolbar">
        <label>
          Fusha
          <select value={filter.action} onChange={change('action')}>
            {AREAS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Nga
          <input type="date" value={filter.from} onChange={change('from')} />
        </label>
        <label>
          Deri
          <input type="date" value={filter.to} onChange={change('to')} />
        </label>
      </div>
      {error && <p className="alert alert-error">{error}</p>}

      {data && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Koha</th>
                <th>Kush</th>
                <th>Çfarë</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.entries.map((entry) => (
                <Fragment key={entry.id}>
                  <tr>
                    <td>{formatDateTime(entry.createdAt)}</td>
                    <td>
                      {entry.actor ? (
                        `${entry.actor.firstName} ${entry.actor.lastName}`
                      ) : (
                        <span className="muted">{entry.details?.email ?? '—'}</span>
                      )}
                    </td>
                    <td>
                      {isSuspicious(entry.action) ? (
                        <span className="badge badge-warn">{actionText(entry.action)}</span>
                      ) : (
                        actionText(entry.action)
                      )}
                    </td>
                    <td className="admin-end">
                      <button
                        type="button"
                        className="btn-secondary"
                        aria-expanded={openId === entry.id}
                        onClick={() => setOpenId((id) => (id === entry.id ? null : entry.id))}
                      >
                        Detaje
                      </button>
                    </td>
                  </tr>
                  {openId === entry.id && (
                    <tr>
                      <td colSpan={4}>
                        <AuditDetails entry={entry} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {data.entries.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    Asnjë regjistrim.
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
            Faqja {filter.page} nga {pages}
          </span>
          <button type="button" className="btn-secondary" disabled={filter.page >= pages} onClick={() => setFilter((f) => ({ ...f, page: f.page + 1 }))}>
            Para ›
          </button>
        </div>
      )}
    </section>
  );
}

/** The technical part of one entry. */
function AuditDetails({ entry }) {
  const rows = [
    ['Kodi', entry.action],
    ['Objekti', entry.entityType && `${entry.entityType} ${entry.entityId ?? ''}`],
    ['IP', entry.ip],
    ...Object.entries(entry.details ?? {}).map(([key, value]) => [
      key,
      value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value),
    ]),
  ].filter(([, value]) => value);
  return (
    <dl className="admin-details">
      {rows.map(([name, value]) => (
        <Fragment key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
