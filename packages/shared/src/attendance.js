// attendance module: constants shared by backend and frontend.

/** @typedef {'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED' | 'COVERED'} AttendanceStatusValue */

export const AttendanceStatus = Object.freeze({
  PRESENT: 'PRESENT',
  LATE: 'LATE',
  ABSENT: 'ABSENT',
  EXCUSED: 'EXCUSED',
  COVERED: 'COVERED', // missed, but followed with another group in the same week; not an absence
});

/** The statuses a professor may set by hand. EXCUSED only comes from an approved justification, COVERED from a visit. */
export const MANUAL_STATUSES = Object.freeze([
  AttendanceStatus.PRESENT,
  AttendanceStatus.LATE,
  AttendanceStatus.ABSENT,
]);

/** @typedef {'QR' | 'MANUAL' | 'SYSTEM'} AttendanceMethodValue */

/** How a record was made: QR scan, by hand by the professor, or by the system when the session closed. */
export const AttendanceMethod = Object.freeze({
  QR: 'QR',
  MANUAL: 'MANUAL',
  SYSTEM: 'SYSTEM',
});

/** @typedef {'PENDING' | 'CONFIRMED' | 'REJECTED'} ReviewStatusValue */

/**
 * The professor's decision on a scan with a high risk score (null = no review needed).
 * A PENDING scan counts as present; REJECTED makes the student ABSENT.
 */
export const ReviewStatus = Object.freeze({
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  REJECTED: 'REJECTED',
});

/** Why an accepted scan got risk points. Shown to the professor only, never to the student. */
export const RiskReason = Object.freeze({
  NEW_DEVICE: 'NEW_DEVICE',
  LATE_DEVICE: 'LATE_DEVICE',
  EARLIER_OUT_OF_RANGE: 'EARLIER_OUT_OF_RANGE',
  EARLIER_DEVICE_CONFLICT: 'EARLIER_DEVICE_CONFLICT',
  LOCATION_UNCERTAIN: 'LOCATION_UNCERTAIN',
  BLUETOOTH_OTHER_ROOM: 'BLUETOOTH_OTHER_ROOM',
});

export const RiskReasonLabels = Object.freeze({
  NEW_DEVICE: 'Skanimi i parë nga kjo pajisje',
  LATE_DEVICE: 'Pajisje e re, e regjistruar me vonesë',
  EARLIER_OUT_OF_RANGE: 'Më parë provoi jashtë lokacionit',
  EARLIER_DEVICE_CONFLICT: 'Më parë u provua nga një pajisje tjetër ose e huaj',
  LOCATION_UNCERTAIN: 'Larg lokacionit, me GPS të pasaktë',
  BLUETOOTH_OTHER_ROOM: 'Bluetooth: më afër laptopit të një klase tjetër',
});

/**
 * How near the professor's laptop a phone was, by Bluetooth. CLASSMATES = it did not hear the laptop, but is
 * connected to it through classmates' phones. NONE = no evidence, never "absent".
 */
export const ProximityLevel = Object.freeze({
  STRONG: 'STRONG',
  SOME: 'SOME',
  CLASSMATES: 'CLASSMATES',
  NONE: 'NONE',
});

/** For the professor. NONE has no text on purpose: it must not look like something against the student. */
export const ProximityLevelLabels = Object.freeze({
  STRONG: 'Bluetooth: afër laptopit',
  SOME: 'Bluetooth: në rrethinë',
  CLASSMATES: 'Bluetooth: pranë shokëve të klasës',
});

/** Scans may not come from further than this (meters) when the phone's GPS is less accurate. */
export const MAX_LOCATION_ACCURACY_METERS = 100;

/** At most this much (meters) of the phone's own GPS error counts as inside the location; beyond it, review. */
export const MAX_ACCURACY_BONUS_METERS = 25;

/**
 * The text a phone signs for one scan. Browser and server both build it here, so they cannot differ.
 * @param {{challenge?: string | null, token: string, location?: {latitude: number, longitude: number, accuracy: number} | null}} scan
 * @returns {string}
 */
export function scanPayload({ challenge = null, token, location }) {
  const position = location ? [location.latitude, location.longitude, location.accuracy] : null;
  return JSON.stringify(['attendly-scan-v1', challenge, token, position]);
}

/**
 * The text a phone signs when it reports the Bluetooth codes it heard, after its scan. Its first word differs
 * from scanPayload's, so a signature of one can never be used for the other.
 * @param {{challenge: string, sessionId: string, readings: {code: string, rssi: number}[]}} report
 * @returns {string}
 */
export function proximityPayload({ challenge, sessionId, readings }) {
  const heard = readings.map(({ code, rssi }) => [code, rssi]);
  return JSON.stringify(['attendly-proximity-v1', challenge, sessionId, heard]);
}

/**
 * The text a phone signs when it registers a passkey, so the passkey belongs to the phone that scans.
 * Browser and server both build it here.
 * @param {{id: string, response: {clientDataJSON: string}}} credential the browser's answer (it contains the server's challenge)
 * @returns {string}
 */
export function passkeyPayload({ id, response }) {
  return JSON.stringify(['attendly-passkey-v1', id, response.clientDataJSON]);
}

/** An exit scan counts this long after the student's last scan; an earlier one is only a repeated scan. */
export const CHECK_OUT_AFTER_MS = 60_000;

/**
 * How long the student stayed, counted from the start of the lesson at the earliest.
 * @param {{scannedAt?: string | Date | null, leftAt?: string | Date | null}} record
 * @param {string | Date} startTime of the session
 * @returns {number | null} whole minutes, or null without an exit scan (or for a record made by hand)
 */
export function minutesAttended({ scannedAt, leftAt }, startTime) {
  if (!scannedAt || !leftAt) return null;
  const from = Math.max(new Date(scannedAt).getTime(), new Date(startTime).getTime());
  return Math.max(0, Math.floor((new Date(leftAt).getTime() - from) / 60_000));
}

/** How many names Attendly picks for the professor to call at a time. */
export const SPOT_CHECK_SIZE = 3;

/** Days a student has to register a phone (from the semester start or their enrollment); later ones go to review. */
export const DEVICE_REGISTRATION_DAYS = 14;

/** Length of the reason for a ban. */
export const BAN_REASON_MIN = 3;
export const BAN_REASON_MAX = 300;

/** What a banned student sees when they scan. @param {{professor: string, reason: string}} ban */
export function banMessage({ professor, reason }) {
  return `Nuk mund të skanoni: jeni përjashtuar nga seancat e kësaj lënde me ${professor}. Arsyeja: ${reason}`;
}

export const ScanRejectReason = Object.freeze({
  INVALID_TOKEN: 'INVALID_TOKEN',
  NOT_ACTIVE: 'NOT_ACTIVE',
  NOT_ENROLLED: 'NOT_ENROLLED',
  BANNED: 'BANNED',
  ALREADY_SCANNED: 'ALREADY_SCANNED',
  LOCATION_REQUIRED: 'LOCATION_REQUIRED',
  LOCATION_INACCURATE: 'LOCATION_INACCURATE',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  DEVICE_REQUIRED: 'DEVICE_REQUIRED',
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  CHALLENGE_INVALID: 'CHALLENGE_INVALID',
  VERIFICATION_REQUIRED: 'VERIFICATION_REQUIRED',
  DEVICE_MISMATCH: 'DEVICE_MISMATCH',
  DEVICE_SHARED: 'DEVICE_SHARED',
  SCAN_CLOSED: 'SCAN_CLOSED',
});

/** What the student sees when a scan is refused. */
export const ScanRejectMessages = Object.freeze({
  INVALID_TOKEN: 'Kodi QR ka skaduar ose nuk vlen, skanoni përsëri.',
  NOT_ACTIVE: 'Llogaria juaj nuk është aktive.',
  NOT_ENROLLED: 'Nuk jeni i regjistruar në këtë lëndë.',
  BANNED: 'Jeni përjashtuar nga këto seanca.', // BanRule answers with banMessage() instead
  ALREADY_SCANNED: 'Prezenca juaj për këtë seancë është shënuar tashmë.',
  LOCATION_REQUIRED: 'Kjo lëndë kërkon vendndodhjen. Lejoni qasjen në vendndodhje dhe provoni përsëri.',
  LOCATION_INACCURATE:
    'Vendndodhja juaj nuk është mjaft e saktë. Ndizni GPS-in ose afrohuni te dritarja dhe provoni përsëri.',
  OUT_OF_RANGE: 'Nuk jeni në lokacionin e seancës.',
  DEVICE_REQUIRED: 'Pajisja nuk u identifikua. Rifreskoni faqen dhe provoni përsëri.',
  SIGNATURE_INVALID: 'Skanimi nuk u verifikua. Rifreskoni faqen dhe provoni përsëri.',
  CHALLENGE_INVALID: 'Skanimi zgjati shumë ose është dërguar tashmë. Skanoni përsëri.',
  VERIFICATION_REQUIRED:
    'Kjo seancë kërkon konfirmim me fytyrë, gjurmë ose PIN. Hapni kamerën përsëri dhe konfirmoni para skanimit.',
  DEVICE_MISMATCH:
    'Llogaria juaj është e lidhur me një pajisje tjetër. Kërkojini administratorit ta rivendosë pajisjen.',
  DEVICE_SHARED: 'Kjo pajisje është e regjistruar për një student tjetër.',
  SCAN_CLOSED: 'Skanimi për këtë seancë është mbyllur. Kërkojini profesorit t’ju shënojë.',
});

/** Short labels of the reasons, for the professor's list of flagged attempts. */
export const ScanRejectLabels = Object.freeze({
  INVALID_TOKEN: 'Kod i pavlefshëm',
  NOT_ACTIVE: 'Llogari joaktive',
  NOT_ENROLLED: 'I paregjistruar',
  BANNED: 'I përjashtuar',
  ALREADY_SCANNED: 'Skanim i dyfishtë',
  LOCATION_REQUIRED: 'Pa vendndodhje',
  LOCATION_INACCURATE: 'Vendndodhje e pasaktë',
  OUT_OF_RANGE: 'Jashtë lokacionit',
  DEVICE_REQUIRED: 'Pa pajisje',
  SIGNATURE_INVALID: 'Nënshkrim i pavlefshëm',
  CHALLENGE_INVALID: 'Skanim i skaduar ose i përsëritur',
  VERIFICATION_REQUIRED: 'Pa konfirmim me fytyrë, gjurmë ose PIN',
  DEVICE_MISMATCH: 'Pajisje tjetër',
  DEVICE_SHARED: 'Pajisje e një studenti tjetër',
  SCAN_CLOSED: 'Skanimi i mbyllur',
});
