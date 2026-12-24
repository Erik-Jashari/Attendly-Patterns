# Attendly: anti-cheat and feature master plan

Dec 22, 2026 · @Albion

## The short version

No phone-based system can fully prove a person is in the room. Attendly can make cheating slow, visible and risky by stacking independent checks and ending with a human one.

**The biggest hole today:** a student in class can send the QR code to a friend at home, who has up to 35 seconds to use it. Unless the course has “require location” switched on, the friend’s scan is accepted.

**Build these five first.** All of them work in the current web app:

1. Rotate the code every 5 seconds and require two codes in a row from the live camera.
2. Remove the “type the code” box for students.
3. Sign each scan silently with a key locked to the student’s browser. Ask for face, fingerprint or PIN only in strict classes.
4. Add a random second check that strict professors can switch on.
5. Show the professor a headcount comparison: “41 scans, how many people do you see?”

The headcount is the cheapest item here and the only one of the five that also catches a student holding a friend’s unlocked phone.

## Where the code stands today

Attendly-Patterns already has more protection than most student projects, so the plan extends it. This is from reading the repo at commit `a169d21` (21 December 2026).

**Already built:** signed rotating QR codes, five scan rules, one phone per student, GPS geofence, a log of every scan attempt, live list for the professor, 2FA for staff, audit log, justifications, reports with Excel and PDF, notifications, installable web app, Docker and CI.

**Gaps found.** Items marked “tested” were run against the project’s own classes. The rest come from reading the code.

| # | Gap | Why it matters | Fix |
| --- | --- | --- | --- |
| 1 | A code works for 30 s plus 5 s grace, and can be typed by hand | Plenty of time to send it in a group chat | Shorter codes, two in a row, no text box |
| 2 | “Require location” is off by default, and is skipped if the room has no GPS position (tested) | A remote friend is accepted without any location | On by default; warn the admin about rooms with no position |
| 3 | One phone with two browsers can register two students (tested) | The device ID belongs to the browser, not the phone | Passkey, controlled registration, risk flags |
| 4 | The device ID is plain text in browser storage | It can be copied to another phone | A key that cannot be exported |
| 5 | The phone’s own GPS error is added to the allowed distance (tested: 140 m away passes a 50 m room) | The phone reports its own error, so it can claim 100 m | Cap the bonus at about 25 m; send the rest to review |
| 6 | The scan page waits up to 10 s for GPS before it sends the code | Short codes would expire for honest students | Get the location before opening the camera |
| 7 | Only refused scans are ever flagged | A successful cheat leaves no warning | Risk score on accepted scans too |
| 8 | Behind nginx, a client on a private network can fake its IP address (tested) | Breaks IP logs, rate limits and any campus Wi-Fi check | nginx should overwrite the header; trust only the nginx address |
| 9 | `docker compose up` fails without a `.env`: the default QR secret is 13 characters and the code needs 16 (tested) | The demo will not start | Generate secrets; refuse to start on default values |
| 10 | The default `JWT_SECRET` is written in the repo | Anyone who reads it can forge an admin login on a server that kept it | Same fix as 9 |
| 11 | nginx serves the pages without security headers | No content security policy on the app itself | Add CSP, HSTS and Permissions-Policy in nginx |
| 12 | Location and IP are stored for every scan with no expiry, even where the course does not use location | Privacy law asks for minimum data and a time limit | Ask only when needed; delete automatically |

**An honest-student problem too.** Safari deletes a site’s saved data after [seven days of Safari use without visiting it](https://bugs.webkit.org/show_bug.cgi?id=245517). An iPhone student who skips a week can lose their device ID and be refused as “another phone”. Apps [added to the home screen are treated separately](https://bugs.webkit.org/show_bug.cgi?id=209501), so students should install Attendly first and register from there.

## How students will try to cheat

The hard cases are the ones where a friend inside the room helps. Checks on the QR code alone do not stop those.

| Attack | Works today? | What beats it |
| --- | --- | --- |
| Send a photo of the QR to a friend at home | Yes, if location is off | 5 s codes, two in a row, campus network check, location |
| Copy the code text and send it | Yes, if location is off | Remove the text box; bind each scan to a server challenge |
| Live video call pointed at the projector | Yes, if location is off | Location, campus network, NFC or Bluetooth in the room, second check |
| Fake GPS app, plus a forwarded code | Yes | Campus network, room beacon, app integrity check, headcount |
| Friend logs in as you on their own phone, same browser | No, refused and flagged | Already covered |
| Friend logs in as you in a second browser or private tab | Yes, if you have no phone registered yet | Passkey, registration only in class, same-phone flags |
| Copy the device ID from one phone to another | Yes | Non-exportable key or passkey |
| Ask the admin for a “new phone” reset again and again | Yes | Reset limit, waiting period, reset history shown to the professor |
| Send scans from a script instead of the app | Yes, with valid login data | Signed challenge; app integrity check in a native app |
| Scan, then walk out | Yes | Random second check, check-out scan |
| Scan from the corridor and never enter | Yes | Second check, headcount, room beacon with a tight range |
| Give your unlocked phone and PIN to a friend | Yes | Headcount and spot checks only |
| Persuade the professor to mark you by hand | Logged with a note | Report of manual marks per professor and student |
| Forge a medical document | Possible | Document check by staff, duplicate-file detection |

Published work agrees on the limits. One rotating-QR study found that a forwarded code with a made-up inside location was [accepted 200 times out of 200](https://thesai.org/Downloads/Volume17No10/Paper_2-A_Session_Bound_Attendance_Protocol_with_Rotating_QR_Codes.pdf). Another combined QR, Bluetooth and device lock, and reports [stopping 11 of 12 simulated attacks](https://www.ijraset.com/research-paper/smartaicampus-an-anti-proxy-attendance-system). The one left was handing over an unlocked phone.

## How a secure scan should work

The two highlighted steps carry most of the weight: one ties the scan to the right student, the other to a real body in the room.

*Diagram: Every scan is signed, scored, then confirmed by a person (secure check-in flow · 5 steps, 3 outcomes)*

+ 1\. Phone gets ready · Location is read first, then the camera opens
+ 2\. Camera reads two codes in a row · A new code every 5 s, so one forwarded photo is not enough
+ 3\. Phone signs the scan · Silent by default; face, finger or PIN in strict classes
+ 4\. Server runs the rules and adds a risk score · Network, location, device history, timing, shared phone
+ Low risk: present · Marked at once
+ Medium: needs review · The professor decides
+ Rule broken: refused · Student sees why, and can appeal
+ 5\. Second check, headcount and spot checks · Strict classes: catches early leavers and borrowed phones
+ 1\. Phone gets ready → 2. Camera reads two codes in a row
+ 2\. Camera reads two codes in a row → 3. Phone signs the scan
+ 3\. Phone signs the scan → 4. Server runs the rules and adds a risk score
+ 4\. Server runs the rules and adds a risk score → Low risk: present
+ 4\. Server runs the rules and adds a risk score → Medium: needs review
+ 4\. Server runs the rules and adds a risk score → Rule broken: refused
+ Medium: needs review → 5. Second check, headcount and spot checks
+ Low risk: present → 5. Second check, headcount and spot checks

Each check becomes one more `ScanRule` class, which is how the code is already organised. The risk score is new: rules return points as well as a yes or no.

## Security levels: each professor chooses

Every course has one of three levels, so a relaxed professor clicks once and a strict one gets every check. Students do the same thing in all three: open Attendly and scan.

|  | Relaxed | Standard | Strict |
| --- | --- | --- | --- |
| Professor does | Opens the QR once | Opens the QR once | Opens the QR, reviews flags, enters a headcount |
| Student does | Scans | Scans | Scans with face, fingerprint or PIN, and answers a surprise second check |
| One phone per student | Yes, silent | Yes, silent | Yes, silent |
| Rotating code | One code | Two in a row | Two in a row |
| Bluetooth | Off | Used as evidence when available | Used as evidence; no link goes to review |
| Location | Off | On | On |
| Risky scans | Recorded only | Listed for the professor | Must be decided by the professor |

- **Late arrivals:** the code stays available and late students are marked “late” automatically. The QR can sit in a small [always-on-top window](https://developer.chrome.com/docs/web-platform/document-picture-in-picture) over the slides. This works in Chrome, Edge and Firefox but not Safari; test it over full-screen PowerPoint.
- **Single switches:** the Advanced section below lets a professor turn each check on or off.
- **Departments:** an admin can set a minimum level for strict departments.
- **Fair records:** each session saves the level it used, and reports show it. A Relaxed “present” is weaker evidence than a Strict one.
- **iPhones:** a missing Bluetooth link must not count against an iPhone student, because Bluetooth needs the Android app.

### Advanced settings

The main page shows only the three levels. “Advanced” opens the full list, with one plain sentence under each setting.

**Text for the three levels**

- **Relaxed:** “Show the QR and start teaching. Attendly checks quietly and never interrupts you.”
- **Standard:** “Still one click for you. Adds checks that the student is on campus, and lists scans that look unusual.”
- **Strict:** “For courses where attendance counts. Adds a surprise second check, a headcount, and scans you must approve.”

| Setting | Description the professor reads | Relaxed | Standard | Strict |
| --- | --- | --- | --- | --- |
| Code changes every | A shorter time makes the code harder to share. Older phones may need a second try. | 10 s | 5 s | 5 s |
| Two codes in a row | Students hold the camera a few seconds longer. One forwarded photo is not enough. | Off | On | On |
| Scanning stays open | After this time, only you can add a student. | Whole class | Whole class | 20 min |
| Mark as late after | Students who scan later than this are marked late. | 15 min | 15 min | 10 min |
| Floating QR window | Keeps a small QR on top of your slides for latecomers. | On | On | On |
| Location | Checks that the phone is near the building. GPS can be wrong indoors, so a miss is flagged and not refused. | Off | On | On |
| Campus network | Being on campus Wi-Fi counts as extra proof. Mobile data is not punished. | Off | On | On |
| Bluetooth from your laptop | Phones listen for a signal from your laptop. Needs the Attendly helper installed, and Android phones. | Off | If installed | If installed |
| Bluetooth between students | Nearby phones confirm each other, so the check also reaches the back rows. Android only. | Off | On | On |
| Face, fingerprint or PIN | Students confirm with their phone’s own unlock. Attendly never receives the face or fingerprint. | Off | Off | On |
| Surprise second check | Students confirm once more at a random moment. Catches people who scan and leave. | Off | Off | On |
| Headcount | You enter how many people you see. Attendly warns you if there are more scans than people. | Off | Off | On |
| Spot check | Attendly picks a few names for you to call out. | Off | Off | On |
| Check-out scan | Students also scan when leaving, so you see how long they stayed. | Off | Off | Off |
| Unusual scans | What happens when something looks wrong. | Save only | Show me a list | I decide each one |

**How the page should behave**

- Picking a level fills in every switch. Changing one shows “Custom, based on Standard” with a button to undo.
- A setting that cannot work now is greyed out with the reason, such as “Install the helper to use this”.
- A setting the department requires shows a lock and cannot be turned off.
- Changes apply from the next session, so the rules never change halfway through a class.

**Always on, shown without a switch:** one phone per student, signed codes, enrolment check, no double scans, and the scan log. Turning these off would break the record itself.

### How the Bluetooth check works

1. The professor’s laptop broadcasts a code that keeps changing, so it does not matter which phone the professor owns.
2. When a student scans, their phone listens for about five seconds. It also broadcasts its own temporary code for about two minutes, so later scanners can hear it.
3. Each phone sends the server the codes it heard.
4. The server checks that the student links to the professor’s laptop, directly or through a chain of classmates.

Friends sitting together somewhere else hear only each other, so their group never links to the laptop. Someone arriving late may hear only the laptop, which is enough.

**The laptop needs a small helper program.** A web page can show the QR but cannot broadcast Bluetooth. Windows 10 and later let a normal program [send beacon signals](https://learn.microsoft.com/en-us/windows/uwp/devices-sensors/bluetooth-low-energy-overview), with room for [about 20 bytes](https://learn.microsoft.com/ko-kr/windows/apps/develop/devices-sensors/ble-beacon), which is enough for a short code. The professor downloads it once from the session page; it connects by itself. Start with Windows; a Mac version can come later.

If the helper is not installed, everything else still works.

### Decision, 23 December: the codes travel in their own request

The phone does not add the codes it heard to the scan. It sends them afterwards, to `POST /api/attendance/sessions/:id/proximity`. `scanPayload()` and `POST /api/attendance/scan` stay exactly as they are.

**Why:** a scan does not wait 5 to 20 seconds for Bluetooth, pages that are open or cached keep working, and the website and iPhones need no change.

| Possible problem | Result |
| --- | --- |
| Old or cached pages sign the old text | No problem: that text did not change, and a test fixes it |
| A report is changed, replayed or sent from another phone | Refused: it has its own signed text (`proximityPayload()`), a one-time challenge, and must come from the student's registered phone |
| A signature of a scan is used for a report, or the other way round | Refused: the two texts start with different words |
| A report without a scan, or long after it | Refused: the student's own scan must be at most 2 minutes old, or the second check must be running |
| The challenge expires while the phone listens | The app must ask for the challenge **after** listening; it lives 30 s |
| The report never arrives (app closed, no signal, or left out on purpose) | Counts as "no evidence", never against the student. So a cheater can hide a bad result, but gains nothing from it |
| The professor confirms the scan before the report arrives | The professor's decision stays |
| A friend in the room forwards the code, or a modified app invents the signal strength | **Not solved**, and sending it inside the scan would not solve it either. Bluetooth stays evidence only |
| The server restarts | The evidence is lost (it is in memory). A scan already sent to review stays there |

**Found while checking, still open for the app:** the app and the phone's browser do not share storage, so the app has its own signing key. A student who has already scanned on the website is refused in the app as "another phone" (`DEVICE_MISMATCH`) until an admin resets the device, and then the website is refused instead. For the demo, use students who have not scanned yet, or reset them first.

### Large rooms: the classmate chain

In a room of 100 or more, the laptop only has to reach the front rows. The front rows confirm the middle, and the middle confirms the back.

**Phones do not pass the signal along.** Each phone only tells the server which codes it heard. The server joins those reports into one map and looks for a path from each student to the laptop. This is far simpler than building a Bluetooth mesh.

**Rules that keep the chain honest**

- A student who cannot hear the laptop needs two different classmates who are already linked. One friend is not enough.
- A chain can be at most four steps long, so it cannot stretch down a corridor.
- Only codes from the last 30 seconds count, and very weak signals are ignored.
- Built on 24 December with these rules, except that a phone keeps one code for its two minutes. The single witness for a demo is not built.
- No link means “no evidence”, never “absent”. iPhones, dead batteries and late arrivals all cause gaps.

**What a simulation shows.** The model is a 20 m by 15 m hall with 120 students, where the rest have no app. The signal ranges are assumptions, so use this as a guide and measure a real room.

| Students with the Android app | Hear the laptop directly | Linked with the chain, medium signal | Linked with the chain, weak signal |
| --- | --- | --- | --- |
| 20% | 28 to 46% | 87% | 43% |
| 40% | 27 to 45% | 100% | 75% |
| 60% | 28 to 46% | 100% | 92% |
| 80% | 27 to 45% | 100% | 98% |

Percentages count only students who have the app. Weak means the laptop reaches 6 m and phones 3 m; medium means 8 m and 4 m, with links fading out beyond that.

**Will 120 phones jam each other?** Probably not. If each phone sends its code four times a second, the channel is busy about 18% of the time. Some messages collide, but each one is repeated many times. People’s bodies blocking the signal are the bigger problem, and the chain helps with exactly that.

**For the demo:** three Android phones and one laptop can show it. Put one phone near the laptop, one in the middle and one too far away to hear the laptop. Allow a single witness in demo mode, and draw the links live on the projector.

### First real test: 22 December, in a house

Bluetooth works in both directions between a Windows laptop and an Android phone. This was one phone in one house, so treat the numbers as a first look and not as a classroom result.

| What was measured, phone to laptop | Result |
| --- | --- |
| Length of the test | About 2 minutes, checked every 2 seconds |
| Checks where the phone was heard | 30 of 57 (53%) |
| Messages received | 44, about 0.4 per second |
| Longest silence | About 16 seconds |
| Signal range | -55 dBm (close) to -99 dBm (almost lost) |
| Any 10-second stretch with at least one message | 91% |
| Any 20-second stretch with at least one message | 100% |

**What this changes in the design**

- **The gaps came from the laptop’s listening, not the phone’s sending.** The phone was set to interval 200, which is 125 ms or about eight messages a second. The laptop caught about one. By default Windows listens for [18 ms out of every 118 ms](https://learn.microsoft.com/en-ie/answers/questions/39802/windows-ble-scanning-interval-issue), about 15% of the time, which fits. In the final design the phones do the listening, so this limit affects only laptop tests.
- **Never decide on one silent moment.** Collect for the full ten seconds, and keep listening up to 20 seconds in the background if nothing is heard.
- **Bluetooth passes through floors.** The phone was still heard from the second floor. Hearing a code proves “nearby”, not “in this room”, so weak signals must not count.
- **Do not rely on one fixed cut-off.** The third test below, in the direction Attendly will really use, shows why. Keep the levels as settings, not fixed numbers in the code.

### Second test: three known spots in the house

| Spot | Checks where heard | Messages per second | Typical signal (median) | Range |
| --- | --- | --- | --- | --- |
| Next to the laptop | 72% | 0.7 | -65 dBm | -57 to -69 |
| About 3 m away | 84% | 1.0 | -84 dBm | -65 to -95 |
| Second floor | 77% | 0.8 | -96 dBm | -90 to -103 |

The spots are clearly different, but single readings from 3 m and from upstairs overlap. Taking the median over ten seconds separates them better:

| Cut-off, 10-second median | Next to the laptop | 3 m | Second floor (should fail) |
| --- | --- | --- | --- |
| -85 dBm | 100% pass | 52% pass | 0% pass |
| -90 dBm | 100% pass | 76% pass | 0% pass |
| -95 dBm | 100% pass | 100% pass | 35% pass |

- **Use the median of a ten-second window**, with at least two messages, and never a single reading.
- **Movement is not the main cause of gaps.** The phone was missed most often right next to the laptop, and all three spots gave about one message per second. That matches how little Windows listens by default.
- **3 m was weaker than expected.** The phone was sending at medium power (-7 dBm); Android’s normal maximum is [1 dBm](https://developer.android.com/reference/android/bluetooth/le/AdvertisingSetParameters). More power makes the second floor louder too, so it extends reach but does not separate rooms better. Use one fixed power level in the app, and set the cut-off again whenever it changes.
- **Signal strength alone cannot separate a large room from the next one.** Bluetooth stays one piece of evidence and never refuses a student by itself.

The percentages come from one phone and about a minute at each spot.

### Third test: laptop sends, phone listens

This is the direction Attendly will use, so these numbers replace the two tests above. Each spot has 20 to 40 seconds of data from one laptop and one phone.

| Spot | Messages per second | Longest gap | Typical signal (median) | Middle 80% of readings |
| --- | --- | --- | --- | --- |
| Next to the laptop | 4.0 | 0.8 s | -45 dBm | -48 to -42 |
| About 3 m away | 4.1 | 0.7 s | -72.5 dBm | -82 to -68 |
| Second floor | 3.8 | 0.6 s | -79 dBm | -83 to -72 |
| Third floor | 3.9 | 0.8 s | -89 dBm | -94 to -85 |

**What works:** the phone never went a full second without hearing the laptop, on any floor. Five seconds of listening is enough, so students wait less.

**What does not work:** signal strength cannot prove which room someone is in. The second floor was only 6.5 dB weaker than 3 m. A cut-off of -76 dBm separates the two in this test, but a student at the back of a large room could easily be weaker than someone directly upstairs.

**So Bluetooth answers one question well:** is this phone in or near the building? It stops the friend at home. It does not stop a friend one floor up; the second check and headcount do that.

**How to use the signal, as starting values**

| Five-second median | Meaning | Effect on the risk score |
| --- | --- | --- |
| -75 dBm or stronger | Very likely close to the laptop | Strong evidence |
| -76 to -85 dBm | In the room, or in a neighbouring one | Some evidence; the classmate chain can add more |
| Weaker than -85 dBm, or nothing | Unknown | No evidence, no penalty |

**Strongest laptop wins.** If two classes run at the same time, a phone may hear both laptops. Comparing them is more reliable than any fixed cut-off, so if another class’s laptop is clearly louder, the scan goes to review.

The checks need no extra steps, but they must not be secret. Android asks once for Bluetooth permission, and the app should say in one sentence what it checks and why.

## Anti-cheat measures

Use several weak signals together and keep hard refusals for clear cases. Effort: S = up to 2 days, M = about a week, L = several weeks, for one person.

### QR code

| Measure | What it stops | Effort |
| --- | --- | --- |
| Rotate every 5 s with 2 to 3 s grace; test on slow phones | Forwarded photos | S |
| Require two consecutive codes from the live camera | Single photos and screenshots | M |
| Remove manual code entry; the professor marks exceptions | Copy and paste | S |
| One-time server challenge per scan, valid for about 30 s | Replay and scripts that reuse old data | M |
| Limit the scan window, for example the first 15 minutes | Late forwarding | S |
| Show a changing colour or word the student must tap | Someone scanning without seeing the room | S |
| Alert if one code is used after its display time by many students | Group-chat sharing | S |

### Device and identity

**Where Redis fits.** “One phone cannot use two accounts” is a uniqueness rule rather than a rate limit. The database already enforces it per browser. Redis helps as a fast lock per session and phone, but it cannot recognise a phone when the student switches browser.

| Measure | What it stops | Effort |
| --- | --- | --- |
| Passkey (WebAuthn) with user verification on every scan | A friend who only knows your password | M |
| Non-exportable browser key instead of the plain device ID | Copying the ID to another phone | M |
| Register phones only in class, in week one, with the professor present | Registering a friend’s phone as yours | S |
| Redis lock: one phone, one student, per session | Two accounts racing on one browser | S |
| Reset limits: 24 h wait, two per semester, reason required | Reset abuse | S |
| Flag two students who scan from one IP, phone model and screen size within a minute | One phone, two browsers | M |
| Notify the student of every new login and new phone | Shared passwords | S |
| Native app with [Play Integrity](https://developer.android.com/google/play/integrity/overview) on Android and [App Attest](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity) on iPhone | Modified apps, emulators, scripts | L |

**Limits to know.** Passkeys often [sync between a person’s own devices](https://arxiv.org/html/2501.07380v1), so they prove who is signing better than which phone it is. A website cannot read a hardware ID such as the IMEI. Browser fingerprinting is not a substitute: [two iPhone 15s using Safari get the same fingerprint](https://docs.fingerprint.com/docs/introduction), so use it only as a hint and never to refuse a scan.

### Location

| Measure | What it stops | Effort |
| --- | --- | --- |
| Turn on by default, and cap the GPS-error bonus at 25 m | Easy remote scans | S |
| Read location before the camera opens; take two or three samples | False refusals and frozen fake positions | S |
| Flag identical coordinates from several students | A shared fake position | S |
| Flag impossible travel between two scans | Fake GPS | S |
| In a native app, read the [mock-location flag](https://nhimg.org/gps-and-location-spoofing-guide) | Simple fake GPS apps on Android | M |
| Draw the building outline on a map instead of a circle | Scans from the café next door | M |

Location should never decide alone. On iPhone, developers report that Apple’s simulation flag [misses common spoofing tools](https://developer.apple.com/forums/thread/803179). In a simulated test with 15 m GPS error, the strictest geofence rule [refused about half of valid positions](https://thesai.org/Downloads/Volume17No10/Paper_2-A_Session_Bound_Attendance_Protocol_with_Rotating_QR_Codes.pdf).

### Wi-Fi and network

| Measure | What it stops | Effort |
| --- | --- | --- |
| Check on the server that the request comes from the campus public IP range | Remote scans, even with fake GPS | S |
| Separate ranges for Ferizaj and Prishtina | Scanning from the wrong campus | S |
| Known VPN and hosting IPs add risk points | Hidden location | M |
| Ask university IT for access-point data per room | Being on campus but not in class | L |
| Small classroom server reachable only on the room’s Wi-Fi | Anyone outside that network | M |

A browser cannot read the Wi-Fi name, so the check has to be done by IP on the server. Treat “on campus Wi-Fi” as good evidence and “not on Wi-Fi” as neutral. In one university study, [93% of the times a student was missing from Wi-Fi logs](https://arxiv.org/pdf/2005.11228), the instructor had recorded them as present. VCU piloted Wi-Fi attendance and [decided against it](https://semss.vcu.edu/ram-attend).

### Proof of being in the room

| Measure | How it works | Effort |
| --- | --- | --- |
| NFC tag by the door or on desks | An [NTAG 424 DNA tag](https://community.nxp.com/t5/NFC/Ntag424-dna/m-p/2043271) creates a new signed link on every tap. No app needed | M |
| Bluetooth beacon from an ESP32 or the professor’s phone | It sends a rotating signed ID that student phones must hear. Needs a native app: iPhone Safari has [no Web Bluetooth](https://caniuse.com/web-bluetooth) | L |
| Phones confirm each other over Bluetooth | The method used by [Acadly](https://pages.acadly.com/cbs) | L |
| Near-ultrasound code from the classroom speakers | Walls limit sound much better than radio. Experimental, and needs microphone permission | L |
| Student card reader at the door | Simple, but a friend can carry your card, so pair it with a scan | M |

Attendly will use Bluetooth only: the professor’s laptop and the students’ phones. The other rows stay as later options.

If NFC is ever added: a friend inside can tap once for each absent student and forward the links, so a tap must be paired with the passkey and used within seconds.

### Human checks and patterns

| Measure | What it stops | Effort |
| --- | --- | --- |
| Headcount: the professor types how many people are present; a mismatch is flagged | Every remote method, and handed-over phones | S |
| Random second check at a surprise minute | Scan and leave | M |
| Check-out scan, with minutes attended | Leaving early | M |
| Spot check: the system picks three to five students to call, higher risk first | Handed-over phones | S |
| One-question quiz tied to the lecture during the second check | Remote friends who are not listening | M |
| Risk score with reasons, shown as “needs review” | Everything borderline | M |
| Pair detection: students who always scan seconds apart | Regular helpers | M |
| Decoy test: staff send a code outside class to measure leaks | Tells you whether the system works | S |

### Not recommended: face recognition

Sweden’s regulator [fined a municipality 200,000 SEK](https://edpb.europa.eu/news/national-news/2019/facial-recognition-school-renders-swedens-first-gdpr-fine_sv) after a school used it for attendance. Consent was [not valid because of the power imbalance](https://imy.se/en/about-us/arkiv/nyhetsarkiv/facial-recognition-in-school-renders-swedens-first-gdpr-fine). Passkeys give a similar benefit, and the face or fingerprint stays on the student’s phone.

## Account, API and server security

A perfect scan is worthless if someone can edit the database or log in as a professor.

**Accounts**

- Passkey login for everyone, with the password as a fallback
- 2FA required for professors as well as admins, because they can mark attendance by hand
- One-time setup link for new admins, so a known temporary password cannot claim the 2FA setup
- List of active logins, with “log out everywhere”
- Check new passwords against known leaked ones
- Ask for the passkey again before sensitive actions: bulk edits, exports, resets

**API**

- Move rate limits to Redis so they survive restarts and work on several servers
- Limits per student, per phone and per session, not only per IP, since a whole class shares one Wi-Fi address
- Close live streams when the login token expires or the user is deactivated
- Check that the account is still active on sensitive requests; today an access token stays valid for up to 15 minutes
- Automated tests that try to read another student’s or professor’s data

**Records**

- Tamper-evident audit log: each entry contains the hash of the previous one
- Daily signed summary of attendance, stored outside the main server
- Full history for every attendance record, never overwritten
- Report of manual marks, to spot unusual patterns

**Server and delivery**

- HTTPS everywhere; phones only allow the camera and location on secure pages
- Refuse to start in production with missing or default secrets
- Separate database user for the app, without rights to change tables
- Encrypted backups and a tested restore
- Dependency and secret scanning in CI (Dependabot, CodeQL, Gitleaks), plus an OWASP ZAP scan
- Virus scan (ClamAV) for uploaded documents
- Attack tests in CI: one automated test for each row in the cheating table

## Feature list

These are new; anything the repo already has is left out.

**Students**

- Calculator: “You can miss 2 more classes” and “what if I miss Thursday?”
- Today screen: next class, room, countdown, one large scan button
- Push notifications: class starting, second check open, limit close
- Offline scan: signed on the phone, sent later, always marked for review
- Appeal a refused scan or a wrong absence, with a status they can follow
- Calendar feed for Google, Apple and Outlook
- Absence notice in advance, before the class happens
- Switch groups for one week, with approval, for students who attend another group’s lecture
- Personal streaks and semester summary, private by default
- Attendance certificate as a PDF with a code anyone can verify
- Albanian, English and Serbian; dark mode; large text; full screen-reader support
- “See my data” page: phone, locations and logins stored, with download

**Professors**

- Live seat map: tap a seat to confirm or question a student
- Phone remote control for the projector: open, close, extend, start second check
- Review queue: accept or reject risky scans with one tap
- Substitute professor and teaching-assistant access for one session
- Quick polls and one-question quizzes during class
- Anonymous “I’m lost” button and end-of-class feedback
- Bulk marking for field trips, exams or a power cut
- Paper fallback: print a list, then photograph or type it in later
- Private notes on a student, visible to course staff only
- Rules per course: labs strict, lectures relaxed
- Weekly email summary with students at risk
- Exam eligibility list, exported in one click

**Administration**

- Setup wizard for a new semester, copied from the last one
- Room setup on a map, with a “test this room” walk-through
- Import from the university’s student system, and automatic sync
- Faculty and department level, with deans who see only their own
- Room usage: booked compared with actually used
- Fraud dashboard: attempts by type, course and week
- Absence rules by programme, with exceptions for approved cases
- Device-reset requests with an approval queue
- Announcements to a course, year or campus
- Feature switches, so a new check can be tried in one course first
- Status page, plus system health for the team

**Reports and smart features**

- Early-warning model for students likely to pass the limit, showing its reasons
- Compare attendance with grades, if the university agrees
- Best and worst time slots per course
- Ask in plain language: “Which second-year courses fell below 60% this month?”
- Scheduled reports by email
- Power BI or Grafana connection

**Connections**

- Moodle or Google Classroom sync
- Microsoft Teams messages
- Public API with keys and webhooks, so other student projects can build on it
- Telegram or Viber bot for reminders
- Apple and Google Wallet student card
- Tablet kiosk at the door for students without a phone

## Technologies worth using

Keep PostgreSQL, Express, React and Prisma, and the layered structure. Add a tool only when a feature needs it.

| Technology | What it is for here | When |
| --- | --- | --- |
| Redis | Shared rate limits, one-time challenges, per-session phone lock, live events across servers | First |
| SimpleWebAuthn | Passkeys in the browser and on the server | First |
| BullMQ (uses Redis) | Emails, reports, clean-up jobs and scheduled second checks | First |
| Playwright | Tests of the real scan flow in a browser with a fake camera | First |
| Testcontainers | Tests against a real PostgreSQL and Redis | First |
| Web Push | Phone notifications without a native app | Second |
| Caddy or nginx with Let’s Encrypt | HTTPS on the public server | First |
| Prometheus, Grafana, Sentry | Speed, errors and scan volumes | Second |
| k6 | Load test: 300 students scanning in 15 seconds (done on 24 December with a Node script, results in `CHANGES.md`) | Second |
| MinIO or S3 | Medical documents, encrypted, outside the database | Second |
| NTAG 424 DNA tags | Not planned; a later option for proof at the room | Second |
| Capacitor | Puts the existing React app in a native shell, for Bluetooth and app integrity | Third |
| ESP32 | Low-cost Bluetooth room beacon | Third |
| PostGIS | Building outlines instead of circles | Third |
| Python with scikit-learn | Early-warning model and unusual-pattern detection | Third |
| Terraform, Kubernetes | Learning goals; one server is enough for a pilot | Optional |

**Skip:** blockchain (a hash-chained log does the same job), Kafka (Redis covers this size) and a rewrite into microservices.

## Privacy and Kosovo law

Attendly collects location, phone and sometimes health data, so privacy has to be designed in. The relevant law is [Law No. 06/L-082](https://www.dataguidance.com/sites/default/files/law_no._06_l_-082_on_protection_of_personal_data_0.pdf), supervised by the Information and Privacy Agency. This is a reading of the law by a non-lawyer; a real launch needs the university’s own legal check.

| Article | What it asks for | What to build |
| --- | --- | --- |
| 4 | Keep data only as long as needed | ✅ Delete exact location and IP of scans after 30 days; keep only the result |
| 5 and 6 | A legal basis; consent can be withdrawn | Ask the university which basis applies; do not rely on consent alone |
| 8 | Biometric identification is prohibited, with exceptions | No face recognition; passkeys only |
| 12 and 13 | Tell people what is collected and for how long | Clear notice before the first scan |
| 21 | No purely automatic decisions with serious effects | A person confirms anything that costs a student the course |
| 33 | Report a breach to the Agency within 72 hours where feasible | Written breach plan and access logs |
| 35 | Impact assessment before high-risk processing | One short assessment, which also makes a strong project document |

Medical documents attached to justifications contain health data. Encrypt them, limit who can open them, log each opening, and delete them after the semester closes.

Every check also needs a fallback for students with no smartphone, a broken camera, a disability or location switched off. The professor’s manual mark covers this.

## Seven-day plan for the presentation

The web app carries the grade; the Android app is a bonus that can be dropped without breaking the demo. Dates assume the presentation is on Tuesday 29 December.

| Person | Must work | Bonus |
| --- | --- | --- |
| Erik (sessions) | Security levels and Advanced page, 5 s codes, two in a row, floating QR window, random second check | Laptop helper that broadcasts the room code |
| Albion (attendance) | Hosting, silent signing key, one-time challenge, passkey for strict classes, GPS cap, risk score | Redis phone lock |
| Amir (reports) | ✅ Headcount comparison, live screen showing each scan’s risk and reasons | ✅ Pair detection |
| Ermir (justifications) | ✅ Review queue for risky scans, automatic location clean-up, attack tests | ✅ Android app |

**Ermir’s column is done (24 December).** Location and IP address of scans are erased after 30 days (`ScanLocationCleaner`). `packages/backend/tests/attacks.test.js` has a test for each of the 14 rows of the cheating table and runs in CI. Four of its tests are marked “KNOWN LIMIT”: they show attacks that still get through (live video call without location, fake GPS, a private tab in the first two weeks, the corridor).

**Also done on 24 December:** the check-out scan, the name spot check and the load test. The two checks are in the attendance module, not in sessions and reports as planned, because both work on the attendance record.

**The shared nginx fixes are done (24 December).** They close gaps 8 and 11 of the table at the top. nginx passes on only the address that Tailscale reports: overwriting it with the address nginx itself sees would give every visitor the same one, because of Docker. The pages now have CSP, HSTS and Permissions-Policy.

**Amir’s column is done (24 December).** The professor types how many people are in the room and sees whether more students are marked (`HeadcountService`, on for Strict). Every scan in the live list shows its risk points and reasons. The course report lists students who scan together in nearly every class (`PairDetector`). A handed-over phone still scans, but the headcount shows one student too many.

Swap names if someone else has an Android phone and Android Studio ready; that person should take the app.

1. **Tue 22:** agree on the scan request format, the risk-score format and the database changes. Put the current app online with its final web address.
2. **Wed 23 to Fri 25:** everyone builds their “must work” column on their own branch and merges at least once a day.
3. **Fri 25, evening:** decide on the Android app. Keep it only if it can already log in and complete one real scan.
4. **Sat 26:** join everything together, then stop adding features.
5. **Sun 27:** cheat day. Try every attack and write down the results.
6. **Mon 28:** fix only what broke, prepare the live demo (no slides), rehearse twice, record a backup video.
7. **Tue 29:** present.

**Fix the web address on day one.** Passkeys are tied to the site’s domain, so changing it later makes every registered passkey useless.

**Free hosting with Docker.** Run the existing Docker setup on a laptop and give it a public HTTPS address:

| Option | Address stays the same? | Fit |
| --- | --- | --- |
| [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) | Yes, under `ts.net` | Best free choice. Has bandwidth limits, so test with a full class |
| [ngrok free plan](https://ngrok.com/docs/pricing-limits/free-plan-limits) | Yes, one assigned address | Backup. [Shows a warning page](https://ngrok.com/docs/faq/browser-warning) before the app opens |
| [Cloudflare quick tunnel](https://developers.cloudflare.com/sandbox/sdk/api/tunnels/) | No, random each time | Avoid. It also blocks server-sent events, which the live attendance list uses |

The laptop must stay awake and online. Check that student IP addresses still arrive correctly through the tunnel before relying on the campus network rule.

**Avoid clashes between several Claude sessions.** Only one person changes `schema.prisma` and `app.js` at a time. Keep one shared `CLAUDE.md` with the layering rules, so every session writes code the same way.

### What the Android app should do

Keep it to three things: wrap the existing React app with Capacitor, sign scans with a key held in the phone’s secure hardware, and listen for Bluetooth codes from the laptop and from classmates. Android Studio is free, and installing an APK directly costs nothing.

**Test on day one, before building anything:** can one of your laptops broadcast, and can two of your Android phones hear it from the back of a classroom? If not, drop Bluetooth from the demo that same day.

Android can prove to the server that a key is [stored in secure hardware](https://developer.android.com/privacy-and-security/security-key-attestation). This is the closest practical answer to “identify the hardware”. Install the app directly from an APK file and leave Google Play for later. iPhone students keep using the web app with passkeys; an iPhone app does not fit in this week.

### Patterns to present

The project already uses Strategy, State, Observer, Factory, Adapter, Template Method, Facade and Singleton. The new work should extend them where they solve a real problem.

| Pattern | Where it is used | Problem it solves |
| --- | --- | --- |
| Strategy (exists) | `ScanRule`: add `CampusNetworkRule`, `ChallengeRule`, `ProximityRule` | A new check is a new class; the attendance service stays the same |
| Strategy (new) | `PresenceProof`: passkey on the web, hardware key on Android | Two phone types, one scan process |
| Composite (new) | `RiskScore`, built from many small risk signals | Many weak signals become one clear decision |
| State (new) | Attendance record: present, needs review, confirmed, rejected | A rejected scan cannot jump back to present by mistake |
| Observer (exists) | Suspicious scan updates the live screen, audit log and notifications | Attendance does not need to know who listens |
| Adapter (new) | `ProximitySource`: laptop signal and classmates’ phones | Room hardware can change without touching the rules |
| Factory (new) | SecurityPolicyFactory builds the list of scan rules for Relaxed, Standard or Strict | Each professor gets a different set of checks without if-statements across the code |

### Presentation story

1. **Problem:** simple QR attendance fails because a code can be forwarded.
2. **Proof:** forward a code to a teammate outside and show the old rules accepting it.
3. **Solution:** switch on the new checks and repeat the same attack.
4. **Design:** show that each check is one class, using the patterns above.
5. **Honest limit:** a handed-over phone still needs the headcount. Say this before the professor asks.
6. **Results:** the numbers from cheat day.

Ask the professor now what went wrong in the university’s earlier attempt. If the story is confirmed, open with it; if not, leave it out.

## Longer build order, if UBT adopts it

The split follows the modules each person already owns, so nobody has to rewrite someone else’s work. Finish a stage before starting the next.

| Person | Stage 1: close the holes | Stage 2: strong identity | Stage 3: proof of room and extras |
| --- | --- | --- | --- |
| Erik (sessions) | 5 s codes, two in a row, scan window, Docker secrets | ✅ Random second check, check-out; projector remote | Department minimum levels, room beacon |
| Albion (attendance) | Remove text box, location first, GPS cap, campus IP rule | Passkey scans, one-time challenge, Redis phone lock, risk score | Native shell with integrity checks |
| Amir (reports) | ✅ Headcount comparison; manual-mark report | ✅ Pair detection; ✅ spot-check picker; fraud dashboard | Early-warning model, plain-language questions |
| Ermir (justifications) | ✅ Automatic deletion of location data; privacy notice | Appeals, device-reset queue, encrypted documents | Push notifications, calendar feed, offline scan |
| Everyone | ✅ Fix the nginx IP header, add security headers | ✅ Attack tests in CI, load test | Pilot in one real class |

**How to know it works.** Run a “cheat day” with ten volunteers. Give each one attack from the cheating table and record how many get through, how many honest students are refused, and how long a full class takes to scan. Targets to aim for: no remote scan accepted without a flag, under 2% honest refusals, and 50 students scanned in under two minutes.

**Best demo for the defence:** one teammate tries to cheat live from another room while the audience watches the risk score rise on the projector.

## Decisions for the team

- [ ] Friday 25 December: does the Android app stay in the presentation or not?
- [ ] After the grade: who contacts UBT to offer a pilot? It would need the university’s IT and legal staff.
- [ ] Can university IT share the public IP ranges for each campus?
- [ ] Who decides on a “needs review” scan, and by when?
- [ ] Which level should be the default for a new course? Standard is suggested.

## Sources and limits

Everything about the current code comes from the repository. Linked claims come from the pages below, some read in full and some only as search extracts. Effort sizes, targets and unlinked advice are engineering judgement and should be tested. The project’s backend tests could not be fully run here, because the Prisma download was blocked.

- [Session-bound attendance with rotating QR codes](https://thesai.org/Downloads/Volume17No10/Paper_2-A_Session_Bound_Attendance_Protocol_with_Rotating_QR_Codes.pdf): simulated tests, not a real classroom
- [SmartAICampus anti-proxy system](https://www.ijraset.com/research-paper/smartaicampus-an-anti-proxy-attendance-system): summary page only
- [AttendEase at Plovdiv University](https://thesai.org/Downloads/Volume17No9/Paper_23-AttendEase_Fraud_Resistant_Attendance_Tracking.pdf): a similar system tried with 48 students; it sends an unknown phone to the teacher for approval instead of refusing it
- [Wi-Fi logs and student attendance](https://arxiv.org/pdf/2005.11228)
- [Kosovo Law No. 06/L-082](https://www.dataguidance.com/sites/default/files/law_no._06_l_-082_on_protection_of_personal_data_0.pdf): the penalties chapter was not read
- [Play Integrity](https://developer.android.com/google/play/integrity/overview) and [App Attest](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity) documentation
