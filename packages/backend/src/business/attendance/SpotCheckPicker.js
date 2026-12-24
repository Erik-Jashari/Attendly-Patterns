import { AttendanceMethod, AttendanceStatus } from '@attendly/shared';

const THERE = [AttendanceStatus.PRESENT, AttendanceStatus.LATE];

/** Chooses whose names the professor calls: at random, but a scan with risk points is picked more often. */
export class SpotCheckPicker {
  #random;

  /** @param {() => number} [random] 0 (inclusive) to 1 (exclusive), replaceable in tests */
  constructor(random = Math.random) {
    this.#random = random;
  }

  /**
   * Only students who scanned, are still marked as there, have not left and have not answered yet. The professor
   * has already seen the ones marked by hand.
   * @template {{status: string, method: string, riskScore?: number, leftAt?: Date | null, calledAt?: Date | null}} R
   * @param {R[]} records
   * @param {number} size
   * @returns {R[]} at most `size`, each once
   */
  pick(records, size) {
    const left = records.filter(
      (r) => THERE.includes(r.status) && r.method === AttendanceMethod.QR && !r.leftAt && !r.calledAt,
    );
    const picked = [];
    while (picked.length < size && left.length > 0) picked.push(...left.splice(this.#draw(left), 1));
    return picked;
  }

  /** The index of one record; 10 risk points double its chance, 40 make it five times as likely. */
  #draw(records) {
    const weights = records.map(({ riskScore = 0 }) => 1 + riskScore / 10);
    let ticket = this.#random() * weights.reduce((sum, weight) => sum + weight, 0);
    const index = weights.findIndex((weight) => (ticket -= weight) < 0);
    return index === -1 ? records.length - 1 : index;
  }
}
