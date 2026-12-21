import { InvalidInputError } from '../../common/errors/domain-errors.js';

/** The rules every new password must follow (change, reset, or set by an admin). */
export class PasswordPolicy {
  static MIN_LENGTH = 10;
  static MAX_LENGTH = 128; // bcrypt only reads 72 bytes; the limit also stops huge inputs

  static #COMMON = new Set(['1234567890', '0123456789', 'qwertyuiop', 'password12', 'password123', 'fjalekalimi']);

  /**
   * @param {string} password
   * @param {{email: string}} user
   * @throws {InvalidInputError} with the reason, shown to the user
   */
  check(password, { email }) {
    if (typeof password !== 'string' || password.length < PasswordPolicy.MIN_LENGTH) {
      throw new InvalidInputError(`Fjalëkalimi duhet të ketë së paku ${PasswordPolicy.MIN_LENGTH} karaktere.`);
    }
    if (password.length > PasswordPolicy.MAX_LENGTH) {
      throw new InvalidInputError(`Fjalëkalimi mund të ketë më së shumti ${PasswordPolicy.MAX_LENGTH} karaktere.`);
    }
    const lower = password.toLowerCase();
    const name = email.split('@')[0].toLowerCase();
    if (PasswordPolicy.#COMMON.has(lower) || (name.length >= 4 && lower.includes(name))) {
      throw new InvalidInputError('Fjalëkalimi është shumë i lehtë për t’u gjetur. Zgjidhni një tjetër.');
    }
  }
}
