import { EmailSender } from './EmailSender.js';

/** Development adapter: prints the email to the server console instead of sending it. */
export class ConsoleEmailSender extends EmailSender {
  async send({ to, subject, text }) {
    console.info(`\n[email] To: ${to}\n[email] Subject: ${subject}\n${text}\n`);
  }
}
