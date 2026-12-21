/* global process, console */
// Turns 2FA off for one account, for when no admin can log in any more (e.g. the only admin lost
// the phone). Usage: npm run mfa:reset -- admin@ubt-uni.net
// If the role must use 2FA, the next login shows the setup QR code again.
import { Database } from '../src/common/database/prisma.client.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error('Usage: npm run mfa:reset -- <email>');
  process.exit(1);
}

const db = Database.getClient();
const { count } = await db.user.updateMany({
  where: { email },
  data: { totpSecret: null, totpEnabled: false, totpLastStep: null },
});
await Database.disconnect();

if (count === 0) {
  console.error(`No account with the email ${email}.`);
  process.exit(1);
}
console.log(`2FA is off for ${email}.`);
