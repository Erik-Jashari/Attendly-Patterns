# Classroom test: Bluetooth range

Quick reference for Saturday 26 December. About 20 minutes. Goal: do the limits **-75** (strong) and **-85** (some) fit a real room?

## Take with you

- [ ] Laptop **and charger**, Xiaomi, USB cable
- [ ] nRF Connect and the Attendly app on the phone
- [ ] Hotspot as a backup: the site runs on the laptop, so the laptop needs internet the whole time

## 1. Set up (5 min)

1. Laptop on the professor's desk, plugged in, lid open. Docker Desktop running.
2. Open https://attendly.tail50e101.ts.net on the **phone with Wi-Fi off**. Not loading? Put the laptop on the hotspot.
3. In the project folder, clear the old scans:

   ```bash
   cat docker/reset-scans.sql | docker compose exec -T db psql -q -U attendly -d attendly
   ```
4. Professor → **Rregullat e skanimit** → DEV101: **Standard**, location **off**, Bluetooth nga laptopi juaj **on**, Bluetooth mes studentëve **off** (one phone cannot test it, and this keeps the numbers simple).
5. Open the **A1** session. The helper should start by itself; otherwise click **Lidh laptopin**.
6. Wait for "✓ Laptopi po dërgon sinjal".

## 2. Measure with nRF Connect (10 min)

No scans needed, so you can measure as many spots as you like.

1. Scanner → Scan. Look for manufacturer data **0xFFFF** starting with **0x4154**.
2. A new entry appears every 10 s, because the code changes. Use the newest one.
3. At each spot hold the phone like a student, wait 10 s, note about 5 values. The **middle** one counts.

| Spot | Distance (m) | 5 values (dBm) | Middle |
|---|---|---|---|
| Next to the laptop | | | |
| First row | | | |
| Middle row | | | |
| Last row | | | |
| Side seat | | | |
| Last row, phone in pocket or behind a person | | | |
| **Corridor, door closed** | | | |
| **Room next door, or the floor above/below** | | | |

The two bold rows matter most: they show whether someone outside looks like someone inside.

## 3. Two real scans in the app (5 min)

| Scan | Where | Page shows (dBm) |
|---|---|---|
| Session **A1** | last row | |
| Session **B2** (close A1, open B2) | middle row | |

Log in as the same student for both. A student can scan only once per session; for more scans repeat step 1.3.

## If something goes wrong

| Problem | Do |
|---|---|
| Site does not open | Laptop online? Docker running? `docker compose up -d` |
| "Laptopi nuk po dërgon sinjal" | **Lidh laptopin**; check that Windows Bluetooth is on |
| "Pajisje tjetër" / another phone | Step 1.3, then scan with the **app**, not the browser |
| Refused because of the location | Location was on when the session opened: turn it off and open the other session |
| Nothing under the student's name | Phone's Bluetooth on? "Nearby devices" allowed? Weaker than -85 also shows nothing |

## Note down

Room, rough size, number of people in it, and anything odd.
