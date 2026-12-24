import { useEffect, useState } from 'react';
import { getStudentBans, liftBan } from '../../modules/attendance/attendance-api.js';
import { formatDateTime } from './admin-api.js';

/** The bans of one student, which the admin may lift. Shows nothing when there are none. */
export default function StudentBans({ studentId }) {
  const [bans, setBans] = useState([]);
  const [error, setError] = useState(null);

  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    getStudentBans(studentId)
      .then((list) => active && (setBans(list), setError(null)))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [studentId, version]);

  async function lift(ban) {
    if (!window.confirm(`Të hiqet përjashtimi nga ${ban.courseCode} me ${ban.professor}? Studenti do të njoftohet.`)) return;
    try {
      await liftBan(ban);
      setVersion((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  if (error) return <p className="alert alert-error">{error}</p>;
  if (bans.length === 0) return null;
  return (
    <ul className="admin-account-actions" aria-label="Përjashtimet">
      {bans.map((ban) => (
        <li key={`${ban.courseId}-${ban.professorId}`}>
          <span>
            I përjashtuar nga {ban.courseCode} me {ban.professor}, {formatDateTime(ban.createdAt)}. Arsyeja: {ban.reason}
          </span>
          <button type="button" className="btn-secondary" onClick={() => lift(ban)}>
            Hiq përjashtimin
          </button>
        </li>
      ))}
    </ul>
  );
}
