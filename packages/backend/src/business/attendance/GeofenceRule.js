import {
  MAX_ACCURACY_BONUS_METERS,
  MAX_LOCATION_ACCURACY_METERS,
  RiskReason,
  ScanRejectReason,
} from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

const EARTH_RADIUS_METERS = 6_371_000;

/**
 * The scan must come from the location (campus) of the session's room, for courses with "require location" and for
 * sessions whose security level checks the location.
 * The phone reports its own accuracy, so it is trusted only a little:
 *  - up to radius + accuracy, at most 25 m of it: inside;
 *  - further, but within radius + the full accuracy (at most 100 m): risk points, the professor decides;
 *  - further than that: refused and flagged.
 *
 * Skipped when neither asks for location, or the location has no position set (nothing to compare
 * with). GPS can be spoofed: this raises the cost of cheating, it does not prevent it.
 */
export class GeofenceRule extends ScanRule {
  #repository;

  /** @param {{requiresLocation(courseId: string): Promise<boolean>}} repository */
  constructor(repository) {
    super();
    this.#repository = repository;
  }

  async check({ session, location }) {
    const campus = session.location;
    if (campus?.latitude == null || campus?.longitude == null) return RiskSignal.NONE;
    if (!session.security?.location && !(await this.#repository.requiresLocation(session.courseId))) {
      return RiskSignal.NONE;
    }

    if (!location) throw new ScanRejectedError(ScanRejectReason.LOCATION_REQUIRED);
    if (!(location.accuracy <= MAX_LOCATION_ACCURACY_METERS)) {
      throw new ScanRejectedError(ScanRejectReason.LOCATION_INACCURATE);
    }
    const distanceMeters = Math.round(GeofenceRule.distanceMeters(location, campus));
    if (distanceMeters > campus.radiusMeters + location.accuracy) {
      throw new ScanRejectedError(ScanRejectReason.OUT_OF_RANGE, { flagged: true, details: { distanceMeters } });
    }
    if (distanceMeters > campus.radiusMeters + Math.min(location.accuracy, MAX_ACCURACY_BONUS_METERS)) {
      return RiskSignal.of(RiskReason.LOCATION_UNCERTAIN, { distanceMeters });
    }
    return RiskSignal.clean({ distanceMeters });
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
