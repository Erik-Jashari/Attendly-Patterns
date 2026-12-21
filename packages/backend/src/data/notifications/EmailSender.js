/**
 * Adapter (design pattern): the one interface the app uses to send an email. Each subclass adapts
 * one real way of sending (SMTP server, or the console in development), so the business layer
 * never depends on a mail library and the delivery method is chosen in app.js.
 */
export class EmailSender {
  /**
   * @param {{to: string, subject: string, text: string}} _message
   * @returns {Promise<void>}
   */
  async send(_message) {
    throw new Error('Not implemented');
  }
}
