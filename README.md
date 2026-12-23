# GFED schedule

A shared shift-request calendar for the Gardendale Freestanding Emergency Department.

Physicians open one link, type the shared password and their name, and tap the shifts they want. Everyone sees the same calendar. Totals show each person's shifts, hours, D1/D2/E/N breakdown and weekend shifts. The List tab turns the month into plain text for the scheduler.

## Put it online (once)

1. Merge this code into `main`.
2. In the Cloudflare dashboard, open **Workers & Pages**, choose **Create application**, then **GitHub**, and pick this repository.
3. Change the project name to exactly `gfedschedule`. The build fails if it doesn't match. Leave the build command empty and the deploy command as `npx wrangler deploy`, then choose **Save and Deploy**.
4. In the new Worker, open **Settings**, then **Variables and Secrets**. Add a **Secret** named `PASSCODE` with the password you want, and deploy.

Until `PASSCODE` is set, nobody can get in. After this, every change merged into `main` goes live by itself.

**To change the password**, edit `PASSCODE`. Everyone is signed out and needs the new one.

## Work on it

```
npm install
echo 'PASSCODE=anything' > .dev.vars
npm run dev
npm test
```
