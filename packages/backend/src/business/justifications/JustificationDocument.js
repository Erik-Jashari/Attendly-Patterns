import { JUSTIFICATION_DOCUMENT } from '@attendly/shared';
import { InvalidInputError } from '../../common/errors/domain-errors.js';

/** The first bytes ("magic numbers") of each allowed file type, and the extension it gets. */
const SIGNATURES = Object.freeze([
  { type: 'application/pdf', extension: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { type: 'image/png', extension: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'image/jpeg', extension: 'jpg', bytes: [0xff, 0xd8, 0xff] },
]);

/**
 * The optional document of a justification (a doctor's note, a photo). Value object.
 * The type is decided by the file's content, never by its name or the browser's Content-Type,
 * so a renamed .exe or .html is refused. The name is cleaned and gets the extension of the real type.
 */
export class JustificationDocument {
  /**
   * @param {{name: string, data: Uint8Array}} upload
   * @returns {JustificationDocument}
   * @throws {InvalidInputError} empty, too large, or not a PDF/JPG/PNG
   */
  static fromUpload({ name, data }) {
    if (!data || data.length === 0) throw new InvalidInputError('Dokumenti është bosh.');
    if (data.length > JUSTIFICATION_DOCUMENT.maxBytes) {
      throw new InvalidInputError('Dokumenti duhet të jetë deri në 5 MB.');
    }
    const signature = JustificationDocument.detect(data);
    if (!signature) throw new InvalidInputError('Lejohen vetëm dokumente PDF, JPG ose PNG.');
    return new JustificationDocument(JustificationDocument.#cleanName(name, signature.extension), signature.type, data);
  }

  /** @returns {{type: string, extension: string} | null} the allowed type the bytes start with */
  static detect(data) {
    return SIGNATURES.find(({ bytes }) => bytes.every((byte, i) => data[i] === byte)) ?? null;
  }

  constructor(name, type, data) {
    this.name = name;
    this.type = type;
    this.data = data;
    Object.freeze(this);
  }

  static #cleanName(name, extension) {
    const base = String(name ?? '')
      .split(/[\\/]/)
      .pop()
      .replace(/\.[^.]*$/, '')
      .replace(/[^\p{L}\p{N} ._-]/gu, '')
      .trim()
      .slice(0, 100);
    return `${base || 'dokument'}.${extension}`;
  }
}
