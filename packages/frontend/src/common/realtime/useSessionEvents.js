import { useEffect, useRef } from 'react';
import { watchSession } from './session-events.js';

/**
 * React hook: calls the handlers for the live events of a session while the component is shown.
 * The handlers may change on every render; the connection is only re-opened when sessionId changes.
 * @param {string | null} sessionId null = do not watch
 * @param {import('./session-events.js').SessionEventHandlers} handlers
 */
export function useSessionEvents(sessionId, handlers) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    if (!sessionId) return undefined;
    return watchSession(sessionId, {
      onEvent: (type, data) => latest.current.onEvent?.(type, data),
      onConnected: () => latest.current.onConnected?.(),
      onError: (message) => latest.current.onError?.(message),
    });
  }, [sessionId]);
}
