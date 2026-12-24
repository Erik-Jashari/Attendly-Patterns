import { professorName } from '@attendly/shared';
import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import CourseForm from './CourseForm.jsx';
import EnrollmentsPanel from './EnrollmentsPanel.jsx';
import './admin.css';

/** Courses: create/edit (settings, semester, professors, groups) and manage enrollments. */
export default function AdminCoursesPage() {
  const [courses, setCourses] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [professors, setProfessors] = useState([]);
  const [groups, setGroups] = useState([]);
  const [panel, setPanel] = useState(null); // one at a time: 'create' | {edit: course} | {students: course id}
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      adminApi.listCourses(),
      adminApi.listSemesters(),
      adminApi.listUsers({ role: 'PROFESSOR', active: 'true', pageSize: 100 }),
      adminApi.listGroups(),
    ])
      .then(([courseList, semesterList, professorPage, groupList]) => {
        if (!active) return;
        setCourses(courseList);
        setSemesters(semesterList);
        setProfessors(professorPage.users);
        setGroups(groupList);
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

  const showForm = panel === 'create' || Boolean(panel?.edit);
  const selected = courses.find((c) => c.id === panel?.students);

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Lëndët</h2>
        <button type="button" onClick={() => setPanel(panel === 'create' ? null : 'create')}>
          Shto lëndë
        </button>
      </div>

      {showForm && (
        <CourseForm
          key={panel.edit?.id ?? 'new'}
          course={panel.edit}
          semesters={semesters}
          professors={professors}
          groups={groups}
          onSave={handleSave}
          onCancel={() => setPanel(null)}
        />
      )}
      {error && <p className="alert alert-error">{error}</p>}

      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Lënda</th>
              <th>Semestri</th>
              <th>Profesorët</th>
              <th>Grupet</th>
              <th>Studentë</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {courses.map((course) => (
              <tr key={course.id} className={course.id === (panel?.students ?? panel?.edit?.id) ? 'admin-selected' : undefined}>
                <td>
                  <strong>{course.code}</strong> {course.name}
                </td>
                <td>{course.semester?.name ?? '—'}</td>
                <td>{course.professors.map(professorName).join(', ') || '—'}</td>
                <td>{course.groups.map((g) => g.name).join(', ') || '—'}</td>
                <td>{course.enrolledCount}</td>
                <td>
                  <div className="admin-row-actions">
                    <button type="button" className="btn-secondary" onClick={() => setPanel({ edit: course })}>
                      Ndrysho
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      aria-expanded={course.id === panel?.students}
                      onClick={() => setPanel(course.id === panel?.students ? null : { students: course.id })}
                    >
                      Studentët
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {courses.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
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
