import { AttendanceStatus, LimitStatus, ReportFormat } from '@attendly/shared';
import { Buffer } from 'node:buffer';
import ExcelJS from 'exceljs';
import { ExportFile } from './ExportFile.js';
import { ReportExporter } from './ReportExporter.js';

/** Table columns: header text, width in characters, value of a StudentSummary. */
const COLUMNS = [
  { header: 'Nr. i studentit', width: 16, value: (s) => s.studentNumber },
  { header: 'Emri', width: 28, value: (s) => s.fullName },
  { header: 'Grupi', width: 9, value: (s) => s.group?.name },
  { header: 'Drejtimi', width: 26, value: (s) => s.group?.direction },
  { header: 'Prezent', width: 10, value: (s) => s.present },
  { header: 'Vonë', width: 8, value: (s) => s.late },
  { header: 'Prej tyre me grup tjetër', width: 24, value: (s) => s.visits },
  { header: 'Mungesa', width: 10, value: (s) => s.absent },
  { header: 'Arsyetuar', width: 11, value: (s) => s.excused },
  // A real number (0–1) with a % format, so Excel can sort, sum and chart it.
  { header: 'Përqindja', width: 12, value: (s) => (s.attendanceRate === null ? null : s.attendanceRate / 100) },
  { header: 'Mungesa të palejuara', width: 21, value: (s) => s.unexcusedAbsences },
  { header: 'Gjendja ndaj limitit', width: 20, value: (s) => LIMIT_TEXT[s.limitStatus] ?? s.limitStatus },
];
const RATE_COLUMN = COLUMNS.findIndex((c) => c.header === 'Përqindja') + 1;

const STATUS_TEXT = {
  [AttendanceStatus.PRESENT]: 'Prezent',
  [AttendanceStatus.LATE]: 'Me vonesë',
  [AttendanceStatus.ABSENT]: 'Mungon',
  [AttendanceStatus.EXCUSED]: 'E arsyetuar',
  [AttendanceStatus.COVERED]: 'Me grup tjetër',
};

/** Columns of the session list: header text, width in characters, value of a SessionListRow. */
const LIST_COLUMNS = [
  { header: 'Data', width: 12, value: (r) => r.date }, // a real date, so Excel can sort and filter it
  { header: 'Ora', width: 8, value: (r) => formatTime(r.startTime) },
  { header: 'Lënda', width: 38, value: (r) => r.course },
  { header: 'Nr. i studentit', width: 16, value: (r) => r.studentNumber },
  { header: 'Studenti', width: 28, value: (r) => r.fullName },
  { header: 'Grupi i studentit', width: 18, value: (r) => r.group },
  { header: 'E ndoqi me grupin', width: 19, value: (r) => r.followedWith },
  { header: 'Profesori', width: 28, value: (r) => r.professor },
  { header: 'Statusi', width: 16, value: (r) => STATUS_TEXT[r.status] ?? r.status },
];

const LIMIT_TEXT = {
  [LimitStatus.OK]: 'Në rregull',
  [LimitStatus.WARNING]: 'Afër limitit',
  [LimitStatus.OVER_LIMIT]: 'Mbi limitin',
};

/** Row colours of students at risk (ARGB), the same meaning as on ReportsPage. */
const LIMIT_FILL = {
  [LimitStatus.WARNING]: 'FFFFF4CE',
  [LimitStatus.OVER_LIMIT]: 'FFFDE2E1',
};

const HEADING_ROWS = 7; // title, course, period, rate, over limit, groups, empty line
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };

/**
 * Exports the report as an Excel workbook (FR-11, QA-6: the third format).
 * A new Strategy: it is registered in app.js and ReportsService was not changed for it.
 * Sheet "Raporti": a heading, then a table with frozen header, filters, % numbers and
 * coloured rows for students near or over the absence limit.
 * Sheet "Sipas seancave": one row per student per session. Only here: in a PDF it would be dozens of pages,
 * and a CSV file holds one table.
 */
export class XlsxReportExporter extends ReportExporter {
  format() {
    return ReportFormat.XLSX;
  }

  /** @returns {Promise<ExportFile>} exceljs writes the file asynchronously */
  async export(report) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Attendly';
    workbook.created = report.generatedAt;
    const sheet = workbook.addWorksheet('Raporti', {
      views: [{ state: 'frozen', ySplit: HEADING_ROWS + 1 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    COLUMNS.forEach((c, i) => {
      sheet.getColumn(i + 1).width = c.width;
    });

    this.writeHeading(sheet, report);
    this.writeTable(sheet, report);
    if (report.sessionList) this.writeSessionList(workbook, report.sessionList);

    const content = await workbook.xlsx.writeBuffer();
    return new ExportFile({
      fileName: '',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: Buffer.from(content),
    });
  }

  writeHeading(sheet, r) {
    sheet.getCell('A1').value = 'Raporti i prezencës';
    sheet.getCell('A1').font = { bold: true, size: 14 };
    sheet.getCell('A2').value = `Lënda: ${r.courseCode} - ${r.courseName}`;
    sheet.getCell('A3').value = `Periudha: ${formatDate(r.periodFrom)} - ${formatDate(r.periodTo)}`;
    sheet.getCell('A4').value = 'Përqindja e prezencës:';
    // Column C is narrow: the values may flow into the empty cells next to them, so they start on the left.
    for (const cell of ['C4', 'C5']) sheet.getCell(cell).alignment = { horizontal: 'left' };
    sheet.getCell('C4').value = r.attendanceRate === null ? '-' : r.attendanceRate / 100;
    sheet.getCell('C4').numFmt = '0.0%';
    sheet.getCell('A5').value = 'Studentë mbi limitin:';
    sheet.getCell('C5').value = r.studentsOverLimit;
    if (r.groups.length > 0) {
      const rate = (g) => (g.attendanceRate === null ? '-' : `${g.attendanceRate}%`);
      sheet.getCell('A6').value = 'Sipas grupeve:';
      sheet.getCell('C6').value = r.groups.map((g) => `${g.name} ${rate(g)}`).join(', ');
    }
  }

  writeTable(sheet, r) {
    this.writeHeader(sheet.getRow(HEADING_ROWS + 1), COLUMNS);

    r.students.forEach((student, i) => {
      const row = sheet.getRow(HEADING_ROWS + 2 + i);
      row.values = COLUMNS.map((c) => c.value(student));
      row.getCell(RATE_COLUMN).numFmt = '0.0%';
      const fill = LIMIT_FILL[student.limitStatus];
      if (fill) {
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
        });
      }
    });

    if (r.students.length === 0) {
      sheet.getCell(`A${HEADING_ROWS + 2}`).value = 'Nuk ka studentë të regjistruar.';
      return;
    }
    sheet.autoFilter = {
      from: { row: HEADING_ROWS + 1, column: 1 },
      to: { row: HEADING_ROWS + 1 + r.students.length, column: COLUMNS.length },
    };
  }

  writeSessionList(workbook, rows) {
    const sheet = workbook.addWorksheet('Sipas seancave', {
      views: [{ state: 'frozen', ySplit: 1 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    LIST_COLUMNS.forEach((c, i) => {
      sheet.getColumn(i + 1).width = c.width;
    });
    sheet.getColumn(1).numFmt = 'dd.mm.yyyy';
    this.writeHeader(sheet.getRow(1), LIST_COLUMNS);
    if (rows.length === 0) {
      sheet.getCell('A2').value = 'Nuk ka seanca të mbyllura në këtë periudhë.';
      return;
    }
    sheet.addRows(rows.map((row) => LIST_COLUMNS.map((c) => c.value(row))));
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + rows.length, column: LIST_COLUMNS.length } };
  }

  writeHeader(row, columns) {
    row.values = columns.map((c) => c.header);
    row.font = { bold: true };
    row.eachCell((cell) => {
      cell.fill = HEADER_FILL;
      cell.border = { bottom: { style: 'thin' } };
    });
  }
}

/** @param {Date} d a moment @returns {string} HH:MM in server time, like the timetable */
function formatTime(d) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** @param {Date} d @returns {string} DD.MM.YYYY */
function formatDate(d) {
  return d.toISOString().slice(0, 10).split('-').reverse().join('.');
}
