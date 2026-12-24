import { AppPage, UserRole } from '@attendly/shared';
import { lazy, Suspense, useEffect, useState } from 'react';
import AdminAuditPage from './common/admin/AdminAuditPage.jsx';
import AdminCoursesPage from './common/admin/AdminCoursesPage.jsx';
import AdminDepartmentsPage from './common/admin/AdminDepartmentsPage.jsx';
import AdminGroupsPage from './common/admin/AdminGroupsPage.jsx';
import AdminLocationsPage from './common/admin/AdminLocationsPage.jsx';
import AdminRoomsPage from './common/admin/AdminRoomsPage.jsx';
import AdminSemestersPage from './common/admin/AdminSemestersPage.jsx';
import AdminUsersPage from './common/admin/AdminUsersPage.jsx';
import { logout, onAuthChange, refreshSession } from './common/auth.js';
import ChangePasswordPage from './common/ChangePasswordPage.jsx';
import LoginPage from './common/LoginPage.jsx';
import TwoFactorPanel from './common/TwoFactorPanel.jsx';
import NotificationBell from './common/notifications/NotificationBell.jsx';
import ScanPage from './modules/attendance/ScanPage.jsx';
import JustificationsInboxPage from './modules/justifications/JustificationsInboxPage.jsx';
import MyJustificationsPage from './modules/justifications/MyJustificationsPage.jsx';
import MyAttendancePage from './modules/reports/MyAttendancePage.jsx';
import AdminTimetablePage from './modules/sessions/AdminTimetablePage.jsx';
import ProfessorSessionPage from './modules/sessions/ProfessorSessionPage.jsx';
import SecuritySettingsPage from './modules/sessions/SecuritySettingsPage.jsx';

// The chart pages load on first use, so the scan page on a phone does not download the chart library.
const ReportsPage = lazy(() => import('./modules/reports/ReportsPage.jsx'));
const UniversityOverviewPage = lazy(() => import('./modules/reports/UniversityOverviewPage.jsx'));

/**
 * The user's role decides the pages; the first one opens after login. Pages with an `id`
 * (AppPage) can be opened from a notification (Notification.link).
 */
const PAGES = {
  [UserRole.STUDENT]: [
    { id: AppPage.SCAN, label: 'Skano', Page: ScanPage },
    { id: AppPage.MY_ATTENDANCE, label: 'Prezenca ime', Page: MyAttendancePage },
    { id: AppPage.JUSTIFICATIONS, label: 'Arsyetimet', Page: MyJustificationsPage },
  ],
  [UserRole.PROFESSOR]: [
    { id: AppPage.SESSIONS, label: 'Seancat', Page: ProfessorSessionPage },
    { id: AppPage.JUSTIFICATIONS, label: 'Arsyetimet', Page: JustificationsInboxPage },
    { id: AppPage.REPORTS, label: 'Raportet', Page: ReportsPage },
    { label: 'Rregullat e skanimit', Page: SecuritySettingsPage },
  ],
  [UserRole.ADMIN]: [
    { label: 'Universiteti', Page: UniversityOverviewPage },
    { label: 'Përdoruesit', Page: AdminUsersPage },
    { label: 'Lëndët', Page: AdminCoursesPage },
    { label: 'Orari', Page: AdminTimetablePage },
    { label: 'Semestrat', Page: AdminSemestersPage },
    { label: 'Lokacionet', Page: AdminLocationsPage },
    { label: 'Sallat', Page: AdminRoomsPage },
    { label: 'Departamentet', Page: AdminDepartmentsPage },
    { label: 'Grupet', Page: AdminGroupsPage },
    { label: 'Auditimi', Page: AdminAuditPage },
  ],
};

const ROLE_TEXT = {
  [UserRole.STUDENT]: 'Student',
  [UserRole.PROFESSOR]: 'Profesor',
  [UserRole.ADMIN]: 'Administrator',
};

function App() {
  // undefined = still checking the refresh cookie, null = logged out
  const [auth, setAuth] = useState(undefined);
  const [pageIndex, setPageIndex] = useState(0);
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthChange((next) => {
      setAuth(next);
      if (!next) setPageIndex(0);
    });
    refreshSession().then((restored) => {
      if (!restored) setAuth((current) => current ?? null);
    });
    return unsubscribe;
  }, []);

  const pages = PAGES[auth?.user.role] ?? [];
  const Page = pages[pageIndex]?.Page;
  const mustChangePassword = Boolean(auth?.user.mustChangePassword);

  /** Opens the page a notification points to (ignored if this role has no such page). */
  function openPage(id) {
    const index = pages.findIndex((page) => page.id === id);
    if (index < 0) return;
    setChangingPassword(false);
    setPageIndex(index);
  }

  function renderMain() {
    if (auth === undefined) return <p className="muted">Duke u ngarkuar…</p>;
    if (!auth) return <LoginPage />;
    if (mustChangePassword) return <ChangePasswordPage forced />;
    if (changingPassword) {
      return (
        <>
          <ChangePasswordPage onDone={() => setChangingPassword(false)} />
          <TwoFactorPanel />
        </>
      );
    }
    // key: a page opened again from a notification starts fresh (reloads its data).
    if (Page) {
      return (
        <Suspense fallback={<p className="muted">Duke u ngarkuar…</p>}>
          <Page key={pageIndex} />
        </Suspense>
      );
    }
    return <p>Nuk ka ende faqe për këtë rol.</p>;
  }

  return (
    <>
      <header className="app-header">
        <div className="app-header-inner">
          <div className="app-brand">
            <span className="app-brand-name">Attendly</span>
            <span className="app-brand-org">UBT · Prezenca digjitale</span>
          </div>
          {auth && (
            <div className="app-user">
              <span>
                {auth.user.firstName} {auth.user.lastName}
                <br />
                <span className="app-user-role">{ROLE_TEXT[auth.user.role] ?? auth.user.role}</span>
              </span>
              {!mustChangePassword && <NotificationBell key={auth.user.id} onOpen={openPage} />}
              {!mustChangePassword && (
                <button type="button" className="btn-secondary" onClick={() => setChangingPassword(true)}>
                  Siguria
                </button>
              )}
              <button type="button" onClick={logout}>
                Dil
              </button>
            </div>
          )}
        </div>
      </header>

      {auth && !mustChangePassword && pages.length > 1 && (
        <nav className="app-tabs" aria-label="Faqet">
          <div className="app-tabs-inner">
            {pages.map(({ label }, i) => (
              <button
                key={label}
                type="button"
                aria-current={!changingPassword && i === pageIndex ? 'page' : undefined}
                onClick={() => {
                  setChangingPassword(false);
                  setPageIndex(i);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}

      <main className="app-main">{renderMain()}</main>

      <footer className="app-footer">Attendly · Kolegji UBT · Dizajni i Sistemit të Softuerit 2026</footer>
    </>
  );
}

export default App;
