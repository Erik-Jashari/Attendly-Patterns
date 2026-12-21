import { ScanRejectReason } from '@attendly/shared';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

/**
 * One phone per student, one student per phone (stops a friend scanning for you on their phone).
 *  - The first scan registers the device to the student.
 *  - A scan from another device is rejected (and flagged) until an admin resets the device.
 *  - A device already registered to another student is rejected and flagged.
 *
 * Runs last, so a device is only registered by a scan that passed every other check.
 * The device id lives in the browser's storage and can be cleared: this raises the cost of
 * cheating (the friend's own scans then fail), it does not make it impossible.
 */
export class DeviceBindingRule extends ScanRule {
  #repository;

  /**
   * @param {{findDeviceByStudent(id: string): Promise<{studentId: string, deviceHash: string} | null>,
   *          findDeviceByHash(hash: string): Promise<{studentId: string, deviceHash: string} | null>,
   *          registerDevice(studentId: string, hash: string): Promise<object | null>,
   *          touchDevice(studentId: string): Promise<void>}} repository
   */
  constructor(repository) {
    super();
    this.#repository = repository;
  }

  async check({ studentId, deviceHash }) {
    if (!deviceHash) throw new ScanRejectedError(ScanRejectReason.DEVICE_REQUIRED);

    let device = await this.#repository.findDeviceByStudent(studentId);
    if (!device) {
      await this.#assertNotOwnedByOther(deviceHash, studentId);
      if (await this.#repository.registerDevice(studentId, deviceHash)) return;
      // Lost a race (unique studentId or deviceHash): decide with what was saved instead.
      device = await this.#repository.findDeviceByStudent(studentId);
      if (!device) throw DeviceBindingRule.#shared();
    }
    if (device.deviceHash !== deviceHash) {
      await this.#assertNotOwnedByOther(deviceHash, studentId);
      throw new ScanRejectedError(ScanRejectReason.DEVICE_MISMATCH, { flagged: true });
    }
    await this.#repository.touchDevice(studentId);
  }

  async #assertNotOwnedByOther(deviceHash, studentId) {
    const owner = await this.#repository.findDeviceByHash(deviceHash);
    if (owner && owner.studentId !== studentId) throw DeviceBindingRule.#shared();
  }

  static #shared() {
    return new ScanRejectedError(ScanRejectReason.DEVICE_SHARED, { flagged: true });
  }
}
