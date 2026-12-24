// Constants and data shapes shared between backend and frontend.
// Each module exports its own constants / JSDoc typedefs from its file in this folder.

/** @typedef {'STUDENT' | 'PROFESSOR' | 'ADMIN'} UserRoleValue */

export const UserRole = Object.freeze({
  STUDENT: 'STUDENT',
  PROFESSOR: 'PROFESSOR',
  ADMIN: 'ADMIN',
});

export * from './attendance.js';
export * from './reports.js';
export * from './sessions.js';
export * from './justifications.js';
export * from './notifications.js';
export * from './staff.js';
