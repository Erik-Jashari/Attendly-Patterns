import { useState } from 'react';
import BanControl from '../attendance/BanControl.jsx';
import { useBans } from '../attendance/useBans.js';
import { LIMIT_BADGE, LIMIT_TEXT, STATUS_TEXT, formatDate, formatRate, toInputDate } from './labels.js';
import { downloadReport, getCourseReport } from './reports-api.js';

const DOWNLOADS = [
  { format: 'xlsx', label: 'Excel' },
  { format: 'pdf', label: 'PDF' },
  { format: 'csv', label: 'CSV' },
];

/** Default period: the last 90 days up to today. */
function defaultPeriod() {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - 90);
  return { from: toInputDate(from), to: toInputDate(to) };
}

/**
 * The detailed report of one course for a period: the table of students, or a download as
 * Excel, PDF or CSV. The period applies only to this part of the page. In a course with groups the list has
 * the professor's own groups; students of other groups who came are listed below it.
 * @param {{ courseId: string }} props
 */
export default function CourseReportPanel({ courseId }) {
  const [{ from, to }, setPeriod] = useState(defaultPeriod);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function run(action) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  function handleShow(event) {
    event.preventDefault();
    run(async () => setReport(await getCourseReport(courseId, from, to)));
  }

  const canRequest = Boolean(from) && Boolean(to) && !busy;

  return (
    <section className="card">
      <h3 className="rp-card-title">Raporti sipas periudhës</h3>
      <p className="muted rp-card-sub">
        Zgjidhni datat, pastaj shihni listën e studentëve ose shkarkojeni. Excel ka edhe një fletë me çdo student në çdo
        seancë.
      </p>

      <form className="rp-report-form" onSubmit={handleShow}>
        <label className="rp-field">
          Nga
          <input type="date" value={from} onChange={(e) => setPeriod({ from: e.target.value, to })} />
        </label>
        <label className="rp-field">
          Deri
          <input type="date" value={to} onChange={(e) => setPeriod({ from, to: e.target.value })} />
        </label>
        <button type="submit" disabled={!canRequest}>
          Shfaq raportin
        </button>
        <div className="rp-downloads" role="group" aria-label="Shkarko raportin">
          <span className="muted">Shkarko:</span>
          {DOWNLOADS.map(({ format, label }) => (
            <button
              key={format}
              type="button"
              className="btn-secondary"
              disabled={!canRequest}
              onClick={() => run(() => downloadReport(courseId, from, to, format))}
            >
              {label}
            </button>
          ))}
        </div>
      </form>

      {error && (
        <p role="alert" className="alert alert-error rp-report-result">
          {error}
        </p>
      )}
      {report && <ReportTable report={report} courseId={courseId} />}
    </section>
  );
}

function ReportTable({ report, courseId }) {
  const { bans, reload } = useBans(courseId);
  if (report.students.length === 0) {
    return (
      <div className="rp-report-result">
        <p className="muted">Nuk keni studentë të regjistruar në këtë lëndë.</p>
        <GuestsTable guests={report.guests} />
      </div>
    );
  }
  const hasGroups = report.groups.length > 0;
  return (
    <div className="rp-report-result">
      <p>
        {formatDate(report.periodFrom)} – {formatDate(report.periodTo)} · Prezenca{' '}
        <strong>{formatRate(report.attendanceRate)}</strong> · Mbi limitin <strong>{report.studentsOverLimit}</strong>
      </p>
      {hasGroups && (
        <ul className="rp-groups">
          {report.groups.map((g) => (
            <li key={g.id}>
              <strong>{g.name}</strong> {formatRate(g.attendanceRate)}
              <div className="muted rp-small">
                {g.location} · {g.students} {g.students === 1 ? 'student' : 'studentë'}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="table-wrap">
        <table className="rp-table">
          <thead>
            <tr>
              <th>Nr.</th>
              <th>Studenti</th>
              {hasGroups && <th>Grupi</th>}
              {hasGroups && <th>Drejtimi</th>}
              <th className="rp-num">Prezent</th>
              <th className="rp-num">Vonë</th>
              {hasGroups && <th className="rp-num">Me grup tjetër</th>}
              <th className="rp-num">Mungesa</th>
              <th className="rp-num">Arsyetuar</th>
              <th className="rp-num">Prezenca</th>
              <th className="rp-num">Mungesa gjithsej</th>
              <th>Gjendja</th>
              <th>Skanimi</th>
            </tr>
          </thead>
          <tbody>
            {report.students.map((s) => (
              <tr key={s.studentId}>
                <td>{s.studentNumber}</td>
                <td>{s.fullName}</td>
                {hasGroups && <td>{s.group?.name ?? '–'}</td>}
                {hasGroups && <td>{s.group?.direction ?? '–'}</td>}
                <td className="rp-num">{s.present}</td>
                <td className="rp-num">{s.late}</td>
                {hasGroups && <td className="rp-num">{s.visits}</td>}
                <td className="rp-num">{s.absent}</td>
                <td className="rp-num">{s.excused}</td>
                <td className="rp-num">{formatRate(s.attendanceRate)}</td>
                <td className="rp-num">{s.unexcusedAbsences}</td>
                <td>
                  <span className={LIMIT_BADGE[s.limitStatus]}>{LIMIT_TEXT[s.limitStatus]}</span>
                </td>
                <td>
                  {bans && (
                    <BanControl
                      courseId={courseId}
                      studentId={s.studentId}
                      name={s.fullName}
                      ban={bans.get(s.studentId)}
                      onChanged={reload}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted rp-small rp-note">
        “Mungesa gjithsej” numërohet nga fillimi i lëndës; sipas saj caktohet gjendja.
        {hasGroups && ' “Me grup tjetër” tregon sa nga prezencat janë ndjekur me një grup tjetër.'}
      </p>
      <GuestsTable guests={report.guests} />
    </div>
  );
}

/** Students of other groups who followed a lecture here. They are in no number of the report. */
function GuestsTable({ guests }) {
  if (guests.length === 0) return null;
  return (
    <section className="rp-guests">
      <h4>Nga grupe të tjera ({guests.length})</h4>
      <p className="muted rp-small">Kanë ndjekur ligjëratën me ju. Nuk ndikojnë në përqindjen e grupeve tuaja.</p>
      <div className="table-wrap">
        <table className="rp-table">
          <thead>
            <tr>
              <th>Studenti</th>
              <th>Grupi</th>
              <th>Drejtimi</th>
              <th>Profesori i grupit</th>
              <th>Kur</th>
            </tr>
          </thead>
          <tbody>
            {guests.map((g) => (
              <tr key={g.studentId}>
                <td>
                  {g.fullName}
                  <div className="muted rp-small">{g.studentNumber}</div>
                </td>
                <td>{g.group?.name ?? '–'}</td>
                <td>{g.group?.direction ?? '–'}</td>
                <td>{g.professors.join(', ')}</td>
                <td>
                  {g.visits.map((v) => (
                    <div key={v.date}>
                      {formatDate(v.date)} · {STATUS_TEXT[v.status]}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
