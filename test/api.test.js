// Runs the real Worker locally and checks the rules people will rely on. Made-up names only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { senders } from '../src/read-requests.js';
import { rightAddress } from '../src/address.js';
import { findClashes } from '../src/clashes.js';
import { changeEmail } from '../src/change-email.js';

const PORT = 8799, BASE = `http://127.0.0.1:${PORT}`, PASS = 'made-up-pass', ADMIN = 'made-up-admin';
let server, dir, cookie, adminCookie;

const call = (path, { body, headers = {}, auth = true } = {}) => fetch(BASE + path, {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { 'Content-Type': 'application/json' }), ...(auth && cookie && { Cookie: cookie }), ...headers },
  body: body && JSON.stringify(body),
});
const claim = async (action, day, shift, name, id) => (await call('/api/claim', { body: { action, day, shift, name, id } })).json();
const oldSecondName = (day, shift, name) => call('/dev/second-name', { body: { day, shift, name } }); // as the calendar allowed before each shift took one person
const cookiesFrom = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const asAdmin = (body, jar = adminCookie) => call('/api/claim', { auth: false, headers: { Cookie: jar }, body: { admin: true, ...body } });
const month = async (m) => (await call(`/api/month?m=${m}`)).json();

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'gfed-'));
  server = spawn('npx', ['wrangler', 'dev', 'dev/fake-ai.js', '--local', '--port', PORT, '--persist-to', dir, '--var', `PASSCODE:${PASS}`, '--var', `ADMIN_PASSCODE:${ADMIN}`, '--var', 'NOTIFY_EMAIL:owner@example.com', '--show-interactive-dev-session=false'], { detached: true, stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  for (let i = 0; i < 120; i++) { try { await fetch(BASE); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const res = await call('/api/login', { body: { passcode: PASS } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => { try { process.kill(-server.pid); } catch { /* already gone */ } rmSync(dir, { recursive: true, force: true }); });

test('the page and its files are served, with the security headers', async () => {
  for (const [path, type, file] of [['/', 'text/html', 'index.html'], ['/style.css', 'text/css', 'style.css'], ['/app.js', 'text/javascript', 'app.js'], ['/ics.js', 'text/javascript', 'ics.js'], ['/favicon.svg', 'image/svg+xml', 'favicon.svg']]) {
    const res = await call(path, { auth: false });
    assert.equal(res.status, 200, path);
    assert.ok(res.headers.get('content-type').startsWith(type), path);
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(res.headers.get('x-robots-tag'), /noindex/);
    assert.equal(await res.text(), readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8'), path);
  }
  for (const path of ['/nope', '/_headers', '/constructor', '/src/worker.js']) assert.equal((await call(path, { auth: false })).status, 404, path);
});

test('nothing is readable or writable without the password', async () => {
  assert.equal((await call('/api/month?m=2027-01', { auth: false })).status, 401);
  assert.equal((await call('/api/log', { auth: false })).status, 401);
  assert.equal((await call('/api/claim', { auth: false, body: { action: 'add', day: '2027-01-01', shift: 'D', name: 'Dr. A' } })).status, 401);
  assert.equal((await call('/api/login', { auth: false, body: { passcode: 'nope' } })).status, 401);
  const [expires, mac] = cookie.split('=')[1].split('.');
  for (const forged of [`${Number(expires) + 1}.${mac}`, `${expires}.${'0'.repeat(64)}`, `${expires}.`, `1.${mac}`]) {
    assert.equal((await call('/api/month?m=2027-01', { auth: false, headers: { Cookie: `gfed=${forged}` } })).status, 401, forged);
  }
});

test('another website cannot make changes', async () => {
  const res = await call('/api/claim', { headers: { Origin: 'https://example.com' }, body: { action: 'add', day: '2027-01-01', shift: 'D', name: 'Dr. A' } });
  assert.equal(res.status, 403);
});

test('a shift takes one person, and opens again once it is given back', async () => {
  const at = ['2027-02-01', 'D'], on = async () => (await month('2027-02')).claims[at.join('|')];
  assert.equal((await claim('add', ...at, 'Dr. A')).result, 'added');
  for (const sawOpen of [undefined, true, false]) { // a page from before this rule sent false to add a second name
    const out = await (await call('/api/claim', { body: { action: 'add', day: at[0], shift: at[1], name: 'Dr. B', sawOpen } })).json();
    assert.deepEqual([out.result, out.names, out.data.claims[at.join('|')]], ['taken', ['Dr. A'], ['Dr. A']]);
  }
  await claim('remove', ...at, 'dr. a');
  assert.equal(await on(), undefined);
  assert.equal((await claim('add', ...at, 'Dr. B')).result, 'added');
  assert.deepEqual(await on(), ['Dr. B']);
});

test('a shift that had two names before this rule keeps both until one comes off', async () => {
  const at = ['2027-02-04', 'N'], on = async () => (await month('2027-02')).claims[at.join('|')];
  await claim('add', ...at, 'Dr. A'); await oldSecondName(...at, 'Dr. B');
  assert.deepEqual(await on(), ['Dr. A', 'Dr. B']);
  assert.deepEqual((await claim('add', ...at, 'Dr. C')).names, ['Dr. A', 'Dr. B'], 'nobody else can join');
  const { id } = await claim('remove', ...at, 'Dr. A');
  assert.deepEqual(await on(), ['Dr. B']);
  assert.equal((await claim('restore', ...at, 'Dr. A', id)).result, 'taken', 'and it does not go back to two');
  assert.deepEqual(await on(), ['Dr. B']);
});

test('undoing a release gives the shift back', async () => {
  await claim('add', '2027-02-02', 'N', 'Dr. A');
  const { id } = await claim('remove', '2027-02-02', 'N', 'Dr. A');
  assert.equal((await claim('restore', '2027-02-02', 'N', 'Dr. A', id)).result, 'restored');
  assert.deepEqual((await month('2027-02')).claims['2027-02-02|N'], ['Dr. A']);
  assert.equal((await claim('restore', '2027-02-03', 'N', 'Dr. A')).result, 'too_late');
});

test('undoing a release never displaces someone who claimed the shift in the meantime', async () => {
  for (const [day, sendId] of [['2027-02-11', true], ['2027-02-13', false]]) { // false is a page from before undo sent ids
    await claim('add', day, 'N', 'Dr. A');
    const { id } = await claim('remove', day, 'N', 'Dr. A');
    await claim('add', day, 'N', 'Dr. C');
    const out = await claim('restore', day, 'N', 'Dr. A', sendId ? id : undefined);
    assert.deepEqual([out.result, out.names], ['taken', ['Dr. C']], day);
    assert.deepEqual(out.data.claims[`${day}|N`], ['Dr. C'], 'and the answer carries the shift as it is now');
  }
});

test('undoing a claim takes back that claim only', async () => {
  const at = ['2027-02-14', 'E'], on = async () => (await month('2027-02')).claims[at.join('|')];
  const first = await claim('add', ...at, 'Dr. A');
  assert.ok(Number.isInteger(first.id));
  assert.equal((await claim('add', ...at, 'dr. a')).id, null, 'already on it, so there is nothing to undo');
  await claim('remove', ...at, 'Dr. A'); await claim('add', ...at, 'Dr. B');
  assert.equal((await claim('remove', ...at, 'Dr. A', first.id)).id, null, 'given back and taken by a colleague, who stays');
  assert.deepEqual(await on(), ['Dr. B']);

  await claim('remove', ...at, 'Dr. B');
  const again = await claim('add', ...at, 'Dr. A'); // taken again, say on another device
  assert.equal((await claim('remove', ...at, 'Dr. A', first.id)).id, null, 'the old undo finds nothing left to take back');
  assert.notEqual(again.id, first.id);
  assert.equal((await claim('remove', ...at, 'Dr. B', again.id)).id, null, 'an id only works with its own name');
  assert.equal((await claim('remove', '2027-02-15', 'E', 'Dr. A', again.id)).id, null, 'and its own shift');
  assert.deepEqual(await on(), ['Dr. A']);
});

test('undoing a release leaves alone a removal that someone else made', async () => {
  const at = ['2027-02-16', 'D'];
  await claim('add', ...at, 'Dr. A');
  const mine = await claim('remove', ...at, 'Dr. A');
  const retaken = await claim('add', ...at, 'Dr. A');
  await claim('remove', ...at, 'Dr. A', retaken.id); // a second, separate release
  assert.equal((await claim('remove', ...at, 'Dr. A')).id, null, 'a stale tap on a shift already given up changes nothing');
  await claim('restore', ...at, 'Dr. A', mine.id);
  const log = (await (await call('/api/log')).json()).filter((r) => r.day === at[0]).map((r) => r.did).sort();
  assert.deepEqual(log, ['gave back', 'took', 'took'], 'only the first release was undone');
});

test('an undo racing a new claim never leaves the newcomer behind', async () => {
  for (let i = 0; i < 6; i++) {
    const at = [`2027-02-${20 + i}`, 'D2'];
    await claim('add', ...at, 'Dr. A');
    const { id } = await claim('remove', ...at, 'Dr. A');
    const race = [() => claim('restore', ...at, 'Dr. A', id), () => claim('add', ...at, 'Dr. C')], order = i % 2 ? [1, 0] : [0, 1];
    const outs = []; await Promise.all(order.map(async (n) => { outs[n] = await race[n](); }));
    const [undo, taken] = outs;
    const names = (await month('2027-02')).claims[at.join('|')];
    assert.deepEqual(names, undo.result === 'restored' ? ['Dr. A'] : ['Dr. C'], 'exactly one of them has it');
    assert.equal(taken.result, undo.result === 'restored' ? 'taken' : 'added');
  }
});

test('when many people tap the same open shift at once, exactly one gets it and the rest are told', async () => {
  const outs = await Promise.all(Array.from({ length: 12 }, (_, i) => claim('add', '2027-02-05', 'E', `Dr. ${i}`)));
  assert.equal(outs.filter((o) => o.result === 'added').length, 1);
  const names = (await month('2027-02')).claims['2027-02-05|E'];
  assert.equal(names.length, 1);
  for (const o of outs.filter((x) => x.result === 'taken')) assert.deepEqual(o.names, names);
});

test('the same name is never on a shift twice', async () => {
  await Promise.all(['Dr. A', 'dr. a', ' Dr.  A '].map((n) => claim('add', '2027-02-06', 'D2', n)));
  assert.equal((await month('2027-02')).claims['2027-02-06|D2'].length, 1);
});

test('months are separate, and an unchanged month sends nothing', async () => {
  await claim('add', '2027-03-31', 'D', 'Dr. A');
  const feb = await month('2027-02');
  assert.ok(Object.keys(feb.claims).every((k) => k.startsWith('2027-02')));
  assert.deepEqual(Object.keys((await month('2027-03')).claims), ['2027-03-31|D']);
  assert.equal((await call(`/api/month?m=2027-02&rev=${feb.rev}`)).status, 204);
  await claim('add', '2027-02-20', 'D', 'Dr. A');
  assert.equal((await call(`/api/month?m=2027-02&rev=${feb.rev}`)).status, 200);
});

test('the change log shows who took and gave back what', async () => {
  await claim('add', '2027-04-01', 'D', 'Dr. Z');
  await claim('remove', '2027-04-01', 'D', 'Dr. Z');
  const mine = (await (await call('/api/log')).json()).filter((r) => r.name === 'Dr. Z').map((r) => r.did);
  assert.deepEqual(mine.sort(), ['gave back', 'took']);
});

test('nonsense is refused', async () => {
  const ok = { action: 'add', day: '2027-02-10', shift: 'D', name: 'Dr. A' };
  for (const bad of [{ day: '2027-02-30' }, { day: 'x' }, { shift: 'X' }, { name: '   ' }, { name: 'x'.repeat(31) }, { name: 5 }, { action: 'wipe' }, { action: 'remove', id: '1' }, { action: 'restore', id: 1.5 }]) {
    assert.equal((await call('/api/claim', { body: { ...ok, ...bad } })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('/api/month?m=2027-13')).status, 400);
});

test('admin needs its own password, and the everyday one does not open it', async () => {
  const everyday = await call('/api/login', { auth: false, body: { passcode: PASS } });
  assert.equal((await everyday.json()).admin, false);
  assert.doesNotMatch(cookiesFrom(everyday), /gfed_admin/);
  assert.equal((await call('/api/login', { body: { passcode: PASS, admin: true } })).status, 401);
  assert.equal((await month('2027-02')).admin, false);

  const res = await call('/api/login', { auth: false, body: { passcode: ADMIN } });
  assert.equal((await res.json()).admin, true);
  for (const c of res.headers.getSetCookie()) assert.match(c, /HttpOnly; Secure; SameSite=Lax/);
  adminCookie = cookiesFrom(res);
  assert.equal((await (await call('/api/month?m=2027-02', { auth: false, headers: { Cookie: adminCookie } })).json()).admin, true);
});

test('admin can change who is on a shift, one person at a time, and the log says it was the admin', async () => {
  const at = { day: '2027-05-01', shift: 'E' };
  await claim('add', at.day, at.shift, 'Dr. P');
  const early = await (await asAdmin({ ...at, action: 'add', name: 'Dr. Q' })).json();
  assert.deepEqual([early.result, early.names], ['taken', ['Dr. P']], 'the shift has to be free first');
  await asAdmin({ ...at, action: 'remove', name: 'Dr. P' });
  const out = await (await asAdmin({ ...at, action: 'add', name: 'Dr. Q' })).json();
  assert.deepEqual([out.data.claims['2027-05-01|E'], out.data.admin], [['Dr. Q'], true]);
  const log = (await (await call('/api/log')).json()).filter((r) => r.day === at.day);
  assert.deepEqual(log.map((r) => [r.name, r.did, r.admin]).sort(), [['Dr. P', 'gave back', true], ['Dr. P', 'took', false], ['Dr. Q', 'took', true]]);
  assert.equal((await (await asAdmin({ ...at, action: 'restore', name: 'Dr. P' })).json()).result, 'taken');
  assert.deepEqual((await month('2027-05')).claims['2027-05-01|E'], ['Dr. Q']);
});

const adminPost = async (path, body, jar = adminCookie) => { const res = await call(path, { auth: false, headers: { Cookie: jar }, body }); return { status: res.status, ...(await res.json()) }; };
const readEmails = (reply) => adminPost('/api/read-emails', { text: typeof reply === 'string' ? reply : JSON.stringify(reply) });
const NONE = { D: [], D2: [], E: [], N: [] };

test('reading emails returns a tidy list and leaves the calendar alone', async () => {
  const out = await readEmails({ month: 6, people: [
    { ...NONE, name: '  Archer ', D: [3, 1, 1], N: [31, 0, 2.5], note: 'Off June 9.' },
    { ...NONE, name: 'ARCHER', D: [4], note: '' }, { ...NONE, name: 'Quinn', note: '' }, { ...NONE, name: 'x'.repeat(31), D: [5], note: '' },
  ] });
  assert.match(out.month, /^20\d\d-06$/);
  const now = new Date().toISOString().slice(0, 7);
  assert.ok(out.month >= now && Number(out.month.slice(0, 4)) <= Number(now.slice(0, 4)) + 1, 'the next June to come');
  assert.deepEqual(out.people.map((p) => p.name), ['Archer', 'Quinn'], 'one entry per person, even with no shifts');
  const { note, ...shifts } = out.people[0];
  assert.deepEqual(shifts, { ...NONE, name: 'Archer', D: [1, 3, 4] });
  assert.match(note, /Off June 9\. Left out 31, 0, 2\.5: not a day in June\./);
  assert.deepEqual((await month(out.month)).claims, {});
});

test('anyone who wrote an email but is missing from the answer is reported', () => {
  assert.deepEqual(senders(`From: Archer, Robin R <a@example.com>
To: Quinn, Alex <q@example.com>; Mercer, Pat <m@example.com>
Hi. I heard from: nobody
> On Feb 1, 2027, at 8:00 AM, Van Horn, Lee <v@example.com> wrote:
On Mon, Mar 1, 2027 at 14:05 Drew O'Neal <d@example.com> wrote:
From: "Jamie Sutton" <j@example.com>
From: archer, robin
From: someone@example.com`), ['archer', 'Van Horn', "O'Neal", 'Sutton']);
});

test('the emails are kept out of the gateway log', async () => {
  const [model, options] = JSON.parse((await readEmails('show the call')).people[0].note);
  assert.match(model, /^anthropic\/claude-/);
  assert.equal(options.gateway.collectLog, false);
});

test('reading emails says what went wrong', async () => {
  for (const [text, status, error] of [['no credits', 502, 'no_credits'], ['broken', 502, 'ai_failed'], ['refused', 502, 'ai_failed'], ['not json', 502, 'ai_failed'], [{ month: 13, people: [] }, 502, 'ai_failed'], [' ', 400, 'bad_request'], ['x'.repeat(200001), 413, 'too_long']]) {
    const out = await readEmails(text);
    assert.deepEqual([out.status, out.error], [status, error], String(text).slice(0, 20));
  }
  assert.equal((await readEmails('second try')).status, 200, 'one unusable answer is tried again');
});

test('adding many at once gives each shift to whoever asked first, says who missed out, and undo takes off only what it added', async () => {
  const m = '2027-09', on = async () => (await month(m)).claims;
  await claim('add', `${m}-01`, 'D', 'archer'); await claim('add', `${m}-02`, 'N', 'Dr. Z');
  const people = [{ ...NONE, name: 'Archer', D: [1, 2], N: [2, 31] }, { ...NONE, name: 'Nolan', D: [2], E: [3] }];
  const missed = [{ day: `${m}-02`, shift: 'N', name: 'Archer' }, { day: `${m}-02`, shift: 'D', name: 'Nolan' }];
  const first = await adminPost('/api/add-many', { month: m, people });
  assert.deepEqual(await on(), { [`${m}-01|D`]: ['archer'], [`${m}-02|D`]: ['Archer'], [`${m}-02|N`]: ['Dr. Z'], [`${m}-03|E`]: ['Nolan'] });
  assert.equal(first.ids.length, 2); assert.deepEqual(first.taken, missed);
  const twice = await adminPost('/api/add-many', { month: m, people });
  assert.deepEqual([twice.ids, twice.taken], [[], missed], 'adding twice changes nothing');
  await adminPost('/api/undo-many', { ids: first.ids });
  assert.deepEqual(await on(), { [`${m}-01|D`]: ['archer'], [`${m}-02|N`]: ['Dr. Z'] });
  const log = (await (await call('/api/log')).json()).filter((r) => r.day.startsWith(m) && r.name === 'Nolan');
  assert.deepEqual(log.map((r) => [r.did, r.admin]), [['gave back', true], ['took', true]]);
});

test('only the admin can read emails or add many', async () => {
  for (const [path, body] of [['/api/read-emails', { text: '{"month":6,"people":[]}' }], ['/api/add-many', { month: '2027-09', people: [{ ...NONE, name: 'Nolan', D: [9] }] }], ['/api/undo-many', { ids: [1] }]]) {
    assert.equal((await adminPost(path, body, cookie)).status, 403, path);
    assert.equal((await call(path, { auth: false, body })).status, 401, path);
  }
  assert.equal((await month('2027-09')).claims['2027-09-09|D'], undefined);
  for (const body of [{ month: '2027-13', people: [] }, { month: '2027-9', people: [] }, {}]) assert.equal((await adminPost('/api/add-many', body)).status, 400);
  assert.equal((await adminPost('/api/undo-many', { ids: ['1; DROP TABLE claims'] })).status, 400);
});

test('admin changes are refused without the admin cookie, a forged one, or after turning admin off', async () => {
  const change = { action: 'add', day: '2027-05-02', shift: 'D', name: 'Dr. A' };
  const everyday = cookie.split('=')[1];
  for (const jar of [cookie, `${cookie}; gfed_admin=${everyday}`, `${cookie}; gfed_admin=${Date.now() + 1e9}.${'0'.repeat(64)}`]) assert.equal((await asAdmin(change, jar)).status, 403, jar);
  assert.equal((await month('2027-05')).claims['2027-05-02|D'], undefined);
  const off = await call('/api/admin-off', { headers: { Cookie: adminCookie }, body: {} });
  assert.match(off.headers.getSetCookie().join(), /gfed_admin=; .*Max-Age=0/);
});

test('one person with less than 10 hours between shifts is flagged, and nothing else is', async () => {
  const row = (day, shift, name = 'Vega') => ({ day, shift, name, key: name.toLowerCase() });
  const pairs = (...rows) => findClashes(rows).map((c) => [c.first.slice(8), c.second.slice(8), c.gap]);
  // Every way to follow one shift with another, and the hours off between them. Less than none is an overlap.
  const same = { D: { D2: -6, E: 0, N: 4 }, D2: { E: -4, N: 0 }, E: { N: -6 }, N: {} }, next = { D: {}, D2: {}, E: { D: 4, D2: 8 }, N: { D: 0, D2: 4 } };
  for (const a of Object.keys(same)) {
    for (const b of ['D2', 'E', 'N'].slice(['D', 'D2', 'E', 'N'].indexOf(a))) assert.deepEqual(pairs(row('2027-04-01', a), row('2027-04-01', b)), [[`01|${a}`, `01|${b}`, same[a][b]]]);
    for (const b of ['D', 'D2', 'E', 'N']) assert.deepEqual(pairs(row('2027-04-02', b), row('2027-04-01', a)), b in next[a] ? [[`01|${a}`, `02|${b}`, next[a][b]]] : [], `${a}, then ${b} the next day`);
  }
  assert.deepEqual(findClashes([row('2027-04-01', 'D'), row('2027-04-01', 'D2'), row('2027-04-01', 'E')]).map((c) => c.overlap), [true, false, true]);
  assert.deepEqual(pairs(row('2027-04-01', 'D'), row('2027-04-01', 'D2', 'Wu')), [], 'two people');

  // Across the end of a month, seen from both months. Each still goes on.
  await claim('add', '2027-10-31', 'N', 'Vega');
  const out = await claim('add', '2027-11-01', 'D', 'vega');
  assert.equal(out.result, 'added');
  const clash = [{ name: 'Vega', first: '2027-10-31|N', second: '2027-11-01|D', overlap: false, gap: 0 }];
  assert.deepEqual(out.data.clashes, clash);
  assert.deepEqual((await month('2027-10')).clashes, clash);
  assert.deepEqual((await month('2027-12')).clashes, []);
});

test('the email says how close together two shifts are', () => {
  const pair = (first, second, gap) => ({ name: 'Vega', first, second, gap, overlap: gap < 0 });
  const { text } = changeEmail({ took: [{ day: '2028-03-02', shift: 'D', name: 'Vega', key: 'vega' }], gave: [], clashes: [pair('2028-03-02|D', '2028-03-02|D2', -6), pair('2028-03-02|D', '2028-03-02|E', 0), pair('2028-03-01|E', '2028-03-02|D', 4)] });
  assert.match(text, /Worth a look\n  Vega: Day Thu Mar 2 and D2 Thu Mar 2 overlap\n  Vega: Day Thu Mar 2 and Evening Thu Mar 2 are back to back\n  Vega: Evening Wed Mar 1 and Day Thu Mar 2 have only 4 hours between them\n/);
});

test('one email covers a burst of changes and leaves out what was put back', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const box = async () => (await call('/dev/mail')).json();
  const settle = async () => { for (let i = 0; i < 60; i++) { const b = await box(); if (!b.waiting) return b.mail; await wait(250); } assert.fail('no email'); };
  await settle();
  await claim('add', '2028-03-01', 'D', 'Vega');
  await claim('add', '2028-03-20', 'N', 'Wu');
  let had = (await settle()).length;

  await claim('add', '2028-03-01', 'D2', 'Vega'); // overlaps
  await claim('add', '2028-03-21', 'N', 'Vega');
  await claim('add', '2028-03-09', 'E', 'Vega'); await claim('remove', '2028-03-09', 'E', 'Vega'); // changed their mind
  await claim('remove', '2028-03-20', 'N', 'Wu'); await claim('add', '2028-03-20', 'N', 'Wu'); // gave back, took again
  await claim('remove', '2028-03-01', 'D', 'Vega'); await claim('restore', '2028-03-01', 'D', 'Vega'); // Undo
  let mail = (await settle()).slice(had);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, 'owner@example.com');
  assert.equal(mail[0].from.email, 'calendar@gfedschedule.com');
  assert.equal(mail[0].subject, 'Gardendale shifts: Vega +2 shifts');
  assert.equal(mail[0].text, `Vega
  Took: D2 Wed Mar 1, Night Tue Mar 21

Worth a look
  Vega: Day Wed Mar 1 and D2 Wed Mar 1 overlap

Calendar and list for the scheduler: https://gfedschedule.com`);

  // Nothing left over once it is all undone, so no email.
  had += 1;
  await claim('add', '2028-03-10', 'D', 'Vega'); await claim('remove', '2028-03-10', 'D', 'Vega');
  assert.equal((await settle()).length, had);

  // The admin's changes say so, and several people share one email.
  await asAdmin({ action: 'remove', day: '2028-03-01', shift: 'D', name: 'Vega' });
  await asAdmin({ action: 'add', day: '2028-03-02', shift: 'D', name: 'Bounce' }); // the first try to send this one fails
  mail = (await settle()).slice(had);
  assert.equal(mail.length, 2, 'tried again');
  assert.equal(mail[1].subject, 'Gardendale shifts changed: Bounce, Vega');
  assert.match(mail[1].text, /Bounce\n  Added by admin: Day Thu Mar 2\n\nVega\n  Removed by admin: Day Wed Mar 1\n/);

  // Someone who never stops tapping can't hold the email back.
  had = (await box()).mail.length;
  for (let i = 1; i <= 7; i++) { await claim('add', `2028-04-${10 + i}`, 'D', 'Wu'); await wait(800); }
  assert.ok((await box()).mail.length > had);
  const told = (await settle()).slice(had).flatMap((m) => m.text.match(/Apr \d+/g));
  assert.deepEqual(told, [11, 12, 13, 14, 15, 16, 17].map((d) => `Apr ${d}`), 'each change is told once');
});

// Last, because it locks this address out.
test('guessing the password gets cut off, even with the right one afterwards', async () => {
  let status; for (let i = 0; i < 25; i++) status = (await call('/api/login', { auth: false, body: { passcode: `guess${i}` } })).status;
  assert.equal(status, 429);
  assert.equal((await call('/api/login', { auth: false, body: { passcode: PASS } })).status, 429);
  assert.equal((await call('/api/login', { body: { passcode: ADMIN, admin: true } })).status, 429);
  assert.equal((await call('/api/month?m=2027-02')).status, 200, 'people already signed in are not affected');
});

test('www and plain http go to the one secure address, and other addresses are left alone', () => {
  const go = (u) => rightAddress(new URL(u));
  assert.equal(go('http://gfedschedule.com/'), 'https://gfedschedule.com/');
  assert.equal(go('http://www.gfedschedule.com/?a=1'), 'https://gfedschedule.com/?a=1');
  assert.equal(go('https://www.gfedschedule.com/api/month?m=2027-04'), 'https://gfedschedule.com/api/month?m=2027-04');
  for (const fine of ['https://gfedschedule.com/', 'https://gfedschedule.example.workers.dev/', 'http://localhost:8787/', 'http://127.0.0.1:8799/api/month']) assert.equal(go(fine), null);
});
