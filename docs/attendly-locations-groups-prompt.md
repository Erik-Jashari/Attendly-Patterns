# Attendly: locations, departments and groups

The admin should set up the university once (locations, rooms, departments, directions, groups, courses) and then only pick from lists when planning lectures. Sessions must also know which groups they are for, so a student who follows a lecture with another group is counted correctly and never punished for it.

Two people build this. **Step 1 comes first and is merged to `main`. Then Part A and Part B run at the same time.** Do only the step or part you were asked to do.

## How it works today

- `Room` has a unique `name`, a free-text `building` and its own GPS point. The admin types all of it for every room, and D101 cannot exist in two cities.
- `User.program` and `User.department` are free text. Directions and groups do not exist.
- The timetable form (`AdminTimetablePage`) picks course, professor and room from three long, unrelated lists.
- A session belongs to a course, not to a group. When it closes, `createAbsentForMissing` marks **every** student of the course absent. With groups, that would punish the group that has its lecture on another day.

## The rules

### Locations and rooms

| Location | Group names start with |
|---|---|
| UBT Dukagjini (the Prishtina campus) | G |
| UBT Ferizaj | GF |
| UBT Peja | GP |
| UBT Prizren | GPZ |

- A location has a name, one GPS point with a radius that covers the whole campus, and a group prefix. The scan location check uses the location of the session's room. Rooms have no GPS point of their own any more.
- Rooms belong to a location and are named D plus three digits (D101). Suggest that format, but do not force it. The same name may exist in two locations.

### Departments, directions and groups
- A department has years. A year may have directions; if not, its groups sit directly under the year.
- "Shkenca Kompjuterike dhe Inxhinieri", year 3, has five directions:
  1. Inxhinieri e Sistemeve Softuerike (G1a, G6a)
  2. Inxhinieria e të Dhënave & Inteligjenca Artificiale (G2a, G4a)
  3. Siguria Kibernetike (two groups)
  4. Inxhinieri e Komunikimit (one group)
  5. Programimi në Web & Mobile (one group)
- A group belongs to one location, one department and year, and one direction if the year has them. A group may also have none, like GFE at UBT Ferizaj. The groups above are all at UBT Dukagjini.
- Group names change often and follow no fixed rule. The form fills in the location's prefix and the admin types the rest. **Never work out the location from the name:** "GPZ1" also starts with "GP".

### Courses and students
- A course is assigned to groups. Picking a year or a direction selects all its groups at once. Electives work the same way.
- **The same course is one `Course` everywhere**, also across directions and cities, never a copy. In year 3, about 4 courses are shared by all directions in semester 5 and 2 in semester 6. The admin controls this.
- Lecture and exercise are two separate courses: "Entry to Java" and "Entry to Java (ushtrime)". Each has its own sessions and its own absence count. When creating a course, a checkbox creates the exercise course too, with the same groups.
- Each student has one home group and is enrolled in all of that group's courses. Changing the student's group, or the group's courses, updates the enrollments.

### Lessons
- One lesson can have several groups, usually 2 or 3 small ones, also from different directions. Same course, professor, room, day and time means **one** lesson and one QR code. If the admin enters such a lesson again for another group, add the group to the existing lesson instead of reporting a clash.
- Room and professor clashes are still refused. A group cannot be in two lessons at once either.

### Following a lecture with another group
- A student may scan in any session of a course they are enrolled in, also with another direction, professor or city. A student who is not enrolled is still refused.
- This visit replaces their own group's session of the **same course in the same week (Monday to Sunday)**. One visit replaces one session. Keep this rule in its own class so we can change it later.
- Visit before their own session: no absence is created when their own session closes. Visit after it: the absence is replaced.
- Their own session then shows "followed with group G6a, Prof. X, 12.01.2027" and does not count toward the absence limit.
- If the visit is rejected in review or changed to absent by hand, the absence comes back.
- Attending both sessions counts once. If their own group had no session that week, the visit still counts as attended. An excused absence stays excused.
- Two missed sessions in one week and one visit: the visit replaces the earlier one, the other stays an absence.
- A visit that comes before the student's own session: when that session closes, it is saved as "followed with another group" (`COVERED`), not as an absence.
- A scan that waits for review replaces the absence until the professor rejects it.
- A student enrolled by hand whose home group does not take the course (for example, repeating it): their scans count, but sessions with groups never mark them absent.
- When a student's group changes, they leave the old group's courses. Their attendance history stays, and so do courses added by hand.
- The same group name in two places in a CSV: the row is an error unless the file also has a "lokacioni" (or "viti") column.
- Save the student's home group on the attendance record, so a later group change does not alter old records.

## Step 1: shared base (one person, first)

1. The whole database change for all the rules above, in one migration that keeps existing data. Each different `building` becomes a location. Match `program` and `department` where possible. A session without groups keeps working for the whole course, as today.
2. Locations and rooms, finished: admin pages, the location check and tests.
3. `ClassSession` gives its groups and location, so both parts can use them.
4. A seed that both parts can test with: the four locations, the five directions with their groups, a shared course with two professors, a course with exercises, a lesson with two groups, and one student who followed a lecture with another group. Keep the GPS points of Ferizaj and Dukagjini from today's seed. Leave Peja and Prizren empty until we have them. Ask me for the missing group names.

Show me the plan and the exact `schema.prisma` and `app.js` diffs first, and wait for my OK. After Step 1 is merged, nobody changes `schema.prisma` without telling the other person.

## Part A: groups, scanning and visits

- Admin pages for departments, years, directions and groups: add, edit, delete.
- Courses assigned to groups, the exercise checkbox, and the student's home group in the user form and CSV import.
- Live list sorted by group, with a heading and a count per group. Students from elsewhere go under "other groups", with their home group, direction and usual professor for that course.
- Visits and absences, as in the rules. After scanning, the student sees that the lecture was counted and that it was with another group.
- Files: `common/admin` and the attendance module.

## Part B: timetable, sessions and reports

- The lesson form goes from the top, and each choice filters the next: location → room → department → year → direction → group(s) → course → professor → day and time. Use it for weekly lessons and one-off sessions. Only courses that all chosen groups share can be picked.
- The "12 / 40" counter and cancellation notices cover the session's groups, not the whole course.
- `CourseSecurity` is saved per course, so two professors sharing a course would overwrite each other's scan rules. Make it per professor and course.
- Reports cover the groups the professor teaches, sorted by group, with group and direction columns.
- Exports get a new list with one row per student per session: date, course, student, home group, group they followed it with, professor, status. Today's export only has totals per student.
- Both professors see a visit. In the other professor's report the student is a guest and does not change the group's percentage.
- Absence limit warnings and justifications go to the professor of the student's home group, not to every professor of the course.
- Files: the sessions, reports, justifications and notifications modules.

## These must work (write tests for them)

| Case | Part | Result |
|---|---|---|
| G1a's session closes; G6a has the same course on Thursday | A | Nobody in G6a is marked absent |
| A G1a student misses Monday and scans with G6a on Thursday | A | Monday's absence is replaced |
| The visit comes before their own session | A | No absence is created |
| The professor rejects the visit | A | The absence comes back |
| The student visits the lecture but misses the exercise | A | The exercise is still an absence |
| The visit is in a different week | A | Saved, but the absence stays |
| A Ferizaj student scans in a Dukagjini session | A | Accepted; the location check uses Dukagjini |
| Two groups from different directions in one lesson | A + B | One QR code, two sorted groups, no guests |
| A visit in the export | B | Shown to both professors, percentage unchanged for the guest's group |

## Working together

- Part A and Part B each get their own branch from `main` after Step 1. Merge both by Sunday 27 December, so Monday is for testing. We present on Tuesday 29 December.
- Work in small pieces. The app must work after each one, and I want to try it before you continue.
- If time runs short, these can wait: the new list in PDF and CSV (Excel first) and group numbers in the admin overview.
- Deleting something that is in use is refused with a clear message, like rooms today.
- Use the existing patterns, and name any new one in `CHANGES.md` with the reason for it.
- If something is unclear or conflicts with the code, ask me instead of guessing.
