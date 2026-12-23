import { MAX_LOCATION_ACCURACY_METERS, ScanRejectReason } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

const EARTH_RADIUS_METERS = 6_371_000;

/**
 * The scan must come from inside the session's room, for courses with "require location".
 * Allowed distance = room radius + the phone's accuracy (at most 100 m): a phone that knows its
 * position only to ±40 m may be up to 40 m further away than the radius.
 *
 * Skipped when the course does not require location, or the room has no position set (nothing to
 * compare with). GPS can be spoofed: this raises the cost of cheating, it does not prevent it.
 */
export class GeofenceRule extends ScanRule {
  #repository;

  /** @param {{requiresLocation(courseId: string): Promise<boolean>}} repository */
  constructor(repository) {
    super();
    this.#repository = repository;
  }

  async check({ session, location }) {
    const room = session.room;
    if (room?.latitude == null || room?.longitude == null) return RiskSignal.NONE;
    if (!(await this.#repository.requiresLocation(session.courseId))) return RiskSignal.NONE;

    if (!location) throw new ScanRejectedError(ScanRejectReason.LOCATION_REQUIRED);
    if (!(location.accuracy <= MAX_LOCATION_ACCURACY_METERS)) {
      throw new ScanRejectedError(ScanRejectReason.LOCATION_INACCURATE);
    }
    const distanceMeters = Math.round(GeofenceRule.distanceMeters(location, room));
    if (distanceMeters > room.radiusMeters + location.accuracy) {
      throw new ScanRejectedError(ScanRejectReason.OUT_OF_RANGE, { flagged: true, details: { distanceMeters } });
    }
    return RiskSignal.NONE;
  }

  /**
   * Great-circle distance between two points (haversine formula).
   * @param {{latitude: number, longitude: number}} a
   * @param {{latitude: number, longitude: number}} b
   * @returns {number} meters
   */
  static distanceMeters(a, b) {
    const rad = (deg) => (deg * Math.PI) / 180;
    const dLat = rad(b.latitude - a.latitude);
    const dLon = rad(b.longitude - a.longitude);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
  }
}
