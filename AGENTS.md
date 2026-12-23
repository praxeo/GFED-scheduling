# GFED scheduling: project notes

Updated 2026-12-23.

## This repository is public

Never commit real physician names, real schedules, emails, the passcode, or any key. Sample data uses "Dr. A" to "Dr. E" only. Check the repository's visibility before assuming this has changed.

## What it is for

The full-time physicians pick their shifts first, and the main scheduler fills the rest from a larger pool. Requests currently arrive as separate emails, so nobody can easily see which shifts are still open. The replacement is one shared calendar everyone fills in, very easy to read, that outputs a plain list.

## Settled

- A custom web page, not a spreadsheet or form.
- Four shifts, every day of the year: Day 6a-4p, D2 10a-8p, Evening 4p-2a, Night 8p-6a.
- People type their name. No accounts.
- You can add your name to a shift a colleague already has. The list flags shared shifts.
- Points for taking open shifts. No scoreboard or ranking.
- It must output a list that can be copied.
- Keep it to one simple screen. An earlier version with a summary tab, per-person colors, swap requests and warnings was rejected as far too complex.

## Shown in mockup v4, not yet confirmed

- Empty shifts say "Open"; a colleague's shift shows only their name.
- The point count beside the name box: shifts this month where the typed name is first. It is not private, because typing a colleague's name shows theirs.
- The list format: by physician, then shift type, then dates.

## Assumed, needs confirming before launch

- Each shift is worked by exactly one physician. Everything about shared shifts depends on this.
- Where it is hosted, and whether a shared passcode is enough.
- The director will use the link in place of emails.

## Open, with a workable default

- Whether sign-up order counts when two names are on one shift (default: show the order, decide nothing).
- Marking days off (default: not supported).
- Warning when one person takes overlapping shifts (default: none).
- Which month opens first (default: next month; the mockup's fixed February 2027 is only a sample).
- Two spellings of one name, or two people with the same name.

## What the real version must handle that the mockup does not

- Remember the typed name on each device, and show other people's changes without a reload.
- Two people tapping the same open shift at once: the server decides who was first.
- Undo must reverse only that person's change. The mockup restores the shift's whole earlier list, which would erase a name someone else added in between.
- Anyone can type any name, so keep a record of additions and removals.
- Say clearly when a save fails.

## Files

- `mockups/mockup-v4.html`: the current mockup, one self-contained file. Delete it once the real page exists.
