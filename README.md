# GFED schedule

A shared shift-request calendar for the Gardendale Freestanding Emergency Department.

The calendar is at https://gfedschedule.com. Physicians open one link, type the shared password and their name, and tap the shifts they want. Each shift takes one person. Everyone sees the same calendar. Totals show each person's shifts, hours, D1/D2/E/N breakdown and weekend shifts, with the shifts still open listed underneath. Your own shifts are blue, and **Export my shifts** puts them in Apple, Google or Outlook calendar. The List tab turns the month into plain text for the scheduler, and points out anyone with overlapping shifts or less than 10 hours between them.

## Where it runs

It is a Cloudflare Worker named `gfedschedule`. The shared password is a **Secret** named `PASSCODE` in the Worker's **Settings**, under **Variables and Secrets**. Until it is set, nobody can get in.

**To change the password**, edit `PASSCODE`. Everyone is signed out and needs the new one.

**Edit** is on the page for everyone, but needs the admin password. That is a second **Secret** named `ADMIN_PASSCODE`, and it must be different from `PASSCODE`. A device that has given it is not asked again for 30 days, unless someone uses the link at the bottom of the page. **Edit** lets you change who is on any shift, and shows the **Add from emails** button.

For **Add from emails**, paste an email thread of shift requests, check what was found, and one tap puts it all on the calendar. A Claude model reads the emails through Cloudflare, paid from the account's **AI Gateway** credits (**Credits Available**, **Manage**, **Top-up credits**). It costs about two cents a thread. Without credits, only this button stops working.

**Emails about changes** go to the address in a third **Secret**, `NOTIFY_EMAIL`. Without it, nobody is emailed. Changes made close together share one email, sent 15 minutes after the last one. The address must first be added and verified in Cloudflare under **Email Service**, **Email Routing**, **Destination Addresses**, and gfedschedule.com must be set up under **Email Sending**. Emails to a verified address are free.

**To publish a code change**, run `npm run deploy` with a Cloudflare login or API token. Merging into `main` does not publish anything by itself unless this repository is connected under the Worker's build settings.

## Work on it

```
npm install
echo 'PASSCODE=anything' > .dev.vars
npm run dev
npm test
```

`npm run dev` and the tests use a stand-in AI (`dev/fake-ai.js`) that is free and answers with whatever is pasted.
