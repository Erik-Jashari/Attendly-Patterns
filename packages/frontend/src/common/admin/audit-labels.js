// Albanian texts for the audit log (the codes come from the backend's AuditAction).

const ACTION_TEXT = {
  'auth.login': 'U kyç',
  'auth.login_failed': 'Kyçje e dështuar',
  'auth.account_locked': 'Llogaria u bllokua pas tentimeve të gabuara',
  'auth.logout': 'Doli nga sistemi',
  'auth.refresh_token_reused': 'Sesion i dyshimtë, përdoruesi u çkyç',
  'auth.password_changed': 'Ndryshoi fjalëkalimin',
  'auth.password_reset_requested': 'Kërkoi rivendosjen e fjalëkalimit',
  'auth.password_reset': 'Rivendosi fjalëkalimin me email',
  'auth.identity_linked': 'Lidhi llogarinë Microsoft/Google',
  'auth.external_login_rejected': 'Kyçje me Microsoft/Google e refuzuar',
  'auth.mfa_enabled': 'Aktivizoi verifikimin me dy hapa',
  'auth.mfa_disabled': 'Çaktivizoi verifikimin me dy hapa',

  'admin.user.create': 'Shtoi një përdorues',
  'admin.user.import': 'Importoi studentë nga CSV',
  'admin.user.update': 'Ndryshoi një përdorues',
  'admin.user.activate': 'Aktivizoi një përdorues',
  'admin.user.deactivate': 'Çaktivizoi një përdorues',
  'admin.user.reset_password': 'Vendosi fjalëkalim të përkohshëm',
  'admin.user.unlock': 'Zhbllokoi një përdorues',
  'admin.user.unlink_identity': 'Shkëputi një llogari Microsoft/Google',
  'admin.user.reset_device': 'Rivendosi pajisjen e një studenti',
  'admin.user.reset_mfa': 'Rivendosi 2FA të një përdoruesi',
  'admin.user.payment': 'Ndryshoi shënimin e pagesës me CSV',
  'admin.course.create': 'Shtoi një lëndë',
  'admin.course.update': 'Ndryshoi një lëndë',
  'admin.course.enroll': 'Regjistroi studentë në një lëndë',
  'admin.course.drop': 'Çregjistroi një student nga një lëndë',
  'admin.location.save': 'Ruajti një lokacion',
  'admin.location.delete': 'Fshiu një lokacion',
  'admin.room.save': 'Ruajti një sallë',
  'admin.room.delete': 'Fshiu një sallë',
  'admin.department.save': 'Ruajti një departament',
  'admin.department.delete': 'Fshiu një departament',
  'admin.study_year.save': 'Ruajti një vit studimi',
  'admin.study_year.delete': 'Fshiu një vit studimi',
  'admin.direction.save': 'Ruajti një drejtim',
  'admin.direction.delete': 'Fshiu një drejtim',
  'admin.group.save': 'Ruajti një grup',
  'admin.group.delete': 'Fshiu një grup',
  'admin.semester.save': 'Ruajti një semestër',
  'admin.semester.delete': 'Fshiu një semestër',

  'session.create': 'Krijoi një seancë të veçantë',
  'session.groups.add': 'Shtoi grupe në një seancë',
  'session.cancel': 'Anuloi një seancë',
  'session.extend': 'Zgjati një seancë',
  'session.timetable.save': 'Ruajti një orë në orar',
  'session.timetable.delete': 'Fshiu një orë nga orari',
  'session.timetable.move': 'Zhvendosi një orë të orarit',
  'session.timetable.generate': 'Përditësoi seancat e semestrit',
  'session.security.save': 'Ndryshoi rregullat e skanimit të një lënde',
  'session.second_check': 'Nisi kontrollin e dytë',
  'session.headcount': 'Numëroi të pranishmit në sallë',

  'attendance.mark': 'Shënoi prezencën me dorë',
  'attendance.change': 'Ndryshoi një prezencë',
  'attendance.review': 'Shqyrtoi një skanim',
  'attendance.spot_check': 'Thirri studentë me emër',
  'attendance.ban': 'Përjashtoi një student nga seancat',
  'attendance.ban_lift': 'Hoqi përjashtimin e një studenti',

  'justification.submit': 'Dërgoi një arsyetim',
  'justification.approve': 'Miratoi një arsyetim',
  'justification.reject': 'Refuzoi një arsyetim',
};

/** Entries an administrator should look at. */
const SUSPICIOUS = new Set([
  'auth.login_failed',
  'auth.account_locked',
  'auth.refresh_token_reused',
  'auth.external_login_rejected',
]);

/** @param {string} action an unknown code is shown as it is */
export const actionText = (action) => ACTION_TEXT[action] ?? action;

/** @param {string} action */
export const isSuspicious = (action) => SUSPICIOUS.has(action);
