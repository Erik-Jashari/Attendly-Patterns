import { useState } from 'react';

const professorName = (p) => [p.title, p.firstName, p.lastName].filter(Boolean).join(' ');

/** The different `pick(item)` objects ({ id, … }) of a list, in the order they first appear. */
function distinct(items, pick) {
  return [...new Map(items.map(pick).filter(Boolean).map((value) => [value.id, value])).values()];
}

const hasAll = (course, groupIds) => groupIds.every((id) => course.groups.some((g) => g.id === id));

/**
 * What a weekly lesson and a one-off session have in common, chosen from the top, each choice filtering
 * the next: location → room → department → year → direction → groups → course → professor.
 * Department, year and direction only find the groups, so a lesson may have groups of several directions.
 * @param {{form: object, setForm: Function, courses: object[], rooms: object[], groups: object[]}} props
 *   `form` has locationId, roomId, groupIds, courseId and professorId; `groups` as from listGroups()
 */
export default function LessonFields({ form, setForm, courses, rooms, groups }) {
  // An existing lesson opens on the year of its groups.
  const [filter, setFilter] = useState(() => {
    const first = groups.find((g) => form.groupIds.includes(g.id));
    return { departmentId: first?.studyYear.department.id ?? '', yearId: first?.studyYearId ?? '', directionId: '' };
  });

  const groupsHere = groups.filter((g) => g.locationId === form.locationId);
  const ofDepartment = groupsHere.filter((g) => g.studyYear.department.id === filter.departmentId);
  const ofYear = ofDepartment.filter((g) => g.studyYearId === filter.yearId);
  const shown = ofYear.filter((g) => !filter.directionId || g.directionId === filter.directionId);
  const years = distinct(ofDepartment, (g) => g.studyYear).sort((a, b) => a.number - b.number);
  const directions = distinct(ofYear, (g) => g.direction);

  const chosen = groups.filter((g) => form.groupIds.includes(g.id));
  /** Without groups: only courses that are not assigned to any, for the whole course. */
  const coursesFor = (ids) => courses.filter((c) => (ids.length ? hasAll(c, ids) : c.groups.length === 0));
  const options = coursesFor(form.groupIds);
  const course = options.find((c) => c.id === form.courseId);

  /** Keeps the course only if all the groups still share it. */
  function setGroups(groupIds, changes = {}) {
    const keep = coursesFor(groupIds).some((c) => c.id === form.courseId);
    setForm((f) => ({ ...f, ...changes, groupIds, ...(keep ? {} : { courseId: '', professorId: '' }) }));
  }

  function pickLocation(e) {
    setFilter({ departmentId: '', yearId: '', directionId: '' });
    setGroups([], { locationId: e.target.value, roomId: '' });
  }

  function pickCourse(e) {
    const professors = courses.find((c) => c.id === e.target.value)?.professors ?? [];
    setForm((f) => ({ ...f, courseId: e.target.value, professorId: professors.length === 1 ? professors[0].id : '' }));
  }

  return (
    <>
      <Select label="Lokacioni" required value={form.locationId} onChange={pickLocation} options={distinct(rooms, (r) => r.location)} />
      <Select
        label="Salla"
        required
        disabled={!form.locationId}
        value={form.roomId}
        onChange={(e) => setForm((f) => ({ ...f, roomId: e.target.value }))}
        options={rooms.filter((r) => r.location.id === form.locationId)}
      />
      <Select
        label="Departamenti"
        disabled={groupsHere.length === 0}
        value={filter.departmentId}
        onChange={(e) => setFilter({ departmentId: e.target.value, yearId: '', directionId: '' })}
        options={distinct(groupsHere, (g) => g.studyYear.department)}
      />
      <Select
        label="Viti"
        disabled={!filter.departmentId}
        value={filter.yearId}
        onChange={(e) => setFilter((f) => ({ ...f, yearId: e.target.value, directionId: '' }))}
        options={years}
        text={(y) => `Viti ${y.number}`}
      />
      <Select
        label="Drejtimi"
        empty="Të gjitha"
        disabled={directions.length === 0}
        value={filter.directionId}
        onChange={(e) => setFilter((f) => ({ ...f, directionId: e.target.value }))}
        options={directions}
      />

      <fieldset className="admin-wide tt-groups">
        <legend>Grupet</legend>
        {shown.length > 0 ? (
          <div className="tt-group-list">
            {shown.map((g) => (
              <label key={g.id} title={g.direction?.name}>
                <input
                  type="checkbox"
                  checked={form.groupIds.includes(g.id)}
                  onChange={(e) => setGroups(e.target.checked ? [...form.groupIds, g.id] : form.groupIds.filter((id) => id !== g.id))}
                />
                {g.name}
              </label>
            ))}
          </div>
        ) : (
          <span className="muted">
            {form.locationId && groupsHere.length === 0 ? 'Ky lokacion nuk ka grupe.' : 'Zgjidhni lokacionin, departamentin dhe vitin.'}
          </span>
        )}
        {chosen.length > 0 && (
          <div className="tt-chosen">
            Të zgjedhura:
            {chosen.map((g) => (
              <button
                key={g.id}
                type="button"
                className="btn-secondary"
                onClick={() => setGroups(form.groupIds.filter((id) => id !== g.id))}
                aria-label={`Hiqe grupin ${g.name}`}
              >
                {g.name} ×
              </button>
            ))}
          </div>
        )}
      </fieldset>

      <Select
        label="Lënda"
        required
        value={course ? form.courseId : ''}
        onChange={pickCourse}
        options={options}
        text={(c) => `${c.code} · ${c.name}`}
      />
      <Select
        label="Profesori"
        required
        disabled={!course}
        value={form.professorId}
        onChange={(e) => setForm((f) => ({ ...f, professorId: e.target.value }))}
        options={course?.professors ?? []}
        text={professorName}
      />
      <p className="admin-wide muted tt-lesson-hint">
        {chosen.length > 0 && options.length === 0
          ? 'Grupet e zgjedhura nuk kanë asnjë lëndë të përbashkët. Lëndët u caktohen grupeve te faqja Lëndët.'
          : chosen.length > 0
            ? 'Shfaqen vetëm lëndët që i kanë të gjitha grupet e zgjedhura.'
            : 'Pa grupe shfaqen vetëm lëndët që nuk u janë caktuar grupeve: ora vlen për gjithë lëndën.'}
      </p>
    </>
  );
}

function Select({ label, options, text = (option) => option.name, empty = 'Zgjidhni…', ...props }) {
  return (
    <label>
      {label}
      <select {...props}>
        <option value="">{empty}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {text(option)}
          </option>
        ))}
      </select>
    </label>
  );
}
