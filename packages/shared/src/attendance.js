// attendance module: constants shared by backend and frontend.

/** @typedef {'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED'} AttendanceStatusValue */

export const AttendanceStatus = Object.freeze({
  PRESENT: 'PRESENT',
  LATE: 'LATE',
  ABSENT: 'ABSENT',
  EXCUSED: 'EXCUSED',
});

/** The statuses a professor may set by hand. EXCUSED only comes from an approved justification. */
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

/** Scans may not come from further than this (meters) when the phone's GPS is less accurate. */
export const MAX_LOCATION_ACCURACY_METERS = 100;

export const ScanRejectReason = Object.freeze({
  INVALID_TOKEN: 'INVALID_TOKEN',
  NOT_ACTIVE: 'NOT_ACTIVE',
  NOT_ENROLLED: 'NOT_ENROLLED',
  ALREADY_SCANNED: 'ALREADY_SCANNED',
  LOCATION_REQUIRED: 'LOCATION_REQUIRED',
  LOCATION_INACCURATE: 'LOCATION_INACCURATE',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  DEVICE_REQUIRED: 'DEVICE_REQUIRED',
  DEVICE_MISMATCH: 'DEVICE_MISMATCH',
  DEVICE_SHARED: 'DEVICE_SHARED',
  SCAN_CLOSED: 'SCAN_CLOSED',
});

/** What the student sees when a scan is refused. */
export const ScanRejectMessages = Object.freeze({
  INVALID_TOKEN: 'Kodi QR ka skaduar ose nuk vlen, skanoni përsëri.',
  NOT_ACTIVE: 'Llogaria juaj nuk është aktive.',
  NOT_ENROLLED: 'Nuk jeni i regjistruar në këtë lëndë.',
  ALREADY_SCANNED: 'Prezenca juaj për këtë seancë është shënuar tashmë.',
  LOCATION_REQUIRED: 'Kjo lëndë kërkon vendndodhjen. Lejoni qasjen në vendndodhje dhe provoni përsëri.',
  LOCATION_INACCURATE:
    'Vendndodhja juaj nuk është mjaft e saktë. Ndizni GPS-in ose afrohuni te dritarja dhe provoni përsëri.',
  OUT_OF_RANGE: 'Nuk jeni brenda sallës së seancës.',
  DEVICE_REQUIRED: 'Pajisja nuk u identifikua. Rifreskoni faqen dhe provoni përsëri.',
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
  ALREADY_SCANNED: 'Skanim i dyfishtë',
  LOCATION_REQUIRED: 'Pa vendndodhje',
  LOCATION_INACCURATE: 'Vendndodhje e pasaktë',
  OUT_OF_RANGE: 'Jashtë sallës',
  DEVICE_REQUIRED: 'Pa pajisje',
  DEVICE_MISMATCH: 'Pajisje tjetër',
  DEVICE_SHARED: 'Pajisje e një studenti tjetër',
  SCAN_CLOSED: 'Skanimi i mbyllur',
});
