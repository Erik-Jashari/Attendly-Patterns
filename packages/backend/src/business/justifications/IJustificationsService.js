/* eslint-disable no-unused-vars */

/** Public interface of the justifications module (used by its controller). */
export class IJustificationsService {
  /**
   * The student excuses one of their absences.
   * @param {string} studentId the logged-in student
   * @param {{recordId: string, reason: string}} data
   * @param {{name: string, data: Uint8Array} | null} upload optional document
   */
  submit(studentId, data, upload) {
    throw new Error('Not implemented');
  }

  /** The student's absences, each with its deadline and justification (if any). */
  getMyAbsences(studentId) {
    throw new Error('Not implemented');
  }

  /**
   * 'PENDING' or 'DECIDED' justifications of the students whose home group the professor teaches in the course,
   * and those the professor decided.
   */
  getForProfessor(professorId, filter) {
    throw new Error('Not implemented');
  }

  /** Pending → APPROVED, and the absence becomes EXCUSED. */
  approve(justificationId, actor, comment) {
    throw new Error('Not implemented');
  }

  /** Pending → REJECTED. A comment is required. */
  reject(justificationId, actor, comment) {
    throw new Error('Not implemented');
  }

  /** The document, only for the student who submitted it and the professors who see it in getForProfessor. */
  getDocument(justificationId, user) {
    throw new Error('Not implemented');
  }

  /** @param {import('./JustificationObserver.js').JustificationObserver} observer */
  addObserver(observer) {
    throw new Error('Not implemented');
  }
}
