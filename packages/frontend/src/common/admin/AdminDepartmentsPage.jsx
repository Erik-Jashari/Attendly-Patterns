import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import './admin.css';

/** What the one form on the page can add or change. `field` is the only value the admin types. */
const KINDS = {
  department: {
    field: 'name',
    label: 'Emri i departamentit',
    placeholder: 'p.sh. Shkenca Kompjuterike dhe Inxhinieri',
    title: (parent, item) => (item ? `Ndrysho: ${item.name}` : 'Departament i ri'),
    save: (itemId, _parentId, name) => adminApi.saveDepartment(itemId, { name }),
    remove: adminApi.deleteDepartment,
  },
  year: {
    field: 'number',
    label: 'Viti',
    title: (parent, item) => (item ? `Ndrysho: viti ${item.number}` : `Vit i ri në ${parent.name}`),
    save: (itemId, departmentId, number) =>
      adminApi.saveYear(itemId, itemId ? { number: Number(number) } : { departmentId, number: Number(number) }),
    remove: adminApi.deleteYear,
  },
  direction: {
    field: 'name',
    label: 'Emri i drejtimit',
    placeholder: 'p.sh. Siguria Kibernetike',
    title: (parent, item) => (item ? `Ndrysho: ${item.name}` : `Drejtim i ri në vitin ${parent.number}`),
    save: (itemId, studyYearId, name) => adminApi.saveDirection(itemId, itemId ? { name } : { studyYearId, name }),
    remove: adminApi.deleteDirection,
  },
};

const groupsText = (count) => (count === 1 ? '1 grup' : `${count} grupe`);

/** Departments with their years and directions. The groups are on their own page. */
export default function AdminDepartmentsPage() {
  const [departments, setDepartments] = useState(null); // null while loading
  const [editing, setEditing] = useState(null); // null | {kind, parent, item}; item null = new
  const [value, setValue] = useState('');
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    adminApi
      .listDepartments()
      .then((list) => active && setDepartments(list))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  function edit(kind, parent, item = null) {
    setError(null);
    setEditing({ kind, parent, item });
    setValue(item ? String(item[KINDS[kind].field]) : '');
    window.scrollTo({ top: 0, behavior: 'smooth' }); // the form is at the top of the page
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    const { kind, parent, item } = editing;
    try {
      await KINDS[kind].save(item?.id ?? null, parent?.id, value);
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(kind, item, text) {
    if (!window.confirm(`Të fshihet ${text}?`)) return;
    setError(null);
    try {
      await KINDS[kind].remove(item.id);
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  const rowActions = (kind, parent, item, text) => (
    <div className="admin-row-actions">
      <button type="button" className="btn-secondary" onClick={() => edit(kind, parent, item)} aria-label={`Ndrysho ${text}`}>
        Ndrysho
      </button>
      <button type="button" className="btn-danger" onClick={() => handleDelete(kind, item, text)} aria-label={`Fshi ${text}`}>
        Fshi
      </button>
    </div>
  );

  const kind = editing && KINDS[editing.kind];
  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Departamentet</h2>
        <button type="button" onClick={() => edit('department', null)}>
          Shto departament
        </button>
      </div>

      {editing && (
        <form className="card admin-form" onSubmit={handleSubmit}>
          <h3 className="admin-wide">{kind.title(editing.parent, editing.item)}</h3>
          <label className={kind.field === 'name' ? 'admin-wide' : undefined}>
            {kind.label}
            {kind.field === 'number' ? (
              <input type="number" min="1" max="6" required value={value} onChange={(e) => setValue(e.target.value)} />
            ) : (
              <input required maxLength={120} value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind.placeholder} />
            )}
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
      {departments?.length === 0 && <p className="muted">Ende nuk ka departamente.</p>}

      {departments?.map((department) => (
        <div key={department.id} className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{department.name}</th>
                <th>Grupe</th>
                <th>{rowActions('department', null, department, `departamenti ${department.name}`)}</th>
              </tr>
            </thead>
            <tbody>
              {department.years.map((year) => [
                <tr key={year.id}>
                  <td>
                    <strong>Viti {year.number}</strong>{' '}
                    <button type="button" className="btn-secondary" onClick={() => edit('direction', year)}>
                      Shto drejtim
                    </button>
                  </td>
                  <td>{groupsText(year.groupCount)}</td>
                  <td>{rowActions('year', department, year, `viti ${year.number}`)}</td>
                </tr>,
                ...year.directions.map((direction) => (
                  <tr key={direction.id}>
                    <td className="admin-indent">{direction.name}</td>
                    <td>{groupsText(direction.groupCount)}</td>
                    <td>{rowActions('direction', year, direction, `drejtimi ${direction.name}`)}</td>
                  </tr>
                )),
              ])}
              <tr>
                <td colSpan={3}>
                  <button type="button" className="btn-secondary" onClick={() => edit('year', department)}>
                    Shto vit
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
