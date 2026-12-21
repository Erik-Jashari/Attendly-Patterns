import { useState } from 'react';
import { LIMIT_BADGE, LIMIT_TEXT, formatDate, formatRate, toInputDate } from './labels.js';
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
 * Excel, PDF or CSV. The period applies only to this part of the page.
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
      <p className="muted rp-card-sub">Zgjidhni datat, pastaj shihni listën e studentëve ose shkarkojeni.</p>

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
      {report && <ReportTable report={report} />}
    </section>
  );
}

function ReportTable({ report }) {
  if (report.students.length === 0) {
    return <p className="muted rp-report-result">Nuk ka studentë të regjistruar në këtë lëndë.</p>;
  }
  return (
    <div className="rp-report-result">
      <p>
        {formatDate(report.periodFrom)} – {formatDate(report.periodTo)} · Prezenca{' '}
        <strong>{formatRate(report.attendanceRate)}</strong> · Mbi limitin <strong>{report.studentsOverLimit}</strong>
      </p>
      <div className="table-wrap">
        <table className="rp-table">
          <thead>
            <tr>
              <th>Nr.</th>
              <th>Studenti</th>
              <th className="rp-num">Prezent</th>
              <th className="rp-num">Vonë</th>
              <th className="rp-num">Mungesa</th>
              <th className="rp-num">Arsyetuar</th>
              <th className="rp-num">Prezenca</th>
              <th className="rp-num">Mungesa gjithsej</th>
              <th>Gjendja</th>
            </tr>
          </thead>
          <tbody>
            {report.students.map((s) => (
              <tr key={s.studentId}>
                <td>{s.studentNumber}</td>
                <td>{s.fullName}</td>
                <td className="rp-num">{s.present}</td>
                <td className="rp-num">{s.late}</td>
                <td className="rp-num">{s.absent}</td>
                <td className="rp-num">{s.excused}</td>
                <td className="rp-num">{formatRate(s.attendanceRate)}</td>
                <td className="rp-num">{s.unexcusedAbsences}</td>
                <td>
                  <span className={LIMIT_BADGE[s.limitStatus]}>{LIMIT_TEXT[s.limitStatus]}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted rp-small rp-note">
        “Mungesa gjithsej” numërohet nga fillimi i lëndës; sipas saj caktohet gjendja.
      </p>
    </div>
  );
}
