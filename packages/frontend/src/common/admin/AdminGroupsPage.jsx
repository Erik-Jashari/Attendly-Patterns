import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import './admin.css';

const EMPTY = { locationId: '', departmentId: '', studyYearId: '', directionId: '', name: '' };

/** The groups of students. Each is at one location, in one year, and usually in one of its directions. */
export default function AdminGroupsPage() {
  const [data, setData] = useState(null); // {groups, departments, locations}; null while loading
  const [locationFilter, setLocationFilter] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | group
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([adminApi.listGroups(), adminApi.listDepartments(), adminApi.listLocations()])
      .then(([groups, departments, locations]) => active && setData({ groups, departments, locations }))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  const { groups = [], departments = [], locations = [] } = data ?? {};
  const years = departments.find((d) => d.id === form.departmentId)?.years ?? [];
  const directions = years.find((y) => y.id === form.studyYearId)?.directions ?? [];
  const canAdd = locations.length > 0 && departments.some((d) => d.years.length > 0);
  const shown = groups.filter((g) => !locationFilter || g.locationId === locationFilter);

  function edit(group) {
    setError(null);
    setEditing(group ?? 'new');
    setForm(
      group
        ? {
            locationId: group.locationId,
            departmentId: group.studyYear.department.id,
            studyYearId: group.studyYearId,
            directionId: group.directionId ?? '',
            name: group.name,
          }
        : EMPTY,
    );
    window.scrollTo({ top: 0, behavior: 'smooth' }); // the form is at the top of the page
  }

  const prefixOf = (locationId) => locations.find((l) => l.id === locationId)?.groupPrefix ?? '';

  /** Suggests how the name starts, but never replaces something the admin typed. */
  function pickLocation(e) {
    const locationId = e.target.value;
    setForm((f) => {
      const untouched = f.name === '' || f.name === prefixOf(f.locationId);
      return { ...f, locationId, name: untouched ? prefixOf(locationId) : f.name };
    });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    try {
      await adminApi.saveGroup(editing === 'new' ? null : editing.id, {
        name: form.name,
        locationId: form.locationId,
        studyYearId: form.studyYearId,
        directionId: form.directionId || null,
      });
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(group) {
    if (!window.confirm(`Të fshihet grupi ${group.name} (${group.location.name})?`)) return;
    setError(null);
    try {
      await adminApi.deleteGroup(group.id);
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Grupet</h2>
        <button type="button" onClick={() => edit(null)} disabled={!canAdd}>
          Shto grup
        </button>
      </div>
      {data && !canAdd && <p className="muted">Shtoni së pari një lokacion dhe një departament me së paku një vit.</p>}

      {editing && (
        <form className="card admin-form" onSubmit={handleSubmit}>
          <h3 className="admin-wide">{editing === 'new' ? 'Grup i ri' : `Ndrysho: ${editing.name}`}</h3>
          <label>
            Lokacioni
            <select required value={form.locationId} onChange={pickLocation}>
              <option value="">Zgjidhni…</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Departamenti
            <select
              required
              value={form.departmentId}
              onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value, studyYearId: '', directionId: '' }))}
            >
              <option value="">Zgjidhni…</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Viti
            <select
              required
              disabled={years.length === 0}
              value={form.studyYearId}
              onChange={(e) => setForm((f) => ({ ...f, studyYearId: e.target.value, directionId: '' }))}
            >
              <option value="">Zgjidhni…</option>
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  Viti {y.number}
                </option>
              ))}
            </select>
          </label>
          <label>
            Drejtimi
            <select
              disabled={directions.length === 0}
              value={form.directionId}
              onChange={(e) => setForm((f) => ({ ...f, directionId: e.target.value }))}
            >
              <option value="">Pa drejtim</option>
              {directions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Emri i grupit
            <input
              required
              maxLength={30}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="p.sh. G1a"
            />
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

      <div className="admin-toolbar">
        <label>
          Lokacioni
          <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)}>
            <option value="">Të gjitha</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {data && shown.length === 0 && <p className="muted">Nuk ka grupe.</p>}
      {shown.length > 0 && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Grupi</th>
                <th>Lokacioni</th>
                <th>Drejtimi</th>
                <th>Studentë</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((group) => (
                <tr key={group.id}>
                  <td>
                    <strong>{group.name}</strong>
                  </td>
                  <td>{group.location.name}</td>
                  <td>
                    {group.direction?.name ?? 'Pa drejtim'}
                    <div className="muted admin-sub">
                      {group.studyYear.department.name}, viti {group.studyYear.number}
                    </div>
                  </td>
                  <td>{group.studentCount}</td>
                  <td>
                    <div className="admin-row-actions">
                      <button type="button" className="btn-secondary" onClick={() => edit(group)}>
                        Ndrysho
                      </button>
                      <button type="button" className="btn-danger" onClick={() => handleDelete(group)}>
                        Fshi
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
