import { InvalidInputError } from '../../common/errors/domain-errors.js';
import { CsvTable } from './CsvTable.js';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** How the column with the student number may be called. */
export const STUDENT_NUMBER_COLUMN = ['studentNumber', 'student number', 'id', 'nr. studentit', 'numri i studentit', 'nrstudentit'];

const COLUMNS = {
  firstName: ['firstName', 'first name', 'emri'],
  lastName: ['lastName', 'last name', 'mbiemri'],
  email: ['email', 'e-mail', 'email-i'],
  studentNumber: STUDENT_NUMBER_COLUMN,
  program: ['program', 'programi', 'drejtimi'],
  yearOfStudy: ['yearOfStudy', 'year', 'viti', 'viti i studimit'],
  group: ['group', 'grupi'],
  location: ['location', 'lokacioni'],
};

/**
 * Reads and checks a CSV of students (one row per student). It reports EVERY problem with its
 * line number, so the admin can fix the file in one go; nothing is saved here.
 * Required columns: emri, mbiemri, email, numri i studentit. Optional: grupi, lokacioni, programi, viti.
 * The group is returned by name: UserAdminService finds it.
 */
export class StudentCsvImporter {
  /**
   * @param {string} text
   * @returns {{students: {line: number, group: {name: string, location: string, year: number | null} | null, data: object}[], errors: {line: number, message: string}[]}}
   */
  read(text) {
    const rows = CsvTable.read(text, COLUMNS);
    const missing = ['firstName', 'lastName', 'email', 'studentNumber'].filter((field) => !CsvTable.has(rows, field));
    if (missing.length > 0) {
      throw new InvalidInputError(`Mungojnë kolonat: ${missing.map((f) => COLUMNS[f][0]).join(', ')}.`);
    }

    const students = [];
    const errors = [];
    const seenEmails = new Map();
    const seenNumbers = new Map();

    for (const { line, values } of rows) {
      const problems = [];
      const email = values.email.toLowerCase();
      const year = values.yearOfStudy ? Number(values.yearOfStudy) : null;

      if (!values.firstName || !values.lastName) problems.push('emri dhe mbiemri janë të detyrueshëm');
      if (!EMAIL_PATTERN.test(email)) problems.push(`email-i "${values.email}" nuk është i vlefshëm`);
      if (!values.studentNumber) problems.push('mungon numri i studentit');
      if (year !== null && !(Number.isInteger(year) && year >= 1 && year <= 6)) problems.push('viti duhet të jetë 1–6');
      if (seenEmails.has(email)) problems.push(`email-i përsëritet (rreshti ${seenEmails.get(email)})`);
      if (values.studentNumber && seenNumbers.has(values.studentNumber)) {
        problems.push(`numri i studentit përsëritet (rreshti ${seenNumbers.get(values.studentNumber)})`);
      }
      seenEmails.set(email, line);
      if (values.studentNumber) seenNumbers.set(values.studentNumber, line);

      if (problems.length > 0) {
        errors.push({ line, message: problems.join('; ') });
        continue;
      }
      students.push({
        line,
        group: values.group ? { name: values.group, location: values.location ?? '', year } : null,
        data: {
          firstName: values.firstName,
          lastName: values.lastName,
          email,
          studentNumber: values.studentNumber,
          program: values.program || null,
          yearOfStudy: year,
        },
      });
    }
    return { students, errors };
  }
}
