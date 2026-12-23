import { InvalidInputError, UnauthenticatedError } from '../../common/errors/domain-errors.js';
import { ProximityService } from './ProximityService.js';

/** The program on the professor's laptop that broadcasts the room code: pairing it, and giving it the codes. */
export class LaptopHelperService {
  #sessions;
  #pairings;
  #roomCodes;
  #now;

  /**
   * @param {object} deps
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {import('./HelperPairingStore.js').HelperPairingStore} deps.pairings
   * @param {import('./RoomCodeStore.js').RoomCodeStore} deps.roomCodes the one ProximityService reads
   * @param {() => Date} [deps.now]
   */
  constructor({ sessions, pairings, roomCodes, now = () => new Date() }) {
    this.#sessions = sessions;
    this.#pairings = pairings;
    this.#roomCodes = roomCodes;
    this.#now = now;
  }

  /**
   * The code the professor types into the program.
   * @returns {Promise<{code: string, expiresAt: Date}>}
   * @throws NotFoundError, ForbiddenError, InvalidStateError
   */
  async offerPairing(sessionId, professorId) {
    ProximityService.assertUsesBluetooth(await this.#sessions.getOwnSession(sessionId, professorId));
    return this.#pairings.offer(sessionId, professorId);
  }

  /**
   * The code itself is the permission: whoever types it was shown it by the professor.
   * @param {string} code
   * @returns {Promise<{token: string, course: string | null, room: string | null}>}
   * @throws InvalidInputError (wrong or old code), InvalidStateError
   */
  async pair(code) {
    const pairing = this.#pairings.redeem(code);
    if (!pairing) throw new InvalidInputError('Kodi nuk vlen ose ka skaduar. Merrni një kod të ri te faqja e seancës.');
    const session = await this.#sessions.getOwnSession(pairing.sessionId, pairing.professorId);
    ProximityService.assertUsesBluetooth(session);
    return { token: pairing.token, course: session.courseCode ?? null, room: session.room?.name ?? null };
  }

  /**
   * What the laptop must broadcast now.
   * @param {string} token from pair()
   * @returns {Promise<{code: string, changesInMs: number}>} a duration, because the laptop's clock may be wrong
   * @throws UnauthenticatedError (not paired any more), InvalidStateError (the session is closed)
   */
  async getRoomCode(token) {
    const pairing = this.#pairings.find(token);
    if (!pairing) throw new UnauthenticatedError('Laptopi nuk është më i lidhur. Merrni një kod të ri te faqja e seancës.');
    ProximityService.assertUsesBluetooth(await this.#sessions.getOwnSession(pairing.sessionId, pairing.professorId));
    const { code, changesAt } = this.#roomCodes.current(pairing.sessionId);
    return { code, changesInMs: Math.max(0, changesAt - this.#now()) };
  }

  /**
   * For the session page.
   * @returns {Promise<{broadcasting: boolean, codeWaiting: boolean}>} codeWaiting: nobody has typed the code in yet
   */
  async getStatus(sessionId, professorId) {
    await this.#sessions.getOwnSession(sessionId, professorId);
    return { broadcasting: this.#roomCodes.isBroadcasting(sessionId), codeWaiting: this.#pairings.isWaiting(sessionId) };
  }
}
