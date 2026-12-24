import { useCallback, useEffect, useState } from 'react';
import { getBans } from './attendance-api.js';

/** The professor's bans in a course: { bans: Map studentId → ban (null until loaded), reload, error }. */
export function useBans(courseId) {
  const [bans, setBans] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    getBans(courseId)
      .then((list) => active && (setBans(new Map(list.map((ban) => [ban.studentId, ban]))), setError(null)))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [courseId, version]);

  const reload = useCallback(() => setVersion((n) => n + 1), []);
  return { bans, reload, error };
}
