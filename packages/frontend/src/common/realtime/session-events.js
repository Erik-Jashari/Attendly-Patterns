// Live events of one session (Server-Sent Events from GET /api/sessions/:id/events).
// EventSource cannot send the Authorization header, so the stream is read with fetch().
// One connection per session is shared by every component that watches it (reference counted),
// and it reconnects by itself after a network drop or a server restart.
import { apiFetch } from '../auth.js';

const RETRY_MS = [1000, 2000, 5000, 10000, 15000];

/** Events whose latest value is replayed to a component that starts watching later. */
const REPLAYED = ['state', 'token'];

/**
 * @type {Map<string, { listeners: Set<object>, controller: AbortController, connected: boolean,
 *   latest: Map<string, object> }>}
 */
const connections = new Map();

/**
 * @typedef {object} SessionEventHandlers
 * @property {(type: string, data: object) => void} [onEvent] every event (state, token, attendance, flagged)
 * @property {() => void} [onConnected] after every (re)connect: reload what may have been missed
 * @property {(message: string) => void} [onError] the server refused the stream (403/404): no retry
 */

/**
 * Starts watching a session. @param {string} sessionId @param {SessionEventHandlers} handlers
 * @returns {() => void} stop watching
 */
export function watchSession(sessionId, handlers) {
  let connection = connections.get(sessionId);
  if (!connection) {
    connection = { listeners: new Set(), controller: new AbortController(), connected: false, latest: new Map() };
    connections.set(sessionId, connection);
    run(sessionId, connection);
  }
  connection.listeners.add(handlers);
  if (connection.connected) {
    // Joined an open connection: catch up like a fresh connect would.
    const joined = connection;
    queueMicrotask(() => {
      if (!joined.listeners.has(handlers)) return;
      handlers.onConnected?.();
      for (const [type, data] of joined.latest) handlers.onEvent?.(type, data);
    });
  }
  return () => {
    connection.listeners.delete(handlers);
    if (connection.listeners.size === 0) {
      connection.controller.abort();
      if (connections.get(sessionId) === connection) connections.delete(sessionId);
    }
  };
}

function emit(connection, method, ...args) {
  for (const handlers of [...connection.listeners]) {
    try {
      handlers[method]?.(...args);
    } catch (err) {
      console.error('Session event handler failed:', err);
    }
  }
}

async function run(sessionId, connection) {
  const { signal } = connection.controller;
  let attempt = 0;
  while (!signal.aborted) {
    try {
      const response = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/events`, {
        headers: { Accept: 'text/event-stream' },
        signal,
      });
      if (response.status === 401) return; // logged out (apiFetch already handled it)
      if (response.status === 403 || response.status === 404) {
        const body = await response.json().catch(() => ({}));
        emit(connection, 'onError', body.error ?? 'Seanca nuk mund të ndiqet.');
        return;
      }
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      attempt = 0;
      connection.connected = true;
      emit(connection, 'onConnected');
      await readStream(response.body, (type, data) => {
        if (REPLAYED.includes(type)) connection.latest.set(type, data);
        emit(connection, 'onEvent', type, data);
      });
    } catch (err) {
      if (signal.aborted) return;
      console.warn('Live connection lost, reconnecting:', err?.message ?? err);
    }
    connection.connected = false;
    if (signal.aborted) return;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]));
    attempt += 1;
  }
}

/** Parses "event:" / "data:" frames separated by a blank line; comment lines (": ping") are ignored. */
async function readStream(body, onFrame) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let end;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let type = 'message';
      const data = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) type = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      if (data.length > 0) {
        try {
          onFrame(type, JSON.parse(data.join('\n')));
        } catch {
          // a broken frame is skipped
        }
      }
    }
  }
}
