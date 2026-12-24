// Professors and assistants: constants and texts shared by backend and frontend.

/** What a user with the role PROFESSOR is called. Both have the same permissions, so never check it for access. */
export const StaffType = Object.freeze({ PROFESSOR: 'PROFESSOR', ASSISTANT: 'ASSISTANT' });

export const StaffTypeLabels = Object.freeze({ PROFESSOR: 'Profesor', ASSISTANT: 'Asistent' });

const ROLE_LABELS = Object.freeze({ STUDENT: 'Student', PROFESSOR: 'Profesor', ADMIN: 'Administrator' });

/** @param {{role: string, staffType?: string}} user @returns {string} e.g. "Student", or "Asistent" for an assistant */
export function roleText({ role, staffType }) {
  return role === 'PROFESSOR' && staffType === StaffType.ASSISTANT ? StaffTypeLabels.ASSISTANT : (ROLE_LABELS[role] ?? role);
}

/**
 * @param {{title?: string | null, firstName: string, lastName: string, staffType?: string}} professor
 * @returns {string} e.g. "Prof. Dr. Arta Krasniqi", or "Arta Krasniqi (asistent)" for an assistant
 */
export function professorName({ title, firstName, lastName, staffType }) {
  const name = [title, firstName, lastName].filter(Boolean).join(' ');
  return staffType === StaffType.ASSISTANT ? `${name} (asistent)` : name;
}
