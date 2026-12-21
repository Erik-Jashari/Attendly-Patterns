import { LimitStatus, ReportFormat } from '@attendly/shared';
import { Buffer } from 'node:buffer';
import ExcelJS from 'exceljs';
import { ExportFile } from './ExportFile.js';
import { ReportExporter } from './ReportExporter.js';

/** Table columns: header text, width in characters, value of a StudentSummary. */
const COLUMNS = [
  { header: 'Nr. i studentit', width: 16, value: (s) => s.studentNumber },
  { header: 'Emri', width: 28, value: (s) => s.fullName },
  { header: 'Prezent', width: 10, value: (s) => s.present },
  { header: 'Vonë', width: 8, value: (s) => s.late },
  { header: 'Mungesa', width: 10, value: (s) => s.absent },
  { header: 'Arsyetuar', width: 11, value: (s) => s.excused },
  // A real number (0–1) with a % format, so Excel can sort, sum and chart it.
  { header: 'Përqindja', width: 12, value: (s) => (s.attendanceRate === null ? null : s.attendanceRate / 100) },
  { header: 'Mungesa të palejuara', width: 21, value: (s) => s.unexcusedAbsences },
  { header: 'Gjendja ndaj limitit', width: 20, value: (s) => LIMIT_TEXT[s.limitStatus] ?? s.limitStatus },
];
const RATE_COLUMN = 7; // 1-based index of 'Përqindja'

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

const HEADING_ROWS = 6; // title, course, period, rate, over limit, empty line

/**
 * Exports the report as an Excel workbook (FR-11, QA-6: the third format).
 * A new Strategy: it is registered in app.js and ReportsService was not changed for it.
 * Sheet "Raporti": a heading, then a table with frozen header, filters, % numbers and
 * coloured rows for students near or over the absence limit.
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
    sheet.getCell('C4').value = r.attendanceRate === null ? '-' : r.attendanceRate / 100;
    sheet.getCell('C4').numFmt = '0.0%';
    sheet.getCell('A5').value = 'Studentë mbi limitin:';
    sheet.getCell('C5').value = r.studentsOverLimit;
  }

  writeTable(sheet, r) {
    const headerRow = sheet.getRow(HEADING_ROWS + 1);
    headerRow.values = COLUMNS.map((c) => c.header);
    headerRow.font = { bold: true };
    headerRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
      cell.border = { bottom: { style: 'thin' } };
    });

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
}

/** @param {Date} d @returns {string} DD.MM.YYYY */
function formatDate(d) {
  return d.toISOString().slice(0, 10).split('-').reverse().join('.');
}
