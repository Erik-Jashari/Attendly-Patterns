import { useCallback, useEffect, useRef, useState } from 'react';
import { formatWhen, getNotifications, markAllRead, markRead, setEmailNotifications } from './notifications-api.js';
import './notifications.css';

const POLL_MS = 30_000;

/**
 * The bell in the header: unread count, the latest notifications, "mark all as read" and the
 * email preference. Clicking a notification marks it read and opens its page (`onOpen(link)`).
 */
export default function NotificationBell({ onOpen }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const rootRef = useRef(null);

  const load = useCallback(async () => {
    try {
      setData(await getNotifications());
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const next = await getNotifications();
        if (!cancelled) setData(next);
      } catch {
        // Shown when the panel is opened (load() sets the error).
      }
    }
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // Close on a click outside or Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => rootRef.current && !rootRef.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function run(action) {
    try {
      await action();
    } catch (err) {
      setError(err.message);
    }
    await load();
  }

  function handleOpenItem(item) {
    setOpen(false);
    run(async () => {
      if (!item.readAt) await markRead(item.id);
    });
    if (item.link) onOpen?.(item.link);
  }

  const unread = data?.unread ?? 0;

  return (
    <div className="nb" ref={rootRef}>
      <button
        type="button"
        className="nb-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread ? `Njoftimet, ${unread} të palexuara` : 'Njoftimet'}
        onClick={() => {
          setOpen(!open);
          if (!open) load();
        }}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && <span className="nb-count">{unread > 99 ? '99+' : unread}</span>}
      </button>

      {open && (
        <div className="nb-panel" role="dialog" aria-label="Njoftimet">
          <div className="nb-head">
            <strong>Njoftimet</strong>
            {unread > 0 && (
              <button type="button" className="nb-link" onClick={() => run(markAllRead)}>
                Shëno të gjitha si të lexuara
              </button>
            )}
          </div>
          {error && <p className="alert alert-error nb-error">{error}</p>}
          {data?.items.length === 0 && <p className="muted nb-empty">Nuk keni njoftime.</p>}
          <ul className="nb-list">
            {data?.items.map((item) => (
              <li key={item.id}>
                <button type="button" className={`nb-item${item.readAt ? '' : ' nb-unread'}`} onClick={() => handleOpenItem(item)}>
                  <span className="nb-title">{item.title}</span>
                  <span className="nb-body">{item.body}</span>
                  <span className="nb-when">{formatWhen(item.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
          {data && (
            <label className="nb-pref">
              <input
                type="checkbox"
                checked={data.emailNotifications}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  run(() => setEmailNotifications(enabled));
                }}
              />
              Më dërgo njoftimet edhe me email
            </label>
          )}
        </div>
      )}
    </div>
  );
}
