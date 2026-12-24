// sessions module: constants shared by backend and frontend.

/** @typedef {'SCHEDULED' | 'OPEN' | 'CLOSED' | 'CANCELLED'} SessionStatusValue */

/**
 * States of a ClassSession: SCHEDULED → OPEN → CLOSED, or SCHEDULED → CANCELLED.
 * CLOSED and CANCELLED are final. The allowed moves are defined by the State classes
 * in backend/src/business/sessions (ScheduledState, OpenState, ClosedState, CancelledState).
 */
export const SessionStatus = Object.freeze({
  SCHEDULED: 'SCHEDULED',
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  CANCELLED: 'CANCELLED',
});

/** ISO weekdays used by the timetable: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = Object.freeze([
  { value: 1, label: 'E hënë' },
  { value: 2, label: 'E martë' },
  { value: 3, label: 'E mërkurë' },
  { value: 4, label: 'E enjte' },
  { value: 5, label: 'E premte' },
  { value: 6, label: 'E shtunë' },
  { value: 7, label: 'E diel' },
]);

/**
 * Live events of one session (Server-Sent Events, GET /api/sessions/:id/events).
 * Published by the sessions and attendance modules, relayed to the professor's open pages.
 *  - STATE        { status, endTime, secondCheckAt }  opened, closed, cancelled, extended, second check moved
 *  - TOKEN        { value, expiresAt, seconds }       a new QR code is valid for `seconds`
 *  - ATTENDANCE   { studentId?, status?, absences? }  a record was created or changed
 *  - FLAGGED      { studentId, reason }               a suspicious scan attempt
 *  - SECOND_CHECK { studentId }                       a student confirmed in the second check
 */
export const SessionEventType = Object.freeze({
  STATE: 'state',
  TOKEN: 'token',
  ATTENDANCE: 'attendance',
  FLAGGED: 'flagged',
  SECOND_CHECK: 'second-check',
});

// ---------- QR code format ----------

/**
 * What a session's QR code contains and what the scan page sends back.
 *  - one code:  the QR is the token, and the scan sends it as it is;
 *  - two codes: the QR is "<token>~2". The scan page also waits for the next code and sends
 *    "<first>~<second>", so a single forwarded photo is not enough.
 * "~" never occurs inside a token (base64url and ".").
 */
export const ScanCode = Object.freeze({
  /** @param {string} token @param {boolean} pair */
  toQr: (token, pair) => (pair ? `${token}~2` : token),
  /** @param {string} text what the camera read @returns {{token: string, pair: boolean}} */
  fromQr: (text) => (text.endsWith('~2') ? { token: text.slice(0, -2), pair: true } : { token: text, pair: false }),
  /** @param {string[]} tokens in the order they were read */
  join: (tokens) => tokens.join('~'),
  /** @param {unknown} value the token field of a scan @returns {string[]} */
  split: (value) => (typeof value === 'string' && value !== '' ? value.split('~') : []),
});

// ---------- security levels ----------

/** How strict a course's sessions are. The professor picks one and may change single settings. */
export const SecurityLevel = Object.freeze({
  RELAXED: 'RELAXED',
  STANDARD: 'STANDARD',
  STRICT: 'STRICT',
});

/** The level of a course whose professor has not chosen one. */
export const DEFAULT_SECURITY_LEVEL = SecurityLevel.STANDARD;

/** How long the surprise second check stays open. */
export const SECOND_CHECK_MINUTES = 3;

export const SECURITY_LEVELS = Object.freeze([
  {
    value: SecurityLevel.RELAXED,
    label: 'Relaksuar',
    description: 'Shfaqni QR-në dhe filloni mësimin. Një kod i vetëm, pa kontroll të vendndodhjes.',
  },
  {
    value: SecurityLevel.STANDARD,
    label: 'Standard',
    description: 'Për ju mbetet një klikim. Studentët skanojnë dy kode radhazi dhe duhet të jenë në lokacionin e sallës.',
  },
  {
    value: SecurityLevel.STRICT,
    label: 'Strikt',
    description:
      'Për lëndët ku prezenca ka peshë. Shton konfirmimin me fytyrë, gjurmë ose PIN, një kontroll të dytë befasues, numërimin e të pranishmëve dhe kontrollin me emra; skanimi mbyllet pas 20 minutash.',
  },
]);

const NOT_BUILT = 'Ende nuk është ndërtuar.';

/** The preset value of a switch for Relaxed, Standard and Strict. */
const levels = (relaxed, standard, strict) =>
  Object.freeze({ [SecurityLevel.RELAXED]: relaxed, [SecurityLevel.STANDARD]: standard, [SecurityLevel.STRICT]: strict });

const minutes = (...values) => values.map((value) => ({ value, label: `${value} min` }));

/**
 * Every setting of a security level, in the order of the "Advanced" list.
 *  - `presets` is the value each level gives it;
 *  - a setting without `options` is an on/off switch;
 *  - `unavailable` (on the setting or on one option) = that check is not built yet: it is shown greyed
 *    out with the reason and stays off (an option falls back to `fallback`). Whoever builds it removes
 *    `unavailable` and reads the value from session.security.
 */
export const SECURITY_SETTINGS = Object.freeze([
  {
    key: 'codeSeconds',
    label: 'Kodi ndërrohet çdo',
    help: 'Sa më shpesh, aq më vështirë ndahet me dikë tjetër. Telefonat e vjetër mund të provojnë dy herë.',
    options: [5, 10, 30].map((value) => ({ value, label: `${value} s` })),
    presets: levels(10, 5, 5),
  },
  {
    key: 'twoCodes',
    label: 'Dy kode radhazi',
    help: 'Studenti e mban kamerën pak më gjatë. Një foto e dërguar nuk mjafton.',
    presets: levels(false, true, true),
  },
  {
    key: 'scanMinutes',
    label: 'Skanimi mbetet i hapur',
    help: 'Pas kësaj kohe vetëm ju mund të shtoni një student.',
    options: [{ value: 0, label: 'Gjithë orën' }, ...minutes(10, 20, 30)],
    presets: levels(0, 0, 20),
  },
  {
    key: 'lateAfterMinutes',
    label: 'Shëno "vonë" pas',
    help: 'Kush skanon më vonë se kjo shënohet me vonesë.',
    options: [{ value: null, label: 'Si në lëndë' }, ...minutes(5, 10, 15, 20, 30)],
    presets: levels(null, null, 10),
  },
  {
    key: 'floatingWindow',
    label: 'Dritare lundruese e QR-së',
    help: 'Një QR i vogël mbi slajdet për ata që vijnë vonë (Chrome dhe Edge).',
    presets: levels(true, true, true),
  },
  {
    key: 'location',
    label: 'Vendndodhja',
    help: 'Telefoni duhet të jetë në lokacionin (kampusin) e sallës. Nuk kontrollohet kur lokacioni nuk ka pozicion GPS.',
    presets: levels(false, true, true),
  },
  {
    key: 'campusNetwork',
    label: 'Rrjeti i kampusit',
    help: 'Wi-Fi i kampusit vlen si provë shtesë. Të dhënat celulare nuk ndëshkohen.',
    presets: levels(false, true, true),
    unavailable: NOT_BUILT,
  },
  {
    key: 'bluetoothLaptop',
    label: 'Bluetooth nga laptopi juaj',
    help: 'Telefonat Android dëgjojnë një sinjal nga laptopi juaj. Kërkon programin ndihmës; kush nuk dëgjon asgjë, nuk ndëshkohet.',
    presets: levels(false, true, true),
  },
  {
    key: 'bluetoothPeers',
    label: 'Bluetooth mes studentëve',
    help: 'Telefonat Android afër e konfirmojnë njëri-tjetrin, edhe në rreshtat e fundit. Punon vetëm bashkë me Bluetooth nga laptopi juaj.',
    presets: levels(false, true, true),
  },
  {
    key: 'userVerification',
    label: 'Fytyra, gjurma ose PIN',
    help: 'Studenti konfirmon me zhbllokimin e telefonit. Attendly nuk e merr kurrë fytyrën apo gjurmën.',
    presets: levels(false, false, true),
  },
  {
    key: 'secondCheck',
    label: 'Kontrolli i dytë befasues',
    help: 'Në një moment të rastësishëm studentët skanojnë edhe një herë. Kap ata që skanojnë dhe ikin.',
    presets: levels(false, false, true),
  },
  {
    key: 'headcount',
    label: 'Numërimi i të pranishmëve',
    help: 'Shkruani sa veta shihni; Attendly ju paralajmëron kur ka më shumë të shënuar se njerëz.',
    presets: levels(false, false, true),
  },
  {
    key: 'spotCheck',
    label: 'Kontroll me emra',
    help: 'Attendly zgjedh disa emra që t’i thërrisni. Kush nuk përgjigjet, shënohet mungues me një klikim.',
    presets: levels(false, false, true),
  },
  {
    key: 'checkOut',
    label: 'Skanim në dalje',
    help: 'Studentët skanojnë edhe kur largohen, që të shihet sa qëndruan. Prezenca nuk ndryshon vetë.',
    presets: levels(false, false, false),
  },
  {
    key: 'unusualScans',
    label: 'Skanimet e pazakonta',
    help: 'Çfarë ndodh kur një skanim duket i dyshimtë.',
    options: [
      { value: 'SAVE', label: 'Vetëm ruaji' },
      { value: 'LIST', label: 'Ma shfaq listën' },
      { value: 'DECIDE', label: 'Vendos unë për secilin (së shpejti)', unavailable: NOT_BUILT, fallback: 'LIST' },
    ],
    presets: levels('SAVE', 'LIST', 'DECIDE'),
  },
]);

/** The event topic of a session, e.g. "session:abc". @param {string} sessionId */
export const sessionTopic = (sessionId) => `session:${sessionId}`;
