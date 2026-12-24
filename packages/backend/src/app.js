import express from 'express';
import helmet from 'helmet';
import { AdminAuditService } from './business/admin/AdminAuditService.js';
import { CampusAdminService } from './business/admin/CampusAdminService.js';
import { CourseAdminService } from './business/admin/CourseAdminService.js';
import { GroupEnrollmentService } from './business/admin/GroupEnrollmentService.js';
import { StructureAdminService } from './business/admin/StructureAdminService.js';
import { UserAdminService } from './business/admin/UserAdminService.js';
import { ActiveStudentRule } from './business/attendance/ActiveStudentRule.js';
import { AttendanceService } from './business/attendance/AttendanceService.js';
import { BanRule } from './business/attendance/BanRule.js';
import { BanService } from './business/attendance/BanService.js';
import { ChallengeRule } from './business/attendance/ChallengeRule.js';
import { AuditService } from './business/audit/AuditService.js';
import { AuthService } from './business/auth/AuthService.js';
import { ExternalLoginService } from './business/auth/ExternalLoginService.js';
import { MfaService } from './business/auth/MfaService.js';
import { TokenService } from './business/auth/TokenService.js';
import { TotpService } from './business/auth/TotpService.js';
import { DeviceBindingRule } from './business/attendance/DeviceBindingRule.js';
import { DuplicateScanRule } from './business/attendance/DuplicateScanRule.js';
import { EarlierAttemptsRule } from './business/attendance/EarlierAttemptsRule.js';
import { EnrollmentRule } from './business/attendance/EnrollmentRule.js';
import { GeofenceRule } from './business/attendance/GeofenceRule.js';
import { HelperPairingStore } from './business/attendance/HelperPairingStore.js';
import { LaptopHelperService } from './business/attendance/LaptopHelperService.js';
import { PasskeyService } from './business/attendance/PasskeyService.js';
import { ProximityService } from './business/attendance/ProximityService.js';
import { RoomCodeStore } from './business/attendance/RoomCodeStore.js';
import { ScanChallengeStore } from './business/attendance/ScanChallengeStore.js';
import { ScanLocationCleaner } from './business/attendance/ScanLocationCleaner.js';
import { SameWeekVisitPolicy } from './business/attendance/SameWeekVisitPolicy.js';
import { ScanValidator } from './business/attendance/ScanValidator.js';
import { SignatureRule } from './business/attendance/SignatureRule.js';
import { SpotCheckService } from './business/attendance/SpotCheckService.js';
import { UserVerificationRule } from './business/attendance/UserVerificationRule.js';
import { VisitService } from './business/attendance/VisitService.js';
import { AbsenceLimitWarner } from './business/reports/AbsenceLimitWarner.js';
import { CsvReportExporter } from './business/reports/CsvReportExporter.js';
import { HeadcountService } from './business/reports/HeadcountService.js';
import { PdfReportExporter } from './business/reports/PdfReportExporter.js';
import { ReportsService } from './business/reports/ReportsService.js';
import { XlsxReportExporter } from './business/reports/XlsxReportExporter.js';
import { QrTokenFactory } from './business/sessions/QrTokenFactory.js';
import { SessionScheduler } from './business/sessions/SessionScheduler.js';
import { SessionsService } from './business/sessions/SessionsService.js';
import { AuthGuard } from './common/auth/auth-guard.js';
import { env } from './common/config/env.js';
import { apiDocsRouter } from './common/http/api-docs.js';
import { errorHandler } from './common/http/error-handler.js';
import { EventHub } from './common/realtime/EventHub.js';
import { AdminCampusRepository } from './data/admin/AdminCampusRepository.js';
import { AdminCourseRepository } from './data/admin/AdminCourseRepository.js';
import { AdminStructureRepository } from './data/admin/AdminStructureRepository.js';
import { AdminUserRepository } from './data/admin/AdminUserRepository.js';
import { AttendanceRepository } from './data/attendance/AttendanceRepository.js';
import { BanRepository } from './data/attendance/BanRepository.js';
import { AuditRepository } from './data/audit/AuditRepository.js';
import { GoogleIdentityProvider } from './data/auth/GoogleIdentityProvider.js';
import { MicrosoftIdentityProvider } from './data/auth/MicrosoftIdentityProvider.js';
import { PasswordResetTokenRepository } from './data/auth/PasswordResetTokenRepository.js';
import { RefreshTokenRepository } from './data/auth/RefreshTokenRepository.js';
import { UserRepository } from './data/auth/UserRepository.js';
import { JustificationsService } from './business/justifications/JustificationsService.js';
import { NotificationObserver } from './business/justifications/NotificationObserver.js';
import { NotificationService } from './business/notifications/NotificationService.js';
import { JustificationsRepository } from './data/justifications/JustificationsRepository.js';
import { ConsoleEmailSender } from './data/notifications/ConsoleEmailSender.js';
import { NotificationsRepository } from './data/notifications/NotificationsRepository.js';
import { SmtpEmailSender } from './data/notifications/SmtpEmailSender.js';
import { JustificationsController } from './presentation/justifications/JustificationsController.js';
import { JustificationsRoutes } from './presentation/justifications/JustificationsRoutes.js';
import { NotificationsController } from './presentation/notifications/NotificationsController.js';
import { NotificationsRoutes } from './presentation/notifications/NotificationsRoutes.js';
import { AdminCampusController } from './presentation/admin/AdminCampusController.js';
import { AdminCoursesController } from './presentation/admin/AdminCoursesController.js';
import { AdminRoutes } from './presentation/admin/AdminRoutes.js';
import { AdminStructureController } from './presentation/admin/AdminStructureController.js';
import { AdminUsersController } from './presentation/admin/AdminUsersController.js';
import { HeadcountRepository } from './data/reports/HeadcountRepository.js';
import { ReportsRepository } from './data/reports/ReportsRepository.js';
import { SessionsRepository } from './data/sessions/SessionsRepository.js';
import { AttendanceController } from './presentation/attendance/AttendanceController.js';
import { AttendanceRoutes } from './presentation/attendance/AttendanceRoutes.js';
import { BanController } from './presentation/attendance/BanController.js';
import { BanRoutes } from './presentation/attendance/BanRoutes.js';
import { LaptopHelperController } from './presentation/attendance/LaptopHelperController.js';
import { LaptopHelperRoutes } from './presentation/attendance/LaptopHelperRoutes.js';
import { PasskeyController } from './presentation/attendance/PasskeyController.js';
import { ProximityController } from './presentation/attendance/ProximityController.js';
import { ProximityRoutes } from './presentation/attendance/ProximityRoutes.js';
import { SpotCheckController } from './presentation/attendance/SpotCheckController.js';
import { SpotCheckRoutes } from './presentation/attendance/SpotCheckRoutes.js';
import { AuthController } from './presentation/auth/AuthController.js';
import { AuthRoutes } from './presentation/auth/AuthRoutes.js';
import { HeadcountController } from './presentation/reports/HeadcountController.js';
import { ReportsController } from './presentation/reports/ReportsController.js';
import { ReportsRoutes } from './presentation/reports/ReportsRoutes.js';
import { SessionsController } from './presentation/sessions/SessionsController.js';
import { SessionsRoutes } from './presentation/sessions/SessionsRoutes.js';

export function createApp() {
  const app = express();
  // The Vite proxy (development) or nginx (Docker) forwards the requests: trust its X-Forwarded-For,
  // so req.ip is the real client (audit log, rate limits) and not the proxy (see TRUST_PROXY).
  app.set('trust proxy', env.trustProxy);
  app.use(helmet()); // security headers (no sniffing, no framing, HSTS, ...)
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  // Interactive API documentation (openapi.yaml).
  app.use('/api/docs', apiDocsRouter());

  // ---------- shared: audit log, live events, email, notifications ----------
  const audit = new AuditService(new AuditRepository());
  // Publish/subscribe for the live pages (SSE): sessions and attendance publish, open streams listen.
  const events = new EventHub();
  // Adapter: a real SMTP server when SMTP_HOST is set, otherwise emails are printed to the console.
  const emailSender = env.smtp ? new SmtpEmailSender(env.smtp) : new ConsoleEmailSender();
  const notificationService = new NotificationService({
    repository: new NotificationsRepository(),
    emailSender,
    publicUrl: env.publicUrl,
  });

  // ---------- shared: login ----------
  const users = new UserRepository();
  const authService = new AuthService({
    users,
    tokens: new TokenService(new RefreshTokenRepository(), audit),
    resetTokens: new PasswordResetTokenRepository(),
    audit,
    emailSender,
    publicUrl: env.publicUrl,
    mfaRequiredRoles: env.mfaRequiredRoles,
  });
  // 2FA with an authenticator app; the secrets are stored encrypted (key from MFA_ENCRYPTION_KEY or JWT_SECRET).
  const mfaService = new MfaService({
    users,
    auth: authService,
    totp: new TotpService(env.mfaEncryptionKey ?? env.jwtSecret),
    audit,
    requiredRoles: env.mfaRequiredRoles,
  });
  // Microsoft/Google login (Strategy): only the providers with keys in .env. None = password login only.
  const identityProviders = [];
  if (env.microsoft) identityProviders.push(new MicrosoftIdentityProvider(env.microsoft));
  if (env.google) identityProviders.push(new GoogleIdentityProvider(env.google));
  const externalLogin = new ExternalLoginService({ auth: authService, users, audit, providers: identityProviders });

  // ---------- sessions ----------
  const sessionsService = new SessionsService({
    repository: new SessionsRepository(),
    tokenFactory: new QrTokenFactory(env.qrSigningSecret), // signed QR values
    audit,
    events,
  });

  const attendanceRepository = new AttendanceRepository();
  const banRepository = new BanRepository();
  const scanChallenges = new ScanChallengeStore(); // issued by the service, used up by ChallengeRule
  const verifications = new ScanChallengeStore(120_000); // issued after a passkey check, used up by UserVerificationRule
  const passkeyService = new PasskeyService({ repository: attendanceRepository, verifications, publicUrl: env.publicUrl });
  const attendanceService = new AttendanceService({
    repository: attendanceRepository,
    sessions: sessionsService,
    challenges: scanChallenges,
    // Which missed session a visit to another group replaces: the same course, the same week.
    visits: new VisitService({ repository: attendanceRepository, policy: new SameWeekVisitPolicy() }),
    // The scan checks (Strategy), in order; the first that fails refuses the scan. A new check is one
    // more line here. DeviceBindingRule is last: only a scan that passed everything registers a device.
    validator: new ScanValidator([
      new ActiveStudentRule(attendanceRepository),
      new EnrollmentRule(attendanceRepository),
      new BanRule(banRepository),
      new DuplicateScanRule(attendanceRepository),
      new SignatureRule(),
      new ChallengeRule(scanChallenges),
      new EarlierAttemptsRule(attendanceRepository),
      new GeofenceRule(attendanceRepository),
      new UserVerificationRule(verifications),
      new DeviceBindingRule(attendanceRepository),
    ]),
    bans: banRepository, // no limit warning for sessions missed because of a ban
    audit,
    events,
  });
  // Without this registration no absences are created when a session closes.
  sessionsService.addSessionClosedListener(attendanceService);
  // Bluetooth evidence, reported by the phone after its scan.
  const roomCodes = new RoomCodeStore(); // broadcast by the laptop, recognised in the phones' reports
  const proximityService = new ProximityService({
    repository: attendanceRepository,
    sessions: sessionsService,
    challenges: scanChallenges,
    roomCodes,
    events,
  });
  const laptopHelper = new LaptopHelperService({ sessions: sessionsService, pairings: new HelperPairingStore(), roomCodes });
  // A professor bans a student from their own sessions of a course; BanRule refuses the scans.
  const banService = new BanService({ bans: banRepository, notifications: notificationService, audit });
  // Picks a few marked students for the professor to call by name.
  const spotCheck = new SpotCheckService({ repository: attendanceRepository, attendance: attendanceService, sessions: sessionsService, audit });
  // Observer: the enrolled students are told when a session is cancelled.
  sessionsService.addSessionCancelledListener(notificationService);
  // Observer: the professor and the students are told when a weekly lesson moves.
  sessionsService.addLessonMovedListener(notificationService);

  // ---------- shared: admin area ----------
  const adminCampusRepository = new AdminCampusRepository();
  const adminCourseRepository = new AdminCourseRepository();
  const structureRepository = new AdminStructureRepository();
  // Keeps enrollments equal to the courses of each student's home group.
  const groupEnrollments = new GroupEnrollmentService({ courses: adminCourseRepository });
  const userAdmin = new UserAdminService({
    users: new AdminUserRepository(),
    auth: authService,
    audit,
    attendance: attendanceService, // "reset device"
    mfa: mfaService, // "reset 2FA"
    structure: structureRepository, // home group, also by name in the CSV
    groupEnrollments,
  });
  const courseAdmin = new CourseAdminService({
    courses: adminCourseRepository,
    campus: adminCampusRepository,
    structure: structureRepository,
    groupEnrollments,
    audit,
  });
  const campusAdmin = new CampusAdminService({ campus: adminCampusRepository, sessions: sessionsService, audit });
  const structureAdmin = new StructureAdminService({ structure: structureRepository, campus: adminCampusRepository, audit });

  // reports only reads: attendance and sessions through their services (DDD 8.2 C4).
  const reportsRepository = new ReportsRepository();
  const reportsService = new ReportsService({
    repository: reportsRepository,
    attendance: attendanceService,
    sessions: sessionsService,
  });
  // Export formats (Strategy). A new format is one more line here, without changing ReportsService.
  reportsService.registerExporter(new CsvReportExporter());
  reportsService.registerExporter(new PdfReportExporter());
  reportsService.registerExporter(new XlsxReportExporter());
  // Observer: after new absences, students near or over the limit are warned (and professors on crossing).
  attendanceService.addAbsencesRecordedListener(
    new AbsenceLimitWarner({ reports: reportsService, notifications: notificationService }),
  );
  // The professor's count of the people in the room, compared with the marked students.
  const headcountService = new HeadcountService({
    repository: new HeadcountRepository(),
    attendance: attendanceService,
    sessions: sessionsService,
    audit,
  });

  // ---------- justifications ----------
  // Uses attendance (getRecord, getStudentRecords, markExcused) and sessions (getSession) through their services.
  const justificationsRepository = new JustificationsRepository();
  const justificationsService = new JustificationsService({
    repository: justificationsRepository,
    attendance: attendanceService,
    sessions: sessionsService,
    audit,
  });
  // Observer: professors hear about new justifications, students about the decision.
  justificationsService.addObserver(new NotificationObserver(notificationService));

  // Closes OPEN sessions at most 60 s after their endTime (and, at startup, those that ended while down).
  // Started after all listeners are registered, so even the first close reaches every observer.
  new SessionScheduler(sessionsService, 60_000).start();

  // Forgets the exact location and IP address of scans after 30 days (at startup, then every hour).
  new ScanLocationCleaner(attendanceRepository).start();

  // Module routes (presentation layer) are mounted here.
  app.use('/api/auth', AuthRoutes.create(new AuthController(authService, externalLogin, mfaService)));
  app.use(
    '/api/admin',
    AdminRoutes.create({
      users: new AdminUsersController(userAdmin),
      courses: new AdminCoursesController(courseAdmin),
      campus: new AdminCampusController(campusAdmin, new AdminAuditService(audit)),
      structure: new AdminStructureController(structureAdmin),
    }),
  );
  app.use('/api/sessions', SessionsRoutes.create(new SessionsController(sessionsService, events)));
  app.use(
    '/api/attendance',
    AttendanceRoutes.create(
      new AttendanceController(attendanceService, AuthGuard),
      AuthGuard,
      new PasskeyController(passkeyService, AuthGuard),
    ),
  );
  app.use('/api/attendance', ProximityRoutes.create(new ProximityController(proximityService, AuthGuard), AuthGuard));
  app.use('/api/attendance', LaptopHelperRoutes.create(new LaptopHelperController(laptopHelper, AuthGuard), AuthGuard));
  app.use('/api/attendance', SpotCheckRoutes.create(new SpotCheckController(spotCheck, AuthGuard), AuthGuard));
  app.use('/api/attendance', BanRoutes.create(new BanController(banService, AuthGuard), AuthGuard));
  app.use('/api/reports', ReportsRoutes.create(new ReportsController(reportsService), new HeadcountController(headcountService)));
  app.use('/api/justifications', JustificationsRoutes.create(new JustificationsController(justificationsService)));
  app.use('/api/notifications', NotificationsRoutes.create(new NotificationsController(notificationService)));

  app.use(errorHandler);
  return app;
}
