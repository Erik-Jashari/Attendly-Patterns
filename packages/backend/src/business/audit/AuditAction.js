/**
 * The names of the audited actions, grouped by area ("<area>.<what>"). The audit log viewer
 * filters by prefix, e.g. "auth." for everything about logins.
 */
export const AuditAction = Object.freeze({
  LOGIN: 'auth.login',
  LOGIN_FAILED: 'auth.login_failed',
  ACCOUNT_LOCKED: 'auth.account_locked',
  LOGOUT: 'auth.logout',
  REFRESH_TOKEN_REUSED: 'auth.refresh_token_reused',
  PASSWORD_CHANGED: 'auth.password_changed',
  PASSWORD_RESET_REQUESTED: 'auth.password_reset_requested',
  PASSWORD_RESET: 'auth.password_reset',
  IDENTITY_LINKED: 'auth.identity_linked',
  EXTERNAL_LOGIN_REJECTED: 'auth.external_login_rejected',
  MFA_ENABLED: 'auth.mfa_enabled',
  MFA_DISABLED: 'auth.mfa_disabled',

  USER_CREATED: 'admin.user.create',
  USERS_IMPORTED: 'admin.user.import',
  USER_UPDATED: 'admin.user.update',
  USER_ACTIVATED: 'admin.user.activate',
  USER_DEACTIVATED: 'admin.user.deactivate',
  USER_PASSWORD_RESET: 'admin.user.reset_password',
  USER_UNLOCKED: 'admin.user.unlock',
  USER_IDENTITY_UNLINKED: 'admin.user.unlink_identity',
  USER_DEVICE_RESET: 'admin.user.reset_device',
  USER_MFA_RESET: 'admin.user.reset_mfa',
  COURSE_CREATED: 'admin.course.create',
  COURSE_UPDATED: 'admin.course.update',
  STUDENTS_ENROLLED: 'admin.course.enroll',
  STUDENT_DROPPED: 'admin.course.drop',
  ROOM_SAVED: 'admin.room.save',
  ROOM_DELETED: 'admin.room.delete',
  SEMESTER_SAVED: 'admin.semester.save',
  SEMESTER_DELETED: 'admin.semester.delete',

  SESSION_CREATED: 'session.create',
  SESSION_CANCELLED: 'session.cancel',
  SESSION_EXTENDED: 'session.extend',
  TIMETABLE_SLOT_SAVED: 'session.timetable.save',
  TIMETABLE_SLOT_DELETED: 'session.timetable.delete',
  TIMETABLE_GENERATED: 'session.timetable.generate',
  SECURITY_SAVED: 'session.security.save',
  SECOND_CHECK_STARTED: 'session.second_check',

  ATTENDANCE_MARKED: 'attendance.mark',
  ATTENDANCE_CHANGED: 'attendance.change',
  ATTENDANCE_REVIEWED: 'attendance.review',

  JUSTIFICATION_SUBMITTED: 'justification.submit',
  JUSTIFICATION_APPROVED: 'justification.approve',
  JUSTIFICATION_REJECTED: 'justification.reject',
});
