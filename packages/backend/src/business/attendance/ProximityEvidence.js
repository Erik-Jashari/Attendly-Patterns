import { ProximityLevel } from '@attendly/shared';

/** What a phone's Bluetooth readings say about where it was. Evidence only: it never refuses a student. */
export class ProximityEvidence {
  /** One message can be a lucky reflection; the median needs at least this many. */
  static MIN_READINGS = 2;
  /** Medians in dBm, from the house tests in docs/plan.md. Measure a real classroom before trusting them. */
  static STRONG_DBM = -75;
  static WEAK_DBM = -85;
  /** Another class's laptop must be this much louder than the student's own. */
  static OTHER_ROOM_DB = 10;

  /**
   * @param {object} data
   * @param {string} data.sessionId the session the student scanned in
   * @param {{code: string, rssi: number}[]} data.readings every message the phone heard
   * @param {(code: string) => string | null} data.sessionOf whose code it is; null = not a valid one
   * @param {boolean} data.ownBroadcasting without it, hearing only another class proves nothing
   */
  static from({ sessionId, readings, sessionOf, ownBroadcasting }) {
    const signals = new Map();
    for (const { code, rssi } of readings) {
      const heard = sessionOf(code);
      if (heard) signals.set(heard, [...(signals.get(heard) ?? []), rssi]);
    }
    let own = null;
    let other = -Infinity;
    for (const [heard, values] of signals) {
      if (values.length < ProximityEvidence.MIN_READINGS) continue;
      const signal = median(values);
      if (heard === sessionId) own = signal;
      else other = Math.max(other, signal);
    }
    const otherRoom =
      ownBroadcasting &&
      other >= ProximityEvidence.WEAK_DBM &&
      other >= (own ?? -Infinity) + ProximityEvidence.OTHER_ROOM_DB;
    return new ProximityEvidence(own, otherRoom);
  }

  /** Use ProximityEvidence.from. */
  constructor(signalDbm, otherRoom) {
    this.signalDbm = signalDbm;
    this.otherRoom = otherRoom;
    this.level = ProximityEvidence.#level(signalDbm);
    Object.freeze(this);
  }

  /** @param {ProximityEvidence | undefined} other */
  isStrongerThan(other) {
    return !other || (this.signalDbm ?? -Infinity) > (other.signalDbm ?? -Infinity);
  }

  static #level(signalDbm) {
    if (signalDbm === null || signalDbm < ProximityEvidence.WEAK_DBM) return ProximityLevel.NONE;
    return signalDbm >= ProximityEvidence.STRONG_DBM ? ProximityLevel.STRONG : ProximityLevel.SOME;
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
