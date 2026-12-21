import nodemailer from 'nodemailer';
import { EmailSender } from './EmailSender.js';

/**
 * Adapter for a real SMTP server (e.g. the university's mail server or a mail service).
 * Used by app.js only when SMTP_HOST is set in .env; otherwise ConsoleEmailSender is used.
 */
export class SmtpEmailSender extends EmailSender {
  #transport;
  #from;

  /** @param {{host: string, port: number, secure: boolean, user: string | null, pass: string | null, from: string}} config */
  constructor({ host, port, secure, user, pass, from }) {
    super();
    this.#from = from;
    this.#transport = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined,
      pool: true, // one connection for many emails (e.g. every student of a cancelled session)
    });
  }

  async send({ to, subject, text }) {
    await this.#transport.sendMail({ from: this.#from, to, subject, text });
  }
}
