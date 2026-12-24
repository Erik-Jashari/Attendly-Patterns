import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import './admin.css';

const EMPTY = { name: '', groupPrefix: '', latitude: '', longitude: '', radiusMeters: 60 };

/** Campuses with their GPS position: a scan that needs "GPS" must come from inside the circle of its room's location. */
export default function AdminLocationsPage() {
  const [locations, setLocations] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | location
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [locating, setLocating] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    adminApi
      .listLocations()
      .then((list) => active && setLocations(list))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  function edit(location) {
    setError(null);
    setEditing(location ?? 'new');
    setForm(location ? { ...EMPTY, ...Object.fromEntries(Object.entries(location).map(([k, v]) => [k, v ?? ''])) } : EMPTY);
  }

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const number = (value) => (value === '' ? null : Number(value));

  /** Stand in the middle of the campus and press the button: the browser's GPS position becomes the location's. */
  function useMyLocation() {
    if (!navigator.geolocation) {
      setError('Ky shfletues nuk e jep vendndodhjen.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setForm((f) => ({ ...f, latitude: coords.latitude.toFixed(6), longitude: coords.longitude.toFixed(6) }));
        setLocating(false);
      },
      () => {
        setError('Vendndodhja nuk u mor. Lejoni qasjen në vendndodhje.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    try {
      await adminApi.saveLocation(editing === 'new' ? null : editing.id, {
        name: form.name,
        groupPrefix: form.groupPrefix,
        latitude: number(form.latitude),
        longitude: number(form.longitude),
        radiusMeters: Number(form.radiusMeters),
      });
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(location) {
    if (!window.confirm(`Të fshihet lokacioni ${location.name}?`)) return;
    try {
      await adminApi.deleteLocation(location.id);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Lokacionet</h2>
        <button type="button" onClick={() => edit(null)}>
          Shto lokacion
        </button>
      </div>

      {editing && (
        <form className="card admin-form" onSubmit={handleSubmit}>
          <h3 className="admin-wide">{editing === 'new' ? 'Lokacion i ri' : `Ndrysho: ${editing.name}`}</h3>
          <label>
            Emri
            <input required value={form.name} onChange={set('name')} placeholder="p.sh. UBT Ferizaj" />
          </label>
          <label>
            Grupet fillojnë me
            <input maxLength={10} value={form.groupPrefix} onChange={set('groupPrefix')} placeholder="p.sh. GF" />
          </label>
          <h4 className="admin-wide admin-group">Vendndodhja (për skanimet që kërkojnë GPS)</h4>
          <div className="admin-actions admin-wide">
            <button type="button" className="btn-secondary" onClick={useMyLocation} disabled={locating}>
              {locating ? 'Duke marrë vendndodhjen…' : 'Përdor vendndodhjen time'}
            </button>
          </div>
          <label>
            Gjerësia (lat)
            <input type="number" step="any" min="-90" max="90" value={form.latitude} onChange={set('latitude')} />
          </label>
          <label>
            Gjatësia (lng)
            <input type="number" step="any" min="-180" max="180" value={form.longitude} onChange={set('longitude')} />
          </label>
          <label>
            Rrezja (m)
            <input type="number" min="10" max="1000" required value={form.radiusMeters} onChange={set('radiusMeters')} />
          </label>
          <div className="admin-actions admin-wide">
            <button type="submit">Ruaj</button>
            <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>
              Anulo
            </button>
          </div>
        </form>
      )}
      {error && <p className="alert alert-error">{error}</p>}

      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Lokacioni</th>
              <th>Grupet</th>
              <th>Salla</th>
              <th>Vendndodhja</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {locations.map((location) => (
              <tr key={location.id}>
                <td>
                  <strong>{location.name}</strong>
                </td>
                <td>{location.groupPrefix ? `${location.groupPrefix}…` : '—'}</td>
                <td>{location.roomCount}</td>
                <td>
                  {location.latitude !== null ? (
                    <>
                      <a href={`https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=19/${location.latitude}/${location.longitude}`} target="_blank" rel="noreferrer">
                        Shih në hartë
                      </a>
                      <div className="muted admin-sub">Rrezja {location.radiusMeters} m</div>
                    </>
                  ) : (
                    <span className="badge badge-warn">Pa vendndodhje</span>
                  )}
                </td>
                <td>
                  <div className="admin-row-actions">
                    <button type="button" className="btn-secondary" onClick={() => edit(location)}>
                      Ndrysho
                    </button>
                    <button type="button" className="btn-danger" onClick={() => handleDelete(location)}>
                      Fshi
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
