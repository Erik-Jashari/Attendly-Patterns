# Attendly: professor rules, bans, payments and the automatic timetable

This continues `docs/attendly-locations-groups-prompt.md`. Its rules still apply. Do only the step or part you were asked to do.

| Piece | What | When |
|---|---|---|
| Step 2 | Database for everything below | First, merged to `main` alone |
| Part C | Assistants, bans, payment warning | After Step 2, at the same time as Part B |
| Part D | Automatic 12 weeks, moving lessons, absence limits | After Step 2 **and** Part B are merged, because it changes the same files |

## What already works, do not rebuild it

- A professor can teach several courses, and a course can have several professors.
- "Gjenero seancat" creates a semester's sessions from the weekly lessons and skips holidays.
- The professor or the admin can cancel a session with a reason, and the students are told.
- `CourseSecurity` keeps scan rules per professor and course.

## The rules

### Assistants
- An assistant has the same permissions as a professor and can be assigned to any course and lesson, usually the exercises.
- Keep the role `PROFESSOR` and add a staff type: professor or assistant. **Do not add a new role:** every permission check uses `PROFESSOR`, and one forgotten check would lock assistants out.
- The admin picks the type in the user form. "Asistent" is shown wherever the person's name or role appears: account header, user list, lesson form, reports and exports.

### Bans
- A professor can ban a student from their own sessions of one course. The student can still follow the course with another professor.
- The button is in the live list and in the student list of the report. A popup asks for the reason (3–300 characters), says that the student will see it, and asks to confirm.
- A banned student who scans is refused and reads who banned them and why. The professor sees the attempt right away in the list of suspicious scans.
- The ban starts immediately and lasts until the professor or an admin lifts it, also with a confirmation. The student is notified of both. Both go in the audit log.
- Attendance from before the ban stays as it was. Sessions missed because of the ban are normal absences, but they send no limit warning.
- Make it a new `ScanRule`, right after `EnrollmentRule`, so a refused scan never registers a phone.

### Payment warning
- The admin marks a student as behind on payment in the user form, or for many students with a CSV of student numbers. Show how many students will change before saving. Store only yes or no, never amounts.
- **The student can always scan.** The attendance is saved first. Then the student sees a warning next to the success message, and also on "Prezenca ime", until the admin removes the mark.
- Only the student and the admin see it. Professors, the live list, the projector view, reports and exports never show it.

### Automatic timetable
- A semester has a number of teaching weeks, 12 by default. Sessions are created for that many weeks from the semester's start date (12 weeks = 84 days, so every weekday comes exactly 12 times). Holidays are skipped and not added at the end. The semester's end date can be later, for exams.
- Saving a lesson creates all its sessions at once. Changing or deleting it updates the future ones. Changing the start date, weeks or holidays updates them too. Remove the "Gjenero seancat" button.
- Sessions that were opened, closed or cancelled are never changed. Existing semesters keep the sessions they have.

### Moving a lesson (admin)
- The admin picks a lesson, the new day, time and room, the week it starts, and how long: 1 week, several weeks, or the rest of the semester. After a temporary move, the lesson goes back to its normal time by itself.
- A moved session stays in its own week (Monday to Sunday), because visits to other groups are matched by week. For another week, the admin cancels it and adds a "Seancë e veçantë".
- Refuse the move if the room, the professor or one of the groups is busy, and say with what and when.
- The professor and the students of the lesson's groups get one notification with the old and the new time, not one per week.
- The timetable shows moved sessions with a "E zhvendosur" label and their normal time.

### Absence limits per professor
- For each of their courses, a professor picks one: the course's limit (the admin's number, as today), their own number, or no limit. Put it on the page with their scan rules.
- **No limit:** absences are still recorded and shown, but nobody gets a warning, and the student does not appear as near or over the limit anywhere.
- The limit that counts for a student is the one of the professor who usually teaches their home group that course. `findUsualProfessors` already finds that person.
- A change counts from now on. Changing the limit sends no notifications by itself.

## Step 2: database

Show me the exact `schema.prisma` diff and wait for my OK. One migration that keeps existing data, plus seed data: an assistant who holds the exercises, a banned student, a student behind on payment, a lesson moved for one week, and a professor with no limit.

## Easy to miss

- **Moved sessions coming back twice.** A session is unique by lesson and date. If Monday's session moves to Wednesday, the next automatic run sees an empty Monday and creates it again. Store the original date and use that for the check.
- **Clashes.** Today only weekly lessons are compared with each other. One-off and moved sessions must be checked against the real sessions of that day.
- **The professor is told only when absences equal the limit + 1.** If the limit goes from 5 to 2 while a student has 4, that never happens. Tell the professor once, at the next absence over the limit.
- **Limits of 0 and 1.** `limitStatus(0, 1)` returns WARNING today, so students with no absences would show as near the limit.
- `course.maxAbsences` is read in many places: reports, at-risk list, exports, "Prezenca ime", the admin overview and `AbsenceLimitWarner`. All must use the professor's limit.
- **A banned student who is already marked** must not get around the ban through the exit scan or the second check.

## These must work (write tests for them)

| Case | Part | Result |
|---|---|---|
| An assistant opens a session, marks by hand and exports | C | Works like for a professor |
| A banned student scans | C | Refused with the reason, no phone registered, professor sees the attempt |
| The same student scans in another professor's session of that course | C | Accepted |
| A student behind on payment scans | C | Marked present, then warned; the professor sees nothing about it |
| The admin saves a new Monday lesson | D | 12 sessions, fewer only for holidays |
| A lesson moves for one week, then the timetable updates again | D | One moved session, no duplicate, normal time the week after |
| A lesson moves for the rest of the semester | D | Past sessions unchanged, all later ones moved |
| A move into a room that is busy | D | Refused, with the lesson that is there |
| Two professors share a course, one has no limit | D | Only the other one's students get warnings |

## Working together

- Each part gets its own branch from the newest `main`. After Step 2, nobody changes `schema.prisma` without telling the other person.
- Work in small pieces, in the order above. The app must work after each one, and I want to try it before you continue.
- We present on Tuesday 29 December. If time runs short, leave out moving a lesson for several weeks first, then the CSV for payments.
- If something is unclear or conflicts with the code, ask me instead of guessing.
