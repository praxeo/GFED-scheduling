# GFED schedule: project notes

Updated 2026-12-28. `README.md` covers setup.

## This repository is public

Never commit real physician names, real schedules, emails, the password, or any key. Tests and examples use made-up names only. Check the repository's visibility before assuming this has changed.

## What it is for

The full-time physicians pick their shifts first, and the main scheduler fills the rest from a larger pool. Requests arrive as separate emails, so nobody can easily see which shifts are still open. This is one shared calendar everyone fills in, very easy to read, that outputs a plain list.

## Settled by the owner

- A custom web page on Cloudflare, behind one shared password. No accounts.
- The name is `gfedschedule`.
- Four shifts, every day of the year: Day (D1) 6a-4p, D2 10a-8p, Evening 4p-2a, Night 8p-6a.
- People type their last name.
- One person per shift. Nobody can add a second name, and neither can the admin: whoever is on the shift has to come off first. The server enforces it (`add`, `addMany` and `restore` in `src/worker.js`). This replaced an earlier rule that let a colleague add a second name.
- No points, no game, no scoreboard. Instead: hours, a D1/D2/E/N breakdown, and weekends.
- It must output a list that can be copied and sent to the main scheduler. That is the main point: the scheduler asked for it.
- The open shifts are listed wherever the totals are: under the month grid on a computer, and in the Totals tab.
- The owner is emailed when shifts change.
- Taking a shift that overlaps another of your own, or leaves less than 10 hours between the two, shows a note at the bottom of the screen for 12 seconds. It never blocks anything. The 10 hours is the owner's (`OFF` in `src/clashes.js`): it covers Evening then the next Day or D2, Night then D2 that morning, and Day then Night. Exactly 10 hours is fine.
- **Edit** (change anyone's shifts) is visible to everyone and asks for the admin password. **Add from emails** shows only while editing. The owner wants the password to guide people to the right features. Strict security is not the goal.
- The admin can paste an email thread and have it fill the calendar. The owner ruled out GPT-OSS 120B for this. It uses Claude, through Cloudflare. A smaller Claude model was tried first and sometimes dropped a whole person, so do not move down to save money: a thread costs about two cents.
- Open shifts are green so they stand out. Taken shifts are plain, and your own are blue: a soft blue fill, a stronger blue border and dark blue semibold text, in the list, the month grid and Totals alike. With no name typed, nothing is blue.
- Once a name is typed, one line under it sums up their month (`renderMine`). It is a line, not a card or a dashboard.
- **Export my shifts** makes a calendar file of that person's shifts for the month on screen. It has to say they are requests, not the final schedule. It is a one-time file, not a subscription: the owner was offered a link that updates itself and chose to leave it for now.
- Taking or giving back a shift shows a message with **Undo** for 8 seconds. No "are you sure" boxes. Undo must never displace someone who took the shift in the meantime.
- Not wanted: rest-period rules beyond the existing note, deadlines or countdowns, automatic scheduling, accounts, or a redesign.
- It has to be accessible: aim for WCAG 2.1 level AA, which is what the ADA rule for state and local governments uses. Names stay left-aligned in their boxes, under their headings, as W3C advises for tables.
- Keep it to one simple screen. An early version with per-person colors, swap requests and warnings was rejected as far too complex.

## Choices made while building, not confirmed

- Weekend counts shifts that start on Saturday or Sunday. Friday evening and night do not count. It counts shifts, not weekends, so the line under the name says "4 weekend shifts" (on a phone, "4 weekend").
- The line under the name replaced a strip that also showed D1, D2 and E. Those are in Totals.
- A shift that already had two names before the one-person rule keeps both until someone takes one off. Until then it counts toward both people's totals and is flagged in the list. Nothing on the live calendar was removed automatically.
- The page opens on the month people are requesting now, which the owner sets (`REQUESTING` in `public/app.js`). Once that month arrives, it opens on next month instead. The arrows reach any month.
- Totals are listed alphabetically, never ranked.
- Open shifts are listed by shift, not by day, so they take four lines however many there are. Three or more dates in a row are joined up (`ranges`). The list for the scheduler spells them out the same way.
- On screens 1160 px or wider, a month grid sits beside the list (`renderSide`): open, taken and yours for each day's four shifts. Tapping a day goes to it in the list. It never changes a shift. Everyone's totals sit under the grid, which the owner asked for. They and the open shifts are the same as in the Totals tab (`totalsTable`, `openList`), and are left out there while that tab is open. Phones and narrow windows show neither.
- On windows wider than 1728 px (bigger than a large laptop) the calendar and the panel beside it grow with the window, and the text up to an eighth. The owner uses a very wide monitor and asked for it. Smaller screens keep their widths.
- On phones (620 px and narrower) the page is pared down: Edit is a text button beside the title, the instructions give way to the line of totals once a name is typed, Export is an icon, the calendar runs edge to edge, and only open shifts and your own have a box. The owner asked for an easier phone screen. The details are the builder's.
- Shift boxes are 32 px tall for a mouse and 38 px for fingers (phones and tablets). They were 40 and 42, the owner found that too big, and 28 and 36 too small.
- No days-off markers.
- The list ends with anyone who has less than 10 hours between two shifts, and leaves that part out when there are none.
- One email covers a burst of changes. It goes out 15 minutes after the last change, or an hour after the first. Anything changed and then put back is left out, and if nothing is left there is no email. The admin's own changes are included and say so.
- Requests added from emails go on in the order the emails were sent. A shift two people asked for goes to whoever asked first. The admin sees who misses out before adding anything.
- Two spellings of a name count as two people. Capitals and extra spaces are ignored.

## How it works

- `public/`: the page. Plain HTML, CSS and JavaScript with no build step. The files are bundled into the Worker as text and it serves them itself (`PAGE` in `src/worker.js`), so a new file has to be added there.
- `SHIFTS` in `public/app.js` holds each shift's start and length, and the times on the page come from it. `src/clashes.js` has the same numbers for the server. A test checks they agree.
- `public/ics.js` writes the calendar file, in the browser. Its type must be exactly `text/calendar`: with a charset added, iPhones have refused it. The same shift and name always get the same UID, so adding a file twice should not double it. A file is a snapshot: a shift given back later stays in the person's own calendar.
- `src/worker.js`: the server. One Durable Object holds the whole calendar in SQLite and handles one request at a time, so who was first is never ambiguous.
- Kept for accessibility, and easy to break: color is never the only sign of open, taken or yours; the message with Undo waits while someone's pointer or keyboard is on it; the boxes around messages (`role="status"`) are always on the page, or screen readers miss them; shifts scroll clear of the headings (`scroll-margin-top`); and the date column can wrap when someone widens the text spacing.
- A tap on a shift the screen showed as open is refused if someone took it in the meantime, and the person is told who.
- A removed name is marked removed, not deleted. That feeds "Recent changes" and lets Undo put it back.
- Undo names the one claim it is about (`id` in `/api/claim`), so it can't reverse a later change. Putting a name back is refused if someone else has the shift, and the person is told who. A tap that changed nothing offers no Undo.
- The page checks for changes every 10 seconds in use, every minute when idle, and never when hidden.
- The calendar lives at gfedschedule.com, bought through Cloudflare Registrar and attached by `routes` in `wrangler.jsonc`. Its `workers.dev` address still works, with the same data, in case a work network blocks a new domain. `src/address.js` sends www and plain http to https://gfedschedule.com, because the sign-in cookie needs https.
- The sign-in cookie lasts 180 days and is signed with the password, so changing the password signs everyone out. Twenty wrong tries from one address in 15 minutes locks that address out for up to 15 minutes.
- If `PASSCODE` is missing, the server refuses everyone.
- To check the live site signed in, Claude reads the shared password from the environment variable `GFED_PASSWORD`, which the owner sets in the cloud environment's settings. If it is not set, ask the owner once, at the start. Never write its value anywhere. On the live calendar, only look: never add or remove a shift there to test something.
- Admin mode uses a second secret, `ADMIN_PASSCODE`, and a second cookie that lasts 30 days. It stays off if that secret is missing or the same as `PASSCODE`. Giving the password only unlocks editing. While **Edit** is on, a tap on any shift opens a box to take the name off or, once it is open, put one on, and "Recent changes" says the admin did it.
- Without the admin password, people can still change a colleague's shifts by typing that colleague's name. There are no accounts, so the server cannot tell who is who.
- Reading emails (`src/read-requests.js`) only looks. It returns a list, the admin checks it, and a separate request adds it. The answer is cleaned up before use: only real days in that month, each person and day once.
- The page also compares the names on the emails' "From:" lines with the AI's list, without using the AI, and tells the admin about anyone missing.
- The emails are not saved anywhere by this app, and the call asks Cloudflare not to log them (`collectLog: false`). Keep it that way.
- `src/clashes.js` finds shifts that overlap or are too close together, for the note, the list and the email. The server does it because a month's first and last days need the day next to them.
- `src/change-email.js` writes the email. The calendar's Durable Object sends it from an alarm (`changed()` sets it, `alarm()` sends). The address is the secret `NOTIFY_EMAIL`, so it stays out of this repository. If sending fails, it tries again every hour with everything not yet told.
- `dev/fake-ai.js` runs the real server with a stand-in AI, and keeps emails in memory (`/dev/mail`) instead of sending them. `/dev/second-name` makes a shift with two names, to check the old ones. It must stay out of `test/`, because `node --test` runs every file in there.
