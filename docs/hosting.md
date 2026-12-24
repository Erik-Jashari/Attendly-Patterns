# Hosting Attendly for the demo

The app runs in Docker on Albion's laptop. Tailscale Funnel gives it a public HTTPS address: **https://attendly.tail50e101.ts.net**. Visitors need nothing installed.

Commands are for Git Bash, from the root of the repository. If `tailscale` is not found, use `"/c/Program Files/Tailscale/tailscale.exe"`.

## Rules

- **Never run the seed while the site is public.** It brings back the password from the README and turns off the admin's 2FA. Follow "Reset the demo data".
- **Do not rename the laptop in Tailscale.** The phones' keys and passkeys belong to the address, so every phone would need "Rivendos pajisjen".
- **Do not change `JWT_SECRET`** without `MFA_ENCRYPTION_KEY` set: the admin's 2FA would stop working.
- **Keep `127.0.0.1:` in front of the port in `docker-compose.yml`.** nginx believes the visitor's address that Tailscale sends. If the port were open to the network, anyone on it could invent an address.
- The laptop must stay awake, online and logged in, with Docker Desktop running.

## Turn it on and off

```bash
docker compose up -d --build       # start, or update after a pull
tailscale funnel --bg 8080         # public; comes back after a restart
tailscale funnel status
tailscale funnel --https=443 off   # not public any more
docker compose stop                # stop the app, keep the data
```

`docker compose down -v` deletes the database.

## First setup

1. Install Docker Desktop and Tailscale. In the Tailscale admin console turn on MagicDNS and HTTPS. The first `tailscale funnel` command prints a link to allow Funnel.
2. Create `.env` in the root (ignored by git):

```
JWT_SECRET=<long random text>
QR_SIGNING_SECRET=<another long random text>
PUBLIC_URL=https://attendly.tail50e101.ts.net

# dev-admin = <password>
# dev-professor = <password>
# dev-student = <password>
# dev-student-2 = <password>
# dev-student-3 = <password>
```

3. Do "Reset the demo data". The public DNS record can take 10 minutes the first time.

## Sign in with Google / Microsoft

Optional. Without keys the buttons are hidden.

1. Register a web application at Google and/or Microsoft with these redirect addresses:
   - `https://attendly.tail50e101.ts.net/api/auth/google/callback`
   - `https://attendly.tail50e101.ts.net/api/auth/microsoft/callback`
2. Add the keys to `.env` in the root: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`.
3. `docker compose up -d`
4. As the admin, give a user the email of the real account. The first login links the two.

Always start this login from the public address, not from `localhost:8080`: the provider sends the browser back to `PUBLIC_URL`.

## Try scanning again

Clears the test scans and the test students' phones and passkeys, and gives both DEV101 test sessions (rooms A1 and B2) two new hours. Passwords and 2FA stay, so the site can stay public:

```bash
cat docker/reset-scans.sql | docker compose exec -T db psql -q -U attendly -d attendly
```

Then reload the pages and open the session again as the professor.

## Reset the demo data

The two test sessions (rooms A1 and B2) are always for the day the seed runs, so do this on the morning of the demo. It clears the test students' scans, phones and passkeys.

1. Not public: `tailscale funnel --https=443 off`
2. `docker compose up -d` and `docker compose exec backend npm run db:seed`
3. Set the passwords from `.env` again. Every line must end with `ok`:

```bash
PAIRS=$(sed -n 's/^# \(dev-[a-z0-9-]*\) = \([^ ]*\).*$/\1=\2/p' .env | tr -d '\r' | paste -sd,)
docker compose exec -T -e PAIRS="$PAIRS" backend node --input-type=module - <<'JS'
import bcrypt from 'bcryptjs';
import { Database } from './src/common/database/prisma.client.js';
const db = Database.getClient();
for (const pair of process.env.PAIRS.split(',')) {
  const [id, password] = pair.split('=');
  await db.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(password, 10) } });
}
for (const { id, passwordHash } of await db.user.findMany())
  console.log(id, passwordHash && (await bcrypt.compare('attendly123', passwordHash)) ? 'STILL THE README PASSWORD' : 'ok');
await Database.disconnect();
JS
```

4. Log in as the admin on `http://localhost:8080` and set up 2FA.
5. Public again: `tailscale funnel --bg 8080`

## Security headers

`docker/nginx.conf` tells the browser to load only the app's own files. If a new feature loads something from another site (a font, a map, a script) and it stays empty, look for "Content Security Policy" in the browser console and add that address to the policy. `npm run dev:frontend` does not use nginx, so test such a change with Docker.

## Limits

- Funnel is in beta and has bandwidth limits that cannot be changed.
- Bots find a new HTTPS address within minutes. Requests for pages like `/info.php` in the nginx log are normal: they get the app's start page.
- One backend instance: live events, scan challenges and rate limits are in memory, so a restart clears them.
