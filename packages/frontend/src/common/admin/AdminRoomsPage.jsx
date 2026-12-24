import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import './admin.css';

const EMPTY = { name: '', locationId: '', capacity: '' };

/** Rooms, each in a location. The GPS position belongs to the location. */
export default function AdminRoomsPage() {
  const [rooms, setRooms] = useState([]);
  const [locations, setLocations] = useState(null); // null while loading
  const [editing, setEditing] = useState(null); // null | 'new' | room
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([adminApi.listRooms(), adminApi.listLocations()])
      .then(([roomList, locationList]) => {
        if (!active) return;
        setRooms(roomList);
        setLocations(locationList);
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  function edit(room) {
    setError(null);
    setEditing(room ?? 'new');
    setForm(room ? { name: room.name, locationId: room.locationId, capacity: room.capacity ?? '' } : EMPTY);
  }

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    try {
      await adminApi.saveRoom(editing === 'new' ? null : editing.id, {
        name: form.name,
        locationId: form.locationId,
        capacity: form.capacity === '' ? null : Number(form.capacity),
      });
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(room) {
    if (!window.confirm(`Të fshihet salla ${room.name} (${room.location.name})?`)) return;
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
        <button type="button" onClick={() => edit(null)} disabled={!locations?.length}>
          Shto sallë
        </button>
      </div>

      {locations?.length === 0 && <p className="muted">Shtoni së pari një lokacion te faqja “Lokacionet”.</p>}

      {editing && (
        <form className="card admin-form" onSubmit={handleSubmit}>
          <h3 className="admin-wide">{editing === 'new' ? 'Sallë e re' : `Ndrysho: ${editing.name}`}</h3>
          <label>
            Lokacioni
            <select required value={form.locationId} onChange={set('locationId')}>
              <option value="">Zgjidhni…</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Emri
            <input required value={form.name} onChange={set('name')} placeholder="p.sh. D101" />
          </label>
          <label>
            Kapaciteti
            <input type="number" min="1" value={form.capacity} onChange={set('capacity')} />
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
              <th>Lokacioni</th>
              <th>Kapaciteti</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) => (
              <tr key={room.id}>
                <td>
                  <strong>{room.name}</strong>
                </td>
                <td>{room.location.name}</td>
                <td>{room.capacity ?? '—'}</td>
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
