// Runs the real Worker locally and checks the rules people will rely on. Made-up names only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8799, BASE = `http://127.0.0.1:${PORT}`, PASS = 'made-up-pass', ADMIN = 'made-up-admin';
let server, dir, cookie, adminCookie;

const call = (path, { body, headers = {}, auth = true } = {}) => fetch(BASE + path, {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { 'Content-Type': 'application/json' }), ...(auth && cookie && { Cookie: cookie }), ...headers },
  body: body && JSON.stringify(body),
});
const claim = async (action, day, shift, name, sawOpen) => (await call('/api/claim', { body: { action, day, shift, name, sawOpen } })).json();
const cookiesFrom = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const asAdmin = (body, jar = adminCookie) => call('/api/claim', { auth: false, headers: { Cookie: jar }, body: { admin: true, ...body } });
const month = async (m) => (await call(`/api/month?m=${m}`)).json();

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'gfed-'));
  server = spawn('npx', ['wrangler', 'dev', '--port', PORT, '--persist-to', dir, '--var', `PASSCODE:${PASS}`, '--var', `ADMIN_PASSCODE:${ADMIN}`, '--show-interactive-dev-session=false'], { detached: true, stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  for (let i = 0; i < 120; i++) { try { await fetch(BASE); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const res = await call('/api/login', { body: { passcode: PASS } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => { try { process.kill(-server.pid); } catch { /* already gone */ } rmSync(dir, { recursive: true, force: true }); });

test('the page and its files are served, with the security headers', async () => {
  for (const [path, type, file] of [['/', 'text/html', 'index.html'], ['/style.css', 'text/css', 'style.css'], ['/app.js', 'text/javascript', 'app.js'], ['/favicon.svg', 'image/svg+xml', 'favicon.svg']]) {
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

test('take a shift, share it, give it back', async () => {
  assert.equal((await claim('add', '2027-02-01', 'D', 'Dr. A', true)).result, 'added');
  const shared = await claim('add', '2027-02-01', 'D', 'Dr. B', false);
  assert.deepEqual([shared.result, shared.names], ['added', ['Dr. A']]);
  assert.deepEqual((await month('2027-02')).claims['2027-02-01|D'], ['Dr. A', 'Dr. B']);
  await claim('remove', '2027-02-01', 'D', 'dr. a');
  assert.deepEqual((await month('2027-02')).claims['2027-02-01|D'], ['Dr. B']);
});

test('undo restores the original place and leaves later sign-ups alone', async () => {
  await claim('add', '2027-02-02', 'N', 'Dr. A', true);
  await claim('add', '2027-02-02', 'N', 'Dr. B', false);
  await claim('remove', '2027-02-02', 'N', 'Dr. A');
  await claim('add', '2027-02-02', 'N', 'Dr. C', false);
  assert.equal((await claim('restore', '2027-02-02', 'N', 'Dr. A')).result, 'restored');
  assert.deepEqual((await month('2027-02')).claims['2027-02-02|N'], ['Dr. A', 'Dr. B', 'Dr. C']);
  assert.equal((await claim('restore', '2027-02-03', 'N', 'Dr. A')).result, 'too_late');
});

test('when many people tap the same open shift at once, exactly one gets it and the rest are told', async () => {
  const outs = await Promise.all(Array.from({ length: 12 }, (_, i) => claim('add', '2027-02-05', 'E', `Dr. ${i}`, true)));
  assert.equal(outs.filter((o) => o.result === 'added').length, 1);
  const names = (await month('2027-02')).claims['2027-02-05|E'];
  assert.equal(names.length, 1);
  for (const o of outs.filter((x) => x.result === 'taken')) assert.deepEqual(o.names, names);
});

test('the same name is never on a shift twice', async () => {
  await Promise.all(['Dr. A', 'dr. a', ' Dr.  A '].map((n) => claim('add', '2027-02-06', 'D2', n, false)));
  assert.equal((await month('2027-02')).claims['2027-02-06|D2'].length, 1);
});

test('months are separate, and an unchanged month sends nothing', async () => {
  await claim('add', '2027-03-31', 'D', 'Dr. A', true);
  const feb = await month('2027-02');
  assert.ok(Object.keys(feb.claims).every((k) => k.startsWith('2027-02')));
  assert.deepEqual(Object.keys((await month('2027-03')).claims), ['2027-03-31|D']);
  assert.equal((await call(`/api/month?m=2027-02&rev=${feb.rev}`)).status, 204);
  await claim('add', '2027-02-20', 'D', 'Dr. A', true);
  assert.equal((await call(`/api/month?m=2027-02&rev=${feb.rev}`)).status, 200);
});

test('the change log shows who took and gave back what', async () => {
  await claim('add', '2027-04-01', 'D', 'Dr. Z', true);
  await claim('remove', '2027-04-01', 'D', 'Dr. Z');
  const mine = (await (await call('/api/log')).json()).filter((r) => r.name === 'Dr. Z').map((r) => r.did);
  assert.deepEqual(mine.sort(), ['gave back', 'took']);
});

test('nonsense is refused', async () => {
  const ok = { action: 'add', day: '2027-02-10', shift: 'D', name: 'Dr. A' };
  for (const bad of [{ day: '2027-02-30' }, { day: 'x' }, { shift: 'X' }, { name: '   ' }, { name: 'x'.repeat(31) }, { name: 5 }, { action: 'wipe' }]) {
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

test('admin can put anyone on a shift and take anyone off, and the log says it was the admin', async () => {
  const at = { day: '2027-05-01', shift: 'E' };
  await claim('add', at.day, at.shift, 'Dr. P', true);
  assert.equal((await asAdmin({ ...at, action: 'add', name: 'Dr. Q' })).status, 200);
  const out = await (await asAdmin({ ...at, action: 'remove', name: 'Dr. P' })).json();
  assert.deepEqual([out.data.claims['2027-05-01|E'], out.data.admin], [['Dr. Q'], true]);
  const log = (await (await call('/api/log')).json()).filter((r) => r.day === at.day);
  assert.deepEqual(log.map((r) => [r.name, r.did, r.admin]).sort(), [['Dr. P', 'gave back', true], ['Dr. P', 'took', false], ['Dr. Q', 'took', true]]);
  assert.equal((await (await asAdmin({ ...at, action: 'restore', name: 'Dr. P' })).json()).result, 'restored');
  assert.deepEqual((await month('2027-05')).claims['2027-05-01|E'], ['Dr. P', 'Dr. Q']);
});

test('admin changes are refused without the admin cookie, a forged one, or after turning admin off', async () => {
  const change = { action: 'add', day: '2027-05-02', shift: 'D', name: 'Dr. A' };
  const everyday = cookie.split('=')[1];
  for (const jar of [cookie, `${cookie}; gfed_admin=${everyday}`, `${cookie}; gfed_admin=${Date.now() + 1e9}.${'0'.repeat(64)}`]) assert.equal((await asAdmin(change, jar)).status, 403, jar);
  assert.equal((await month('2027-05')).claims['2027-05-02|D'], undefined);
  const off = await call('/api/admin-off', { headers: { Cookie: adminCookie }, body: {} });
  assert.match(off.headers.getSetCookie().join(), /gfed_admin=; .*Max-Age=0/);
});

// Last, because it locks this address out.
test('guessing the password gets cut off, even with the right one afterwards', async () => {
  let status; for (let i = 0; i < 25; i++) status = (await call('/api/login', { auth: false, body: { passcode: `guess${i}` } })).status;
  assert.equal(status, 429);
  assert.equal((await call('/api/login', { auth: false, body: { passcode: PASS } })).status, 429);
  assert.equal((await call('/api/login', { body: { passcode: ADMIN, admin: true } })).status, 429);
  assert.equal((await call('/api/month?m=2027-02')).status, 200, 'people already signed in are not affected');
});
