import { AttendanceStatus, SessionEventType } from '@attendly/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import { getSessionRoster } from './attendance-api.js';

/** A class scanning at once causes one reload. */
const RELOAD_DELAY_MS = 250;

/**
 * The students marked as there in a session, kept up to date by the live events.
 * @param {string} sessionId
 * @returns {{marked: Array<{student: object, record: object}> | null, error: string | null, reload: () => Promise<void>}}
 *   `marked` is null until the first load
 */
export function useMarkedStudents(sessionId) {
  const [marked, setMarked] = useState(null);
  const [error, setError] = useState(null);

  const reload = useCallback(async () => {
    try {
      const roster = await getSessionRoster(sessionId);
      setMarked(
        roster.filter(({ record }) => record?.status === AttendanceStatus.PRESENT || record?.status === AttendanceStatus.LATE),
      );
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [sessionId]);

  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useSessionEvents(sessionId, {
    onConnected: reload,
    onEvent: (type) => {
      if (type !== SessionEventType.ATTENDANCE) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(reload, RELOAD_DELAY_MS);
    },
  });

  return { marked, error, reload };
}
