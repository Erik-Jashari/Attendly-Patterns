import { parse } from 'csv-parse/sync';
import { InvalidInputError } from '../../common/errors/domain-errors.js';

/**
 * A CSV file as rows of named fields. The first line holds the column names; each column may be
 * written in several ways (English or Albanian, any case), e.g. "email", "E-mail", "Email-i".
 */
export class CsvTable {
  static MAX_ROWS = 5000;

  /**
   * @param {string} text the file content
   * @param {Record<string, string[]>} columns field name → accepted header spellings
   * @returns {{line: number, values: Record<string, string>}[]} line = the line number in the file
   */
  static read(text, columns) {
    let records;
    try {
      records = parse(text, {
        bom: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
        delimiter: [',', ';'], // Excel in Albanian/European settings saves with ';'
      });
    } catch (err) {
      throw new InvalidInputError(`Skedari CSV nuk lexohet: ${err.message}`);
    }
    if (records.length < 2) throw new InvalidInputError('Skedari duhet të ketë rreshtin e titujve dhe së paku një rresht.');
    if (records.length - 1 > CsvTable.MAX_ROWS) {
      throw new InvalidInputError(`Më së shumti ${CsvTable.MAX_ROWS} rreshta për një importim.`);
    }

    const normalize = (header) => header.toLowerCase().replace(/[\s_\-.]/g, '');
    const headers = records[0].map(normalize);
    const indexOf = {};
    for (const [field, spellings] of Object.entries(columns)) {
      const index = headers.findIndex((header) => spellings.map(normalize).includes(header));
      if (index !== -1) indexOf[field] = index;
    }

    return records.slice(1).map((record, i) => ({
      line: i + 2,
      values: Object.fromEntries(Object.entries(indexOf).map(([field, index]) => [field, record[index] ?? ''])),
    }));
  }

  /** @returns {boolean} whether the column was found in the header */
  static has(rows, field) {
    return rows.length > 0 && field in rows[0].values;
  }
}
