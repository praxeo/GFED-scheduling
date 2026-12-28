import { DurableObject } from 'cloudflare:workers';
import indexHtml from '../public/index.html';
import styleCss from '../public/style.css';
import appJs from '../public/app.js';
import icsJs from '../public/ics.js';
import faviconSvg from '../public/favicon.svg';
import { MAX_TEXT, SHIFTS, cleanName, readRequests, tidyPeople } from './read-requests.js';
import { HOME, rightAddress } from './address.js';
import { findClashes } from './clashes.js';
import { changeEmail } from './change-email.js';

const COOKIE = 'gfed';
const COOKIE_DAYS = 180;
const ADMIN_COOKIE = 'gfed_admin';
const ADMIN_DAYS = 30;
const MAX_WRONG = 20; // wrong passwords allowed per address in WINDOW (a hospital network can share one address)
const WINDOW = 15 * 60 * 1000;
const UNDO_WINDOW = 2 * 60 * 1000;
const MAIL = { quiet: 15 * 60 * 1000, most: 60 * 60 * 1000, retry: 60 * 60 * 1000 }; // email once changes stop for `quiet`, or `most` after the first one

const nameKey = (s) => s.toLowerCase();

/* ---------- The calendar. One instance, one request at a time, so "who was first" is never ambiguous. ---------- */
export class Calendar extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.mail = MAIL;
    // A name taken off a shift is marked removed, not deleted. That gives the change log and lets Undo restore its place.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS claims (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day TEXT NOT NULL, shift TEXT NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL,
        added_at INTEGER NOT NULL, removed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS claims_day ON claims (day);
      CREATE UNIQUE INDEX IF NOT EXISTS claims_active ON claims (day, shift, key) WHERE removed_at IS NULL;
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
      INSERT OR IGNORE INTO meta VALUES ('rev', 0);
      CREATE TABLE IF NOT EXISTS wrong_passwords (ip TEXT NOT NULL, at INTEGER NOT NULL);
    `);
    // Added after the first release, so a calendar that already has shifts in it gets the columns here.
    const have = this.sql.exec(`PRAGMA table_info(claims)`).toArray().map((c) => c.name);
    for (const col of ['added_by_admin', 'removed_by_admin']) {
      if (!have.includes(col)) this.sql.exec(`ALTER TABLE claims ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
    }
  }

  rev() { return this.sql.exec(`SELECT v FROM meta WHERE k = 'rev'`).one().v; }
  /** Call after saving any change, in the same step. `now` is the time the change was saved with: a later one would leave that change out of the email. Without NOTIFY_EMAIL, nobody is emailed. */
  changed(now = Date.now()) {
    this.sql.exec(`UPDATE meta SET v = v + 1 WHERE k = 'rev'`);
    if (!this.env.NOTIFY_EMAIL) return;
    this.sql.exec(`INSERT OR IGNORE INTO meta VALUES ('mail_since', ?)`, now);
    this.ctx.storage.setAlarm(Math.min(this.mailSince() + this.mail.most, now + this.mail.quiet));
  }
  /** When the first change nobody has been emailed about was made, or undefined. */
  mailSince() { return this.sql.exec(`SELECT v FROM meta WHERE k = 'mail_since'`).toArray()[0]?.v; }

  /** Sends the email about recent changes. What was changed and then put back is left out. */
  async alarm() {
    const since = this.mailSince(), to = this.env.NOTIFY_EMAIL;
    if (since === undefined || !to) return;
    const now = Date.now(), rev = this.rev(), mail = changeEmail(this.changesSince(since));
    try {
      if (mail) await this.env.EMAIL.send({ to, from: { email: `calendar@${HOME}`, name: 'Gardendale calendar' }, ...mail });
    } catch (e) {
      console.error('Change email failed:', e?.code || e?.message);
      await this.ctx.storage.setAlarm(Date.now() + this.mail.retry); // still waiting, so the next try covers these changes too
      return;
    }
    // Someone may have changed a shift while it was sending. That change has set its own alarm.
    if (this.rev() === rev) this.sql.exec(`DELETE FROM meta WHERE k = 'mail_since'`);
    else this.sql.exec(`UPDATE meta SET v = ? WHERE k = 'mail_since'`, now);
  }
  changesSince(since) {
    const read = (where, by) => this.sql.exec(`SELECT day, shift, name, key, ${by} AS admin FROM claims WHERE ${where} ORDER BY day, id`, ...Array(where.split('?').length - 1).fill(since)).toArray();
    const took = read('added_at >= ? AND removed_at IS NULL', 'added_by_admin'), gave = read('added_at < ? AND removed_at >= ?', 'removed_by_admin');
    const id = (r) => `${r.day}|${r.shift}|${r.key}`, both = new Set(gave.map(id)); // gave it back, then took it again: no real change
    for (const k of [...both]) if (!took.some((r) => id(r) === k)) both.delete(k);
    const news = took.filter((r) => !both.has(id(r))), shared = {};
    for (const r of news) { const names = this.namesOn(r.day, r.shift); if (names.length > 1) shared[`${r.day}|${r.shift}`] = names; }
    const fresh = new Set(news.map(id)), months = [...new Set(news.map((r) => r.day.slice(0, 7)))];
    const seen = new Set(), clashes = months.flatMap((m) => this.clashes(m)).filter((c) => {
      const pair = `${c.name}|${c.first}|${c.second}`, key = nameKey(c.name);
      return !seen.has(pair) && seen.add(pair) && (fresh.has(`${c.first}|${key}`) || fresh.has(`${c.second}|${key}`));
    });
    return { took: news, gave: gave.filter((r) => !both.has(id(r))), clashes, shared };
  }
  namesOn(day, shift) {
    return this.sql.exec(`SELECT name FROM claims WHERE day = ? AND shift = ? AND removed_at IS NULL ORDER BY id`, day, shift).toArray().map((r) => r.name);
  }

  /** One person on overlapping or back-to-back shifts. Looks a day past each end, so a night into the 1st counts. */
  clashes(month) {
    const rows = this.sql.exec(`SELECT day, shift, name, key FROM claims WHERE day >= date(?, '-1 day') AND day <= date(?, '+1 month') AND removed_at IS NULL ORDER BY id`, `${month}-01`, `${month}-01`).toArray();
    return findClashes(rows).filter((c) => c.first.startsWith(month) || c.second.startsWith(month));
  }

  /** The month's shifts, or null when nothing has changed since `knownRev`. */
  month(month, knownRev) {
    const rev = this.rev();
    if (knownRev === rev) return null;
    const claims = {};
    for (const r of this.sql.exec(`SELECT day, shift, name FROM claims WHERE day >= ? AND day <= ? AND removed_at IS NULL ORDER BY id`, `${month}-01`, `${month}-31`)) {
      (claims[`${r.day}|${r.shift}`] ??= []).push(r.name);
    }
    const people = this.sql.exec(`SELECT name, MIN(id) FROM claims WHERE removed_at IS NULL GROUP BY key`).toArray().map((r) => r.name);
    return { month, rev, claims, people, clashes: this.clashes(month) };
  }

  /** `sawOpen` is true when the person tapped a shift their screen showed as open. `id` is what Undo needs, or null if they were already on it. */
  add(day, shift, name, sawOpen, byAdmin = false) {
    const names = this.namesOn(day, shift), now = Date.now();
    let id = null;
    if (!names.some((n) => nameKey(n) === nameKey(name))) {
      if (sawOpen && names.length) return { result: 'taken', names };
      id = this.put(day, shift, name, byAdmin, now);
      this.changed(now);
    }
    return { result: 'added', names: names.filter((n) => nameKey(n) !== nameKey(name)), id };
  }
  put(day, shift, name, byAdmin, now) {
    return this.sql.exec(`INSERT INTO claims (day, shift, name, key, added_at, added_by_admin) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`, day, shift, name, nameKey(name), now, byAdmin ? 1 : 0).one().id;
  }

  /** Admin: adds a whole month of requests at once and skips names already on a shift. Returns the new ids, which `undoMany` takes. */
  addMany(month, people) {
    const ids = [], now = Date.now();
    for (const p of people) for (const shift of SHIFTS) for (const d of p[shift]) {
      const day = `${month}-${String(d).padStart(2, '0')}`;
      if (!this.namesOn(day, shift).some((n) => nameKey(n) === nameKey(p.name))) ids.push(this.put(day, shift, p.name, true, now));
    }
    if (ids.length) this.changed(now);
    return ids;
  }
  undoMany(ids) {
    const now = Date.now();
    for (const id of ids) this.sql.exec(`UPDATE claims SET removed_at = ?, removed_by_admin = 1 WHERE id = ? AND added_by_admin = 1 AND removed_at IS NULL`, now, id);
    this.changed(now);
  }

  /** `id` limits it to one claim, so Undo can't take off a later one. Gives back the id of the claim it removed, or null if there was none. */
  remove(day, shift, name, byAdmin = false, id = null) {
    const now = Date.now(), done = this.sql.exec(`UPDATE claims SET removed_at = ?, removed_by_admin = ? WHERE day = ? AND shift = ? AND key = ? AND removed_at IS NULL AND id = COALESCE(?, id) RETURNING id`, now, byAdmin ? 1 : 0, day, shift, nameKey(name), id).toArray()[0];
    if (done) this.changed(now);
    return { result: 'removed', id: done?.id ?? null };
  }

  /** Undo for `remove`: puts the name back in its original place in line, unless someone has signed up for the shift since. */
  restore(day, shift, name, id = null) {
    const key = nameKey(name);
    if (this.namesOn(day, shift).some((n) => nameKey(n) === key)) return { result: 'restored' };
    const last = this.sql.exec(`SELECT id, removed_at FROM claims WHERE day = ? AND shift = ? AND key = ? AND removed_at > ? AND id = COALESCE(?, id) ORDER BY removed_at DESC, id DESC LIMIT 1`, day, shift, key, Date.now() - UNDO_WINDOW, id).toArray()[0];
    if (!last) return { result: 'too_late' };
    const since = this.sql.exec(`SELECT name FROM claims WHERE day = ? AND shift = ? AND removed_at IS NULL AND added_at >= ? ORDER BY id`, day, shift, last.removed_at).toArray();
    if (since.length) return { result: 'taken', names: since.map((r) => r.name) };
    this.sql.exec(`UPDATE claims SET removed_at = NULL, removed_by_admin = 0 WHERE id = ?`, last.id);
    this.changed();
    return { result: 'restored' };
  }

  log() {
    return this.sql.exec(`
      SELECT added_at AS at, 'took' AS did, added_by_admin AS admin, name, day, shift, id FROM claims
      UNION ALL SELECT removed_at, 'gave back', removed_by_admin, name, day, shift, id FROM claims WHERE removed_at IS NOT NULL
      ORDER BY at DESC, id DESC LIMIT 300`).toArray().map(({ id, ...r }) => ({ ...r, admin: r.admin === 1 }));
  }

  /** False once an address has had too many wrong passwords recently. Counts this attempt if it was wrong. */
  allowLogin(ip, correct) {
    const now = Date.now();
    this.sql.exec(`DELETE FROM wrong_passwords WHERE at < ?`, now - WINDOW);
    if (this.sql.exec(`SELECT COUNT(*) AS n FROM wrong_passwords WHERE ip = ?`, ip).one().n >= MAX_WRONG) return false;
    if (!correct) this.sql.exec(`INSERT INTO wrong_passwords VALUES (?, ?)`, ip, now);
    return true;
  }
}

/* ---------- Password and sign-in cookie. The cookie is signed with the password, so changing it signs everyone out. ---------- */
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sameText(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}
async function sign(text, secret) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
const everyoneSecret = (passcode) => `gfed-cookie:${passcode}`;
const adminSecret = (adminCode) => `gfed-admin-cookie:${adminCode}`;

async function makeCookie(name, days, secret) {
  const expires = String(Date.now() + days * 864e5);
  return `${name}=${expires}.${await sign(expires, secret)}; Path=/; Max-Age=${days * 86400}; HttpOnly; Secure; SameSite=Lax`;
}
async function hasCookie(request, name, secret) {
  const value = (request.headers.get('Cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) || '';
  const [expires, mac] = value.split('.');
  if (!mac || !(Number(expires) > Date.now())) return false;
  return sameText(mac, await sign(expires, secret));
}

/* ---------- The page itself. Holds no schedule data, so it needs no password. ---------- */
const PAGE = {
  '/': ['text/html; charset=utf-8', indexHtml],
  '/style.css': ['text/css; charset=utf-8', styleCss],
  '/app.js': ['text/javascript; charset=utf-8', appJs],
  '/ics.js': ['text/javascript; charset=utf-8', icsJs],
  '/favicon.svg': ['image/svg+xml', faviconSvg],
};
const PAGE_HEADERS = {
  'Cache-Control': 'no-cache',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};
function servePage(request, path) {
  const file = Object.hasOwn(PAGE, path) && PAGE[path];
  if (!file) return new Response('Not found', { status: 404, headers: PAGE_HEADERS });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { ...PAGE_HEADERS, Allow: 'GET, HEAD' } });
  return new Response(request.method === 'HEAD' ? null : file[1], { headers: { ...PAGE_HEADERS, 'Content-Type': file[0] } });
}

/* ---------- Requests ---------- */
const json = (body, status = 200, cookies = []) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: [['Content-Type', 'application/json'], ['Cache-Control', 'no-store'], ['X-Content-Type-Options', 'nosniff'], ...cookies.map((c) => ['Set-Cookie', c])],
  });

function validMonth(m) { return /^20\d\d-(0[1-9]|1[0-2])$/.test(m || ''); }
function validDay(d) {
  if (typeof d !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}
async function readBody(request, max = 2000) {
  const text = await request.text();
  if (text.length > max) return null;
  try { const b = JSON.parse(text); return b && typeof b === 'object' ? b : null; } catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), move = rightAddress(url);
    if (move) return Response.redirect(move, 301);
    if (!url.pathname.startsWith('/api/')) return servePage(request, url.pathname);

    const passcode = (env.PASSCODE || '').trim();
    if (!passcode) return json({ error: 'not_set_up' }, 503); // no password set means nobody gets in

    // Admin is off until ADMIN_PASSCODE is set, and stays off if it is the same as everyone's password.
    const adminCode = (env.ADMIN_PASSCODE || '').trim();
    const adminOn = adminCode !== '' && adminCode !== passcode;

    const route = `${request.method} ${url.pathname}`;
    const origin = request.headers.get('Origin');
    if (request.method !== 'GET' && origin && origin !== url.origin) return json({ error: 'bad_origin' }, 403);

    const calendar = env.CALENDAR.get(env.CALENDAR.idFromName('gardendale'));

    if (route === 'POST /api/login') {
      const body = await readBody(request);
      if (body?.admin === true && !adminOn) return json({ error: 'no_admin' }, 503);
      const typed = String(body?.passcode ?? '').trim();
      const admin = adminOn && (await sameText(typed, adminCode));
      const correct = admin || (body?.admin !== true && (await sameText(typed, passcode)));
      if (!(await calendar.allowLogin(request.headers.get('CF-Connecting-IP') || 'unknown', correct))) return json({ error: 'too_many' }, 429);
      if (!correct) return json({ error: 'wrong' }, 401);
      const cookies = [await makeCookie(COOKIE, COOKIE_DAYS, everyoneSecret(passcode))];
      if (admin) cookies.push(await makeCookie(ADMIN_COOKIE, ADMIN_DAYS, adminSecret(adminCode)));
      return json({ ok: true, admin }, 200, cookies);
    }

    if (!(await hasCookie(request, COOKIE, everyoneSecret(passcode)))) return json({ error: 'sign_in' }, 401);
    const admin = adminOn && (await hasCookie(request, ADMIN_COOKIE, adminSecret(adminCode)));

    if (route === 'POST /api/admin-off') return json({ ok: true }, 200, [`${ADMIN_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);

    if (route === 'GET /api/month') {
      const m = url.searchParams.get('m');
      if (!validMonth(m)) return json({ error: 'bad_month' }, 400);
      const known = url.searchParams.get('rev');
      const data = await calendar.month(m, known === null ? null : Number(known));
      return data ? json({ ...data, admin }) : json(null, 204);
    }

    if (route === 'POST /api/claim') {
      const b = await readBody(request);
      const name = cleanName(b?.name);
      if (!b || !validDay(b.day) || !SHIFTS.includes(b.shift) || !name || name.length > 30) return json({ error: 'bad_request' }, 400);
      const id = b.id ?? null; // Undo names the one claim it is about
      if (id !== null && !Number.isInteger(id)) return json({ error: 'bad_request' }, 400);
      const byAdmin = b.admin === true;
      if (byAdmin && !admin) return json({ error: 'not_admin' }, 403);
      let out;
      if (b.action === 'add') out = await calendar.add(b.day, b.shift, name, b.sawOpen === true, byAdmin);
      else if (b.action === 'remove') out = await calendar.remove(b.day, b.shift, name, byAdmin, id);
      else if (b.action === 'restore') out = await calendar.restore(b.day, b.shift, name, id);
      else return json({ error: 'bad_request' }, 400);
      return json({ ...out, data: { ...(await calendar.month(b.day.slice(0, 7), null)), admin } });
    }

    if (route === 'POST /api/read-emails') { // looks only: the admin checks the answer before /api/add-many puts it on the calendar
      if (!admin) return json({ error: 'not_admin' }, 403);
      const text = (await readBody(request, MAX_TEXT * 2))?.text;
      if (typeof text !== 'string' || text.length > MAX_TEXT) return json({ error: 'too_long' }, 413);
      if (!text.trim()) return json({ error: 'bad_request' }, 400);
      let found;
      try { found = await readRequests(env.AI, text, new Date()); } catch (e) {
        console.error('Reading emails failed:', e?.message);
        return json({ error: /credit|balance|402/i.test(e?.message) ? 'no_credits' : 'ai_failed' }, 502);
      }
      if (!found) return json({ error: 'ai_failed' }, 502);
      return json({ ...found, claims: (await calendar.month(found.month, null)).claims });
    }
    if (route === 'POST /api/add-many') {
      if (!admin) return json({ error: 'not_admin' }, 403);
      const b = await readBody(request, 50000);
      if (!validMonth(b?.month)) return json({ error: 'bad_request' }, 400);
      return json({ ids: await calendar.addMany(b.month, tidyPeople(b.people, b.month)) });
    }
    if (route === 'POST /api/undo-many') {
      if (!admin) return json({ error: 'not_admin' }, 403);
      const ids = (await readBody(request, 50000))?.ids;
      if (!Array.isArray(ids) || !ids.every(Number.isInteger)) return json({ error: 'bad_request' }, 400);
      await calendar.undoMany(ids);
      return json({ ok: true });
    }

    if (route === 'GET /api/log') return json(await calendar.log());

    return json({ error: 'not_found' }, 404);
  },
};
