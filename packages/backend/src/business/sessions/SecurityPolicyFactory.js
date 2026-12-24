import { DEFAULT_SECURITY_LEVEL, SECURITY_SETTINGS, SecurityLevel } from '@attendly/shared';
import { InvalidInputError } from '../../common/errors/domain-errors.js';

/**
 * @typedef {object} SecurityPolicy the settings one session runs with. Besides `level` and `custom`
 *   there is one property per SECURITY_SETTINGS key; checks that are not built yet are off.
 * @property {'RELAXED' | 'STANDARD' | 'STRICT'} level
 * @property {boolean} custom true when a single setting differs from the level
 * @property {number} codeSeconds how often the QR code changes
 * @property {boolean} twoCodes a scan needs two codes in a row
 * @property {number} scanMinutes 0 = scanning stays open for the whole class
 * @property {number} lateAfterMinutes
 * @property {boolean} floatingWindow
 * @property {boolean} location
 * @property {boolean} bluetoothLaptop the professor's laptop broadcasts a room code
 * @property {boolean} bluetoothPeers classmates' phones confirm each other; needs bluetoothLaptop
 * @property {boolean} secondCheck
 * @property {boolean} headcount
 * @property {boolean} spotCheck the professor calls a few names picked by Attendly
 * @property {boolean} checkOut a marked student's later scan is their exit
 * @property {'SAVE' | 'LIST'} unusualScans
 */

/**
 * Factory (design pattern): the only place that turns a course's choice (a level plus changed
 * settings) into the settings a session runs with, and that decides what a professor may change.
 */
export class SecurityPolicyFactory {
  /**
   * @param {{level?: string, overrides?: object}} choice the professor's choice; empty = default level
   * @param {object} course
   * @param {number} course.lateAfterMinutes used when the setting says "as the course says"
   * @param {boolean} [course.requireLocation] the admin's rule: location cannot be switched off
   * @returns {SecurityPolicy} frozen
   */
  create({ level = DEFAULT_SECURITY_LEVEL, overrides = {} }, { lateAfterMinutes, requireLocation = false }) {
    const policy = { level, custom: false };
    for (const setting of SECURITY_SETTINGS) {
      const preset = setting.presets[level];
      const chosen = Object.hasOwn(overrides, setting.key) ? overrides[setting.key] : preset;
      if (chosen !== preset) policy.custom = true;
      policy[setting.key] = SecurityPolicyFactory.#effective(setting, chosen);
    }
    policy.lateAfterMinutes ??= lateAfterMinutes;
    if (requireLocation) policy.location = true;
    return Object.freeze(policy);
  }

  /**
   * The changes a professor saves: only settings that are built, with allowed values. A value equal
   * to the level's own is dropped, so "Custom" means that something really differs.
   * @param {string} level
   * @param {object} [overrides]
   * @returns {object}
   * @throws InvalidInputError
   */
  cleanOverrides(level, overrides = {}) {
    if (!Object.values(SecurityLevel).includes(level)) throw new InvalidInputError('Niveli nuk ekziston.');
    const clean = {};
    for (const [key, value] of Object.entries(overrides)) {
      const setting = SECURITY_SETTINGS.find((s) => s.key === key);
      if (!setting) throw new InvalidInputError(`Cilësimi "${key}" nuk ekziston.`);
      if (value === setting.presets[level]) continue;
      if (setting.unavailable) throw new InvalidInputError(`${setting.label}: ${setting.unavailable}`);
      const allowed = setting.options ? setting.options.filter((o) => !o.unavailable).map((o) => o.value) : [true, false];
      if (!allowed.includes(value)) throw new InvalidInputError(`${setting.label}: vlera nuk lejohet.`);
      clean[key] = value;
    }
    return clean;
  }

  /** A check that is not built yet stays off (or falls back to the nearest built option). */
  static #effective(setting, value) {
    if (setting.unavailable) return false;
    const option = setting.options?.find((o) => o.value === value);
    return option?.unavailable ? option.fallback : value;
  }
}
