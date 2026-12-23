// When the surprise second check of a session runs, for the professor's page.
import { SECOND_CHECK_MINUTES } from '@attendly/shared';
import { useEffect, useState } from 'react';

/** The current time in milliseconds, updated every second (countdowns). */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * @param {string | null | undefined} secondCheckAt the session's secondCheckAt (ISO)
 * @param {number} now milliseconds
 * @returns {{phase: 'waiting' | 'running' | 'over', secondsLeft: number}}
 */
export function secondCheckPhase(secondCheckAt, now) {
  const start = secondCheckAt ? Date.parse(secondCheckAt) : Infinity;
  const end = start + SECOND_CHECK_MINUTES * 60_000;
  if (now < start) return { phase: 'waiting', secondsLeft: 0 };
  if (now > end) return { phase: 'over', secondsLeft: 0 };
  return { phase: 'running', secondsLeft: Math.ceil((end - now) / 1000) };
}

/** 125 → "2:05" */
export const formatCountdown = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
