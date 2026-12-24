import { AbsenceLimitType, SECURITY_LEVELS, SECURITY_SETTINGS } from '@attendly/shared';
import { useEffect, useState } from 'react';
import './SecuritySettingsPage.css';
import { getCourseSecurities, saveCourseSecurity } from './sessions-api.js';

/** Checks every level has; they have no switch. */
const ALWAYS_ON = [
  'një telefon për student',
  'kode QR të nënshkruara',
  'vetëm studentë të regjistruar',
  'asnjë skanim i dyfishtë',
  'ditari i çdo skanimi',
];

const sameChanges = (a, b) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);

/** The professor's rules per course: a scanning level, under "Advanced" every single setting, and the absence limit. */
export default function SecuritySettingsPage() {
  const [courses, setCourses] = useState(null);
  const [courseId, setCourseId] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getCourseSecurities()
      .then((list) => !cancelled && setCourses(list))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const course = courses?.find((c) => c.courseId === courseId) ?? courses?.[0];
  const keepSaved = (saved) =>
    setCourses((list) => list.map((c) => (c.courseId === saved.courseId ? { ...c, ...saved } : c)));

  return (
    <section className="sr">
      <h2>Rregullat e skanimit</h2>
      <p className="muted">Sa rreptë kontrollohet prezenca. Ndryshimet vlejnë nga seanca e ardhshme që hapni.</p>
      {error && <p className="alert alert-error">{error}</p>}
      {courses === null && !error && <p className="muted">Duke ngarkuar…</p>}
      {courses?.length === 0 && <p className="muted">Nuk jepni asnjë lëndë.</p>}

      {course && (
        <>
          <label className="sr-course">
            Lënda{' '}
            <select value={course.courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => (
                <option key={c.courseId} value={c.courseId}>
                  {c.courseCode} · {c.courseName}
                </option>
              ))}
            </select>
          </label>
          <CourseRules key={course.courseId} course={course} onSaved={keepSaved} />
        </>
      )}
    </section>
  );
}

function CourseRules({ course, onSaved }) {
  const [level, setLevel] = useState(course.level);
  const [overrides, setOverrides] = useState(course.overrides);
  const [limit, setLimit] = useState({ type: course.absenceLimit, own: course.ownMaxAbsences ?? course.maxAbsences });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const ownMaxAbsences = limit.type === AbsenceLimitType.OWN ? Number(limit.own) : null;
  const limitChanged = limit.type !== course.absenceLimit || ownMaxAbsences !== course.ownMaxAbsences;
  const limitMissing = limit.type === AbsenceLimitType.OWN && limit.own === '';
  const custom = Object.keys(overrides).length > 0;
  const rulesChanged = level !== course.level || !sameChanges(overrides, course.overrides);

  /** Picking a level fills every switch. */
  function pickLevel(next) {
    setLevel(next);
    setOverrides({});
    setMessage(null);
  }

  /** A value equal to the level's own is not a change. */
  function set(setting, value) {
    const next = { ...overrides };
    if (value === setting.presets[level]) delete next[setting.key];
    else next[setting.key] = value;
    setOverrides(next);
    setMessage(null);
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const saved = await saveCourseSecurity(course.courseId, { level, overrides, absenceLimit: limit.type, ownMaxAbsences });
      onSaved(saved);
      setOverrides(saved.overrides);
      setMessage({
        ok: true,
        text: rulesChanged ? 'U ruajt. Rregullat e skanimit vlejnë nga seanca e ardhshme që hapni.' : 'U ruajt. Limiti vlen që tani.',
      });
    } catch (err) {
      setMessage({ ok: false, text: err.message });
    }
    setBusy(false);
  }

  return (
    <>
      <div className="sr-levels" role="radiogroup" aria-label="Niveli i kontrollit">
        {SECURITY_LEVELS.map((l) => (
          <label key={l.value} className={`card sr-level ${l.value === level ? 'sr-level-picked' : ''}`}>
            <span className="sr-level-name">
              <input type="radio" name="level" checked={l.value === level} onChange={() => pickLevel(l.value)} />
              {l.label}
            </span>
            <span className="muted">{l.description}</span>
          </label>
        ))}
      </div>

      {custom && (
        <p className="alert sr-custom">
          E ndryshuar, bazuar te {SECURITY_LEVELS.find((l) => l.value === level).label}.
          <button type="button" className="btn-secondary" onClick={() => pickLevel(level)}>
            Zhbëj ndryshimet
          </button>
        </p>
      )}

      <details className="card sr-advanced">
        <summary>Të avancuara</summary>
        <ul>
          {SECURITY_SETTINGS.map((setting) => (
            <SettingRow
              key={setting.key}
              setting={setting}
              value={Object.hasOwn(overrides, setting.key) ? overrides[setting.key] : setting.presets[level]}
              locked={setting.key === 'location' && course.locationRequired}
              lateAfterMinutes={course.lateAfterMinutes}
              onChange={(value) => set(setting, value)}
            />
          ))}
        </ul>
        <p className="muted sr-always">Gjithmonë aktive: {ALWAYS_ON.join(', ')}.</p>
      </details>

      <AbsenceLimit
        limit={limit}
        courseMaxAbsences={course.maxAbsences}
        onChange={(next) => {
          setLimit(next);
          setMessage(null);
        }}
      />

      {message && (
        <p role="status" className={`alert ${message.ok ? 'alert-ok' : 'alert-error'}`}>
          {message.text}
        </p>
      )}
      <button type="button" disabled={busy || limitMissing || !(rulesChanged || limitChanged)} onClick={save}>
        Ruaj
      </button>
    </>
  );
}

/** Which limit counts for the students of the professor's groups; it says when they are warned. */
function AbsenceLimit({ limit, courseMaxAbsences, onChange }) {
  const option = (type, text) => (
    <label className="sr-limit-option">
      <input type="radio" name="absence-limit" checked={limit.type === type} onChange={() => onChange({ ...limit, type })} />
      {text}
    </label>
  );
  return (
    <fieldset className="card sr-limit">
      <legend>Limiti i mungesave</legend>
      <p className="muted sr-help">Vlen që tani, për studentët e grupeve tuaja. Ndryshimi nuk dërgon njoftime vetvetiu.</p>
      {option(AbsenceLimitType.COURSE, `Limiti i lëndës (${courseMaxAbsences})`)}
      <div className="sr-limit-own">
        {option(AbsenceLimitType.OWN, 'Limiti im')}
        {limit.type === AbsenceLimitType.OWN && (
          <input
            type="number"
            min="0"
            max="100"
            required
            aria-label="Numri i mungesave të lejuara"
            value={limit.own}
            onChange={(e) => onChange({ ...limit, own: e.target.value })}
          />
        )}
      </div>
      {option(AbsenceLimitType.NONE, 'Pa limit: mungesat shënohen, por askush nuk paralajmërohet')}
    </fieldset>
  );
}

/** One setting: a switch or a list; greyed out with the reason when it cannot work yet. */
function SettingRow({ setting, value, locked, lateAfterMinutes, onChange }) {
  const controlId = `sr-${setting.key}`;
  const chosen = setting.options?.find((o) => o.value === value);
  let control;
  if (setting.options) {
    const shown = chosen?.unavailable ? chosen.fallback : value;
    control = (
      <select
        id={controlId}
        value={setting.options.findIndex((o) => o.value === shown)}
        onChange={(e) => onChange(setting.options[Number(e.target.value)].value)}
      >
        {setting.options.map((option, index) => (
          <option key={option.label} value={index} disabled={Boolean(option.unavailable)}>
            {option.value === null ? `${option.label} (${lateAfterMinutes} min)` : option.label}
          </option>
        ))}
      </select>
    );
  } else {
    control = (
      <input
        id={controlId}
        type="checkbox"
        role="switch"
        checked={!setting.unavailable && (locked || value)}
        disabled={Boolean(setting.unavailable) || locked}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  }

  return (
    <li className={`sr-row ${setting.unavailable ? 'sr-off' : ''}`}>
      <div>
        <label htmlFor={controlId} className="sr-name">
          {setting.label}
        </label>
        <div className="muted sr-help">{setting.help}</div>
        {setting.unavailable && <div className="sr-why">{setting.unavailable}</div>}
        {locked && <div className="sr-why">🔒 E kërkuar nga administrata për këtë lëndë.</div>}
      </div>
      {control}
    </li>
  );
}
