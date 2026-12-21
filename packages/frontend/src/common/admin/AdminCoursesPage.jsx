import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import CourseForm from './CourseForm.jsx';
import EnrollmentsPanel from './EnrollmentsPanel.jsx';
import './admin.css';

/** Courses: create/edit (settings, semester, professors) and manage enrollments. */
export default function AdminCoursesPage() {
  const [courses, setCourses] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [professors, setProfessors] = useState([]);
  const [panel, setPanel] = useState(null); // 'create' | {edit: course}
  const [selectedId, setSelectedId] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      adminApi.listCourses(),
      adminApi.listSemesters(),
      adminApi.listUsers({ role: 'PROFESSOR', active: 'true', pageSize: 100 }),
    ])
      .then(([courseList, semesterList, professorPage]) => {
        if (!active) return;
        setCourses(courseList);
        setSemesters(semesterList);
        setProfessors(professorPage.users);
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  const refresh = () => setReload((n) => n + 1);

  async function handleSave(body) {
    if (panel?.edit) await adminApi.updateCourse(panel.edit.id, body);
    else await adminApi.createCourse(body);
    setPanel(null);
    refresh();
  }

  const selected = courses.find((c) => c.id === selectedId);

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Lëndët</h2>
        <button type="button" onClick={() => setPanel(panel === 'create' ? null : 'create')}>
          Shto lëndë
        </button>
      </div>

      {panel && (
        <CourseForm
          key={panel.edit?.id ?? 'new'}
          course={panel.edit}
          semesters={semesters}
          professors={professors}
          onSave={handleSave}
          onCancel={() => setPanel(null)}
        />
      )}
      {error && <p className="alert alert-error">{error}</p>}

      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Kodi</th>
              <th>Emri</th>
              <th>Semestri</th>
              <th>Profesorët</th>
              <th>Studentë</th>
              <th>Rregullat</th>
              <th>Veprime</th>
            </tr>
          </thead>
          <tbody>
            {courses.map((course) => (
              <tr key={course.id} className={course.id === selectedId ? 'admin-selected' : undefined}>
                <td>
                  <strong>{course.code}</strong>
                </td>
                <td>{course.name}</td>
                <td>{course.semester?.name ?? '—'}</td>
                <td>{course.professors.map((p) => `${p.firstName} ${p.lastName}`).join(', ') || '—'}</td>
                <td>{course.enrolledCount}</td>
                <td className="muted">
                  max {course.maxAbsences} mungesa · vonesë pas {course.lateAfterMinutes} min
                  {course.requireLocation && ' · GPS'}
                </td>
                <td>
                  <div className="admin-row-actions">
                    <button type="button" className="btn-secondary" onClick={() => setPanel({ edit: course })}>
                      Ndrysho
                    </button>
                    <button type="button" className="btn-secondary" onClick={() => setSelectedId(course.id === selectedId ? null : course.id)}>
                      Studentët
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {courses.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  Nuk ka ende lëndë.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {selected && <EnrollmentsPanel key={selected.id} course={selected} onChanged={refresh} />}
    </section>
  );
}
