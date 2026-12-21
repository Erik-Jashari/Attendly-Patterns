import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import './admin.css';

const EMPTY = { name: '', building: '', latitude: '', longitude: '', radiusMeters: 50, capacity: '' };

/** Rooms with their GPS position: scans of courses with "GPS" must come from inside this circle. */
export default function AdminRoomsPage() {
  const [rooms, setRooms] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | room
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [locating, setLocating] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    adminApi
      .listRooms()
      .then((list) => active && setRooms(list))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  function edit(room) {
    setError(null);
    setEditing(room ?? 'new');
    setForm(room ? { ...EMPTY, ...Object.fromEntries(Object.entries(room).map(([k, v]) => [k, v ?? ''])) } : EMPTY);
  }

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const number = (value) => (value === '' ? null : Number(value));

  /** Stand in the room and press the button: the browser's GPS position becomes the room's. */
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
      await adminApi.saveRoom(editing === 'new' ? null : editing.id, {
        name: form.name,
        building: form.building || null,
        latitude: number(form.latitude),
        longitude: number(form.longitude),
        radiusMeters: Number(form.radiusMeters),
        capacity: number(form.capacity),
      });
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(room) {
    if (!window.confirm(`Të fshihet salla ${room.name}?`)) return;
    try {
      await adminApi.deleteRoom(room.id);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Sallat</h2>
        <button type="button" onClick={() => edit(null)}>
          Shto sallë
        </button>
      </div>

      {editing && (
        <form className="card admin-form" onSubmit={handleSubmit}>
          <h3 className="admin-wide">{editing === 'new' ? 'Sallë e re' : `Ndrysho: ${editing.name}`}</h3>
          <label>
            Emri
            <input required value={form.name} onChange={set('name')} placeholder="p.sh. A1" />
          </label>
          <label>
            Ndërtesa
            <input value={form.building} onChange={set('building')} />
          </label>
          <label>
            Kapaciteti
            <input type="number" min="1" value={form.capacity} onChange={set('capacity')} />
          </label>
          <h4 className="admin-wide admin-group">Vendndodhja (për lëndët që kërkojnë GPS)</h4>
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
              <th>Salla</th>
              <th>Kapaciteti</th>
              <th>Vendndodhja</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) => (
              <tr key={room.id}>
                <td>
                  <strong>{room.name}</strong>
                  {room.building && <div className="muted admin-sub">{room.building}</div>}
                </td>
                <td>{room.capacity ?? '—'}</td>
                <td>
                  {room.latitude !== null ? (
                    <a href={`https://www.openstreetmap.org/?mlat=${room.latitude}&mlon=${room.longitude}#map=19/${room.latitude}/${room.longitude}`} target="_blank" rel="noreferrer">
                      Shih në hartë
                    </a>
                  ) : (
                    <span className="badge badge-warn">Pa vendndodhje</span>
                  )}
                </td>
                <td>
                  <div className="admin-row-actions">
                    <button type="button" className="btn-secondary" onClick={() => edit(room)}>
                      Ndrysho
                    </button>
                    <button type="button" className="btn-danger" onClick={() => handleDelete(room)}>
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
