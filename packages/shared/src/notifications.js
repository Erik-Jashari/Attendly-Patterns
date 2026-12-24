// notifications (shared area): constants shared by backend and frontend.

/** What a notification is about. The frontend may pick an icon or a page from it. */
export const NotificationType = Object.freeze({
  JUSTIFICATION_SUBMITTED: 'JUSTIFICATION_SUBMITTED',
  JUSTIFICATION_APPROVED: 'JUSTIFICATION_APPROVED',
  JUSTIFICATION_REJECTED: 'JUSTIFICATION_REJECTED',
  SESSION_CANCELLED: 'SESSION_CANCELLED',
  LESSON_MOVED: 'LESSON_MOVED',
  ABSENCE_LIMIT: 'ABSENCE_LIMIT',
  BANNED: 'BANNED',
  BAN_LIFTED: 'BAN_LIFTED',
});

/** App pages a notification can open (Notification.link). Each role's page list uses these ids. */
export const AppPage = Object.freeze({
  SCAN: 'scan',
  MY_ATTENDANCE: 'attendance',
  JUSTIFICATIONS: 'justifications',
  SESSIONS: 'sessions',
  REPORTS: 'reports',
});
