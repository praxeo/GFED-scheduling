const SHIFTS = [
  { id: 'D',  name: 'Day',     short: 'D1', start: 6,  hours: 10 },
  { id: 'D2', name: 'D2',      short: 'D2', start: 10, hours: 10 },
  { id: 'E',  name: 'Evening', short: 'E',  start: 16, hours: 10 },
  { id: 'N',  name: 'Night',   short: 'N',  start: 20, hours: 10 },
];
const clock = (h) => `${h % 12 || 12}${h % 24 < 12 ? 'a' : 'p'}`;
for (const s of SHIFTS) s.time = `${clock(s.start)}–${clock(s.start + s.hours)}`; // '8p–6a'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NAME_STORE = 'gfed-name';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const has = (names) => `${names.join(' and ')} ${names.length > 1 ? 'have' : 'has'}`;

// The month people are requesting now, which the owner sets. Once it arrives, the page opens on next month instead.
const REQUESTING = new Date(2027, 3, 1); // April 2027 (months count from 0)
const start = new Date(Math.max(REQUESTING, new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)));
const state = { year: start.getFullYear(), month: start.getMonth(), tab: 'calendar', claims: null, clashes: [], people: [], rev: null, admin: false, editing: false }; // admin: this device has given the admin password
const busy = new Set();

const ym = () => `${state.year}-${pad(state.month + 1)}`;
const daysIn = () => new Date(state.year, state.month + 1, 0).getDate();
const myName = () => $('nm').value.trim().replace(/\s+/g, ' ');
function label(key) {
  const [ds, sid] = key.split('|'); const [y, m, d] = ds.split('-').map(Number);
  return `${SHIFTS.find((s) => s.id === sid).name}, ${DOW[new Date(y, m - 1, d).getDay()]} ${MONTHS[m - 1].slice(0, 3)} ${d}`;
}
/** 'April 14 Night shift', for messages about one shift */
function shiftName(key) { const [ds, sid] = key.split('|'); return `${MONTHS[+ds.slice(5, 7) - 1]} ${+ds.slice(8)} ${SHIFTS.find((s) => s.id === sid).name} shift`; }

/* ---------- Talking to the server ---------- */
class SignedOut extends Error {}
async function api(path, body, seconds = 10) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(seconds * 1000),
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (res.status === 401 && path !== '/api/login') { showGate(); throw new SignedOut(); }
  return res;
}
function take(data) {
  // Ignore answers for a month no longer on screen, or older than what is already shown.
  if (!data || data.month !== ym() || (state.rev !== null && data.rev < state.rev)) return;
  Object.assign(state, { claims: data.claims, clashes: data.clashes, people: data.people, rev: data.rev, admin: data.admin });
  render();
}
async function load() {
  const month = ym();
  try {
    const res = await api(`/api/month?m=${month}${state.rev === null ? '' : `&rev=${state.rev}`}`);
    if (res.status === 503) { showGate('This page is not set up yet: its password has not been set in Cloudflare.'); return; }
    if (!res.ok) throw new Error(res.status);
    $('gate').hidden = true; $('app').hidden = false; $('status').hidden = true;
    if (res.status !== 204) take(await res.json());
  } catch (e) {
    if (e instanceof SignedOut) return;
    $('app').hidden = !$('gate').hidden;
    $('status').hidden = false;
    $('status').textContent = state.claims ? 'Can’t reach the calendar. What you see may be out of date. Trying again…' : 'Can’t reach the calendar. Trying again…';
  }
}

// Check for other people's changes: every 10 seconds while in use, once a minute when the page sits idle, never when hidden.
let lastUsed = Date.now(), poll = null;
function schedule() {
  clearTimeout(poll);
  if (document.hidden || !$('gate').hidden) return;
  poll = setTimeout(async () => { await load(); schedule(); }, Date.now() - lastUsed < 5 * 60e3 ? 10e3 : 60e3);
}
for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, () => { const idle = Date.now() - lastUsed > 5 * 60e3; lastUsed = Date.now(); if (idle) refresh(); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
async function refresh() { await load(); schedule(); }

/* ---------- Password screen ---------- */
function showGate(msg = '') {
  $('admindlg').close(); $('editdlg').close(); $('maildlg').close();
  $('app').hidden = true; $('toast').hidden = true; $('gate').hidden = false; $('gatemsg').textContent = msg;
  $('pass').focus();
}
$('gate').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('gate').querySelector('button'); btn.disabled = true; $('gatemsg').textContent = '';
  try {
    const res = await api('/api/login', { passcode: $('pass').value });
    if (res.ok) { $('pass').value = ''; $('gate').hidden = true; state.rev = null; await refresh(); }
    else $('gatemsg').textContent = res.status === 401 ? 'That password isn’t right.' : res.status === 429 ? 'Too many wrong tries. Wait 15 minutes and try again.'
      : res.status === 503 ? 'This page is not set up yet: its password has not been set in Cloudflare.' : 'Something went wrong. Try again.';
  } catch { $('gatemsg').textContent = 'Can’t reach the calendar. Check your connection and try again.'; }
  btn.disabled = false;
});

/* ---------- Taking and giving back shifts ---------- */
const focusSlot = (key) => $('calendar').querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
let timer = null;
function toast(msg, undo, seconds = undo ? 8 : 6) {
  const t = $('toast'), from = document.activeElement?.dataset?.key; t.innerHTML = `<span>${esc(msg)}</span>`;
  if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { t.hidden = true; if (from) focusSlot(from); undo(); }; t.appendChild(b); }
  t.hidden = false; clearTimeout(timer);
  const done = () => { if (t.matches(':hover, :focus-within')) timer = setTimeout(done, 1000); else t.hidden = true; }; // never while someone is on it
  timer = setTimeout(done, seconds * 1000);
}
/** `id` is for Undo: it limits the change to the one claim being undone. */
async function send(key, name, action, { admin = false, id } = {}) {
  if (busy.has(key)) return null;
  busy.add(key); render();
  const [day, shift] = key.split('|');
  try {
    const res = await api('/api/claim', { day, shift, name, action, admin, id });
    if (res.status === 403 && admin) { busy.delete(key); leaveAdmin(ENDED); return null; }
    if (!res.ok) throw new Error(res.status);
    const out = await res.json();
    busy.delete(key); render(); take(out.data);
    return out;
  } catch (e) {
    busy.delete(key); render();
    if (!(e instanceof SignedOut)) {
      const msg = `Couldn’t confirm ${label(key)} was saved. Check the calendar before you ${admin ? 'change' : 'tap'} it again.`;
      if ($('editdlg').open) editNote(msg); else toast(msg);
      load();
    }
    return null;
  }
}
/** A note when a shift overlaps another one the same person has, or leaves them less than 10 hours between the two. They can still keep both. */
function headsUp(out, key, name, whose) {
  const hits = out.data.clashes.filter((c) => same(c.name, name) && (c.first === key || c.second === key)), other = (c) => `${whose} ${label(c.first === key ? c.second : c.first)}`;
  const words = (c) => (c.gap < 0 ? 'overlaps' : !c.gap ? 'is back to back with' : c.first === key ? `ends only ${c.gap} hours before` : `starts only ${c.gap} hours after`);
  return hits.length ? ` Heads up: it ${hits.map((c) => `${words(c)} ${other(c)}`).join(', and ')}.` : '';
}
/** Undo for a name that came off: only if that left the shift open. One from before the one-person rule may still have the other name on it. */
const ifOpen = (out, key, undo) => (out.data.claims[key] ? null : undo);
async function tap(key) {
  if (state.editing) { openEdit(key); return; }
  const me = myName();
  if (!me) { toast('Type your last name at the top first.'); $('nm').focus(); return; }
  const names = state.claims[key] || [];
  if (names.some((n) => same(n, me))) {
    const out = await send(key, me, 'remove');
    if (out?.id === null) toast(`You were already off the ${shiftName(key)}.`);
    else if (out) toast(`${shiftName(key)} released.`, ifOpen(out, key, () => undoRelease(key, me, out.id)));
    return;
  }
  if (names.length) { toast(`${has(names)} the ${shiftName(key)}. Each shift takes one person.`); return; }
  const out = await send(key, me, 'add');
  if (!out) return;
  if (out.result === 'taken') { toast(`${out.names.join(' and ')} just took the ${shiftName(key)}.`); return; }
  if (out.id === null) { toast(`You already have the ${shiftName(key)}.`); return; }
  const watch = headsUp(out, key, me, 'your');
  toast(`${shiftName(key)} is yours.${watch}`, () => undoClaim(key, me, out.id), watch ? 12 : 8);
}
async function undoClaim(key, me, id) {
  if (await send(key, me, 'remove', { id })) toast(`Undone. You’re off the ${shiftName(key)}.`);
}
async function undoRelease(key, me, id) {
  const out = await send(key, me, 'restore', { id });
  if (out) toast(out.result === 'taken' ? `${out.names.join(' and ')} took the ${shiftName(key)} before you hit Undo, so it wasn’t changed.`
    : out.result === 'too_late' ? 'Too late to undo. Tap the shift to take it again.' : `Undone. The ${shiftName(key)} is yours again.`);
}

/* ---------- Admin: everyone sees Edit, and the admin password opens it. Add from emails is inside. ---------- */
function startEditing() { state.editing = true; state.tab = 'calendar'; render(); scrollTo(0, 0); }
function askAdmin() { $('adminmsg').textContent = ''; $('admindlg').showModal(); }

/* ---------- Admin: change anyone's shifts ---------- */
let editing = null;
function openEdit(key) {
  editing = key; $('edittitle').textContent = label(key); $('editname').value = ''; editNote('');
  renderEdit(); $('editdlg').showModal();
}
function renderEdit() {
  if (!editing || !state.claims) return;
  const names = state.claims[editing] || [], wait = busy.has(editing) ? ' disabled' : '';
  $('editform').hidden = names.length > 0; $('editfull').hidden = !names.length;
  $('editfull').textContent = `Each shift takes one person. To give it to someone else, remove ${names.join(' and ')} first.`;
  $('editnames').innerHTML = names.map((n, i) => `<li><span>${esc(n)}</span><button class="btn quiet" data-act="takeoff" data-i="${i}" aria-label="Remove ${esc(n)}"${wait}>Remove</button></li>`).join('') || '<li><span class="none">Open. Nobody is on this shift.</span></li>';
}
function editNote(msg, undo) {
  $('editmsg').textContent = msg;
  if (undo) { const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Undo'; b.onclick = undo; $('editmsg').append(' ', b); }
}
async function takeOff(key, name) {
  editNote('');
  const off = await send(key, name, 'remove', { admin: true });
  if (!off) return;
  if (off.id === null) { editNote(`${name} was already off this shift.`); return; }
  editNote(`Removed ${name}.`, ifOpen(off, key, async () => {
    editNote('');
    const out = await send(key, name, 'restore', { admin: true, id: off.id });
    if (out) editNote(out.result === 'taken' ? `${out.names.join(' and ')} took this shift in the meantime, so ${name} was not put back.`
      : out.result === 'too_late' ? 'Too late to undo. Add the name again.' : `Put ${name} back.`);
  }));
}
$('editform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('editname').value.trim().replace(/\s+/g, ' ');
  if (!name) { $('editname').focus(); return; }
  editNote('');
  const key = editing, out = await send(key, name, 'add', { admin: true });
  if (!out) return;
  if (out.result === 'taken') { editNote(`${out.names.join(' and ')} just took this shift, so ${name} was not added.`); return; }
  $('editname').value = ''; editNote(out.id === null ? `${name} is already on this shift.` : `Added ${name}.${headsUp(out, key, name, 'their')}`);
});
$('editdlg').addEventListener('close', () => {
  const key = editing; editing = null;
  if (key) focusSlot(key);
});
$('adminform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('adminform').querySelector('.btn:not(.quiet)'); btn.disabled = true; $('adminmsg').textContent = '';
  try {
    const res = await api('/api/login', { passcode: $('adminpass').value, admin: true });
    if (res.ok) { $('admindlg').close(); state.admin = true; state.rev = null; refresh(); startEditing(); }
    else $('adminmsg').textContent = res.status === 401 ? 'That isn’t the admin password.' : res.status === 429 ? 'Too many wrong tries. Wait 15 minutes and try again.'
      : res.status === 503 ? 'Admin is not set up yet: its password has not been set in Cloudflare.' : 'Something went wrong. Try again.';
  } catch { $('adminmsg').textContent = 'Can’t reach the calendar. Check your connection and try again.'; }
  btn.disabled = false;
});
$('admindlg').addEventListener('close', () => { $('adminpass').value = ''; });
function leaveAdmin(msg) { state.admin = false; state.editing = false; $('editdlg').close(); $('maildlg').close(); render(); toast(msg); }
async function adminOff() {
  try { if ((await api('/api/admin-off', {})).ok) { leaveAdmin('Locked. Editing needs the admin password again.'); return; } } catch (e) { if (e instanceof SignedOut) return; }
  toast('Couldn’t lock editing. Try again.');
}

/* ---------- Admin: fill the calendar from pasted emails. The AI reads, the admin checks, then one tap adds it all. ---------- */
const ENDED = 'The admin password is needed again. Nothing was changed.';
const count = (n) => `${n} shift${n === 1 ? '' : 's'}`;
let mail = null, reading = 0;
function mailStep(checking) { $('mailform').hidden = checking; $('mailcheck').hidden = !checking; }
function openMail() { mail = null; mailStep(false); $('mailmsg').textContent = ''; $('maildlg').showModal(); }
$('mailform').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!$('mailtext').value.trim()) return;
  const mine = ++reading, late = () => mine !== reading; // closing the box cancels the reading
  $('mailread').disabled = true; $('mailmsg').textContent = 'Reading the emails. This can take up to a minute…';
  let msg;
  try {
    const res = await api('/api/read-emails', { text: $('mailtext').value }, 120);
    const out = await res.json().catch(() => ({}));
    if (late()) return;
    if (res.status === 403) { leaveAdmin(ENDED); return; }
    if (res.ok && out.people.some((p) => SHIFTS.some((s) => p[s.id].length))) { mail = out; msg = ''; renderMail(); }
    else msg = res.ok ? 'No shift requests found in that text.'
      : out.error === 'too_long' ? 'That is too long to read at once. Paste part of the thread.'
      : out.error === 'no_credits' ? 'The AI is out of credits. Add some in Cloudflare, on the AI Gateway page, then try again.'
      : 'Couldn’t read those emails. Try again.';
  } catch (err) {
    if (err instanceof SignedOut || late()) return;
    msg = 'Couldn’t read those emails. Check your connection and try again.';
  }
  $('mailread').disabled = false; $('mailmsg').textContent = msg;
});
function renderMail() {
  const [y, m] = mail.month.split('-').map(Number), asked = new Map(), lost = []; // asked: who gets each open shift. The server goes in the same order.
  let total = 0, have = 0;
  mail.out = new Set(); // the same requests, for `addMail` to know what the admin was already told
  const rows = mail.people.map((p) => {
    let n = 0;
    const lines = SHIFTS.filter((s) => p[s.id].length).map((s) => {
      for (const d of p[s.id]) {
        const k = `${mail.month}-${pad(d)}|${s.id}`, on = mail.claims[k], first = asked.get(k); n++;
        if (on?.some((x) => same(x, p.name))) have++;
        else if (on || first) { mail.out.add(`${k}|${p.name}`); lost.push(`${esc(p.name)}: ${esc(label(k))} (${esc(on ? has(on) + ' it' : first + ' asked first')})`); }
        else asked.set(k, p.name);
      }
      return `<p class="days"><span>${s.name}</span><span>${p[s.id].join(', ')}</span></p>`;
    });
    total += n;
    return `<li><b>${esc(p.name)}</b> ${n ? count(n) : 'no shifts'}${lines.join('')}${p.note ? `<p class="says">${esc(p.note)}</p>` : ''}</li>`;
  });
  const flags = [], fresh = asked.size;
  if (mail.missed.length) flags.push(`<p><b>Check these emails yourself:</b> ${esc(mail.missed.join(', '))} wrote one, but nothing from it is in this list.</p>`);
  if (lost.length) flags.push(`<p><b>Will not be added, because each shift takes one person:</b> ${lost.join('; ')}</p>`);
  if (have) flags.push(`<p>${have < total ? `${have} of these ${have === 1 ? 'is' : 'are'} already on the calendar and will be skipped.` : 'All of these are already on the calendar.'}</p>`);
  $('mailsum').textContent = `${MONTHS[m - 1]} ${y}: ${count(total)}`;
  $('mailpeople').innerHTML = rows.join(''); $('mailflags').innerHTML = flags.join('');
  $('mailaddmsg').textContent = ''; $('mailadd').textContent = `Add ${count(fresh)}`; $('mailadd').disabled = !fresh;
  mailStep(true); $('maildlg').scrollTop = 0; $('mailsum').focus();
}
async function addMail() {
  const { month, people: list, out } = mail; $('mailadd').disabled = true; $('mailaddmsg').textContent = '';
  try {
    const res = await api('/api/add-many', { month, people: list }, 30);
    if (res.status === 403) { leaveAdmin(ENDED); return; }
    if (!res.ok) throw new Error(res.status);
    const { ids, taken } = await res.json(), [y, m] = month.split('-').map(Number);
    const late = taken.filter((r) => !out.has(`${r.day}|${r.shift}|${r.name}`)); // taken by someone while the admin was checking the list
    $('mailtext').value = ''; $('maildlg').close(); state.tab = 'calendar'; showMonth(y, m - 1);
    toast(`Added ${count(ids.length)} to ${MONTHS[m - 1]}.${late.length ? ` Left out, because someone else just took the shift: ${late.map((r) => `${r.name}: ${label(`${r.day}|${r.shift}`)}`).join('; ')}.` : ''}`, () => undoMail(ids), 30);
  } catch (e) {
    if (e instanceof SignedOut) return;
    $('mailadd').disabled = false; $('mailaddmsg').textContent = 'Couldn’t confirm that was saved. Try again. Nothing gets added twice.';
  }
}
async function undoMail(ids) {
  try {
    const res = await api('/api/undo-many', { ids }, 30);
    if (res.status === 403) { leaveAdmin(ENDED); return; }
    if (!res.ok) throw new Error(res.status);
    toast(`Took ${count(ids.length)} back off.`); load();
  } catch (e) { if (!(e instanceof SignedOut)) toast('Couldn’t confirm that was undone.', () => undoMail(ids), 30); }
}
$('maildlg').addEventListener('close', () => { reading++; $('mailread').disabled = false; });

/* ---------- Counting ---------- */
function people() {
  const seen = new Map();
  for (const k of Object.keys(state.claims).sort()) for (const n of state.claims[k]) if (!seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
/* A person's month: shifts, hours, one count per shift type, and shifts that start on a Saturday or Sunday */
function totals(person) {
  const t = { shifts: 0, hours: 0, weekend: 0, by: Object.fromEntries(SHIFTS.map((s) => [s.id, 0])) };
  for (const k in state.claims) {
    if (!state.claims[k].some((n) => same(n, person))) continue;
    const s = SHIFTS.find((x) => x.id === k.split('|')[1]), dow = new Date(state.year, state.month, +k.slice(8, 10)).getDay();
    t.shifts++; t.hours += s.hours; t.by[s.id]++; if (dow === 0 || dow === 6) t.weekend++;
  }
  return t;
}
const COLS = [['Shifts', (t) => t.shifts], ['Hours', (t) => t.hours], ...SHIFTS.map((s) => [s.short, (t) => t.by[s.id]]), ['Weekend', (t) => t.weekend]];

/** Dates as short text, with three or more in a row joined up: [1, 3, 4, 5] gives ['1', '3–5'] */
function ranges(days) {
  const runs = [];
  for (const d of days) { const last = runs.at(-1); if (last && last[1] === d - 1) last[1] = d; else runs.push([d, d]); }
  return runs.flatMap(([a, b]) => (b - a > 1 ? `${a}–${b}` : b > a ? [`${a}`, `${b}`] : `${a}`));
}
/** The month's shifts that nobody has taken: how many of how many, and the dates for each shift */
function openShifts() {
  const by = SHIFTS.map((s) => [s, Array.from({ length: daysIn() }, (_, i) => i + 1).filter((d) => !state.claims[`${ym()}-${pad(d)}|${s.id}`])]);
  return { by, open: by.reduce((n, [, days]) => n + days.length, 0), of: daysIn() * SHIFTS.length };
}

/* ---------- Drawing the page ---------- */
const heading = (s) => (s.id === 'D' ? 'Day (D1)' : s.name);
/* One line about the person's month. On a phone it takes the place of the instructions, so nothing moves when it appears. */
function renderMine() {
  const me = myName(), some = (n, what) => `<b>${n}</b>\u00a0${what}${n === 1 ? '' : 's'}`;
  document.body.classList.toggle('named', !!me); $('clear').hidden = !me; $('mysum').hidden = !me;
  $('mysum').classList.toggle('loading', !state.claims); // keeps its space while the next month loads, so the arrows stay put
  if (!me || !state.claims) return;
  const t = totals(me);
  const facts = t.shifts ? [some(t.shifts, 'shift'), some(t.hours, 'hour'), some(t.by.N, 'night'), `<b>${t.weekend}</b>\u00a0weekend<span class="long">\u00a0shift${t.weekend === 1 ? '' : 's'}</span>`] : [`no shifts in ${MONTHS[state.month]} yet<span class="hint">. Tap Open to take one.</span>`];
  $('mytotals').innerHTML = [`<b class="who">${esc(people().find((n) => same(n, me)) || me)}</b>`, ...facts].join('\u00a0· '); // the line can wrap after a dot, never before one
  $('export').hidden = !t.shifts;
}

// On a phone a shift box fits about eight letters, so longer names get smaller text there instead of breaking mid-word.
function fit(name) {
  const longest = Math.max(...name.split(/[\s-]/).map((w) => w.length));
  return longest > 9 ? ' longer' : longest > 8 ? ' long' : '';
}
function renderCalendar() {
  const me = myName();
  let h = `<table><thead><tr><th scope="col"><span class="sr">Date</span></th>${SHIFTS.map((s) => `<th scope="col">${heading(s)}<small>${s.time}</small></th>`).join('')}</tr></thead><tbody>`;
  for (let d = 1; d <= daysIn(); d++) {
    const dow = new Date(state.year, state.month, d).getDay();
    h += `<tr class="${dow === 0 || dow === 6 ? 'weekend' : ''}${dow === 0 && d > 1 ? ' wk' : ''}"><th scope="row"><span>${DOW[dow]}</span> <b>${d}</b></th>`;
    for (const s of SHIFTS) {
      const k = `${ym()}-${pad(d)}|${s.id}`, who = state.claims[k];
      const mine = !!who && !!me && who.some((n) => same(n, me)), cls = !who ? '' : mine ? ' taken mine' : ' taken';
      const inner = !who ? '<span>Open</span>' : who.map((n, i) => `<span class="${me && same(n, me) ? 'me' : ''}${i ? ' also' : ''}${fit(n)}">${i ? '<i>+ </i>' : ''}${esc(n)}</span>`).join('');
      h += `<td><button class="slot${cls}" data-act="slot" data-key="${k}"${busy.has(k) ? ' aria-busy="true"' : ''} aria-label="${esc(label(k))}, ${who ? esc(who.join(' and ')) : 'open'}${mine ? ', your shift' : ''}">${inner}</button></td>`;
    }
    h += '</tr>';
  }
  const focused = document.activeElement?.dataset?.key; // redrawing must not lose a keyboard user's place
  $('calendar').innerHTML = h + '</tbody></table>';
  if (focused) focusSlot(focused);
}

/* The whole month at a glance, beside the list on a wide screen, with everyone's totals and the open shifts under it. Tapping a day goes to it in the list. */
function renderSide() {
  const me = myName(), blank = new Date(state.year, state.month, 1).getDay(), mark = (cls, text) => `<span class="mark${cls}">${text}</span>`;
  let h = DOW.map((d) => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < blank; i++) h += `<div class="day off"></div>`;
  for (let d = 1; d <= daysIn(); d++) {
    const dow = (blank + d - 1) % 7; let mine = false;
    const marks = SHIFTS.map((s) => {
      const who = state.claims[`${ym()}-${pad(d)}|${s.id}`], is = !who ? 'open' : me && who.some((n) => same(n, me)) ? 'yours' : 'taken'; // said aloud, since the colors can't be
      if (is === 'yours') mine = true;
      return mark({ open: ' open', yours: ' mine', taken: '' }[is], `${s.short}<span class="sr"> ${is}, </span>`);
    });
    h += `<button class="day${dow === 0 || dow === 6 ? ' off' : ''}${mine ? ' working' : ''}" data-act="day" data-day="${d}"><b><span class="sr">${DOW[dow]} </span>${d}<span class="sr">, </span></b><span class="marks">${marks.join('')}</span></button>`;
  }
  for (let i = blank + daysIn(); i % 7; i++) h += `<div class="day off"></div>`;
  const focused = document.activeElement?.dataset?.day;
  $('side').innerHTML = `<h2>${MONTHS[state.month]} at a glance</h2><div class="grid">${h}</div><p class="key"><span>${mark(' open', 'D1')}Open</span><span>${mark('', 'D1')}Taken</span>${me ? `<span>${mark(' mine', 'D1')}My shifts</span>` : ''}</p>${
    state.tab === 'totals' ? '' : `<h2>${MONTHS[state.month]} totals</h2>${totalsTable()}${openList()}`}`; // no need for them twice when the Totals tab is open
  if (focused) $('side').querySelector(`[data-day="${focused}"]`)?.focus({ preventScroll: true });
}
function goToDay(d) {
  if (state.tab !== 'calendar') { state.tab = 'calendar'; render(); }
  const row = $('calendar').querySelector(`[data-key="${ym()}-${pad(d)}|D"]`).closest('tr');
  row.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  row.classList.remove('found'); void row.offsetWidth; row.classList.add('found');
}

function totalsTable() {
  const me = myName(), rows = people().map((p) => [p, totals(p)]);
  if (!rows.length) return `<p class="note">Nobody has taken a shift in ${MONTHS[state.month]} yet.</p>`;
  const cls = (i) => (i === 2 || i === 6 ? 'n g' : 'n');
  const shared = Object.values(state.claims).some((names) => names.length > 1);
  return `<table class="totals"><thead><tr><th scope="col">Name</th>${COLS.map(([n], i) => `<th scope="col" class="${cls(i)}">${n}</th>`).join('')}</tr></thead><tbody>${
    rows.map(([p, t]) => `<tr class="${me && same(p, me) ? 'me' : ''}"><th scope="row">${esc(p)}${me && same(p, me) ? '<span class="sr"> (you)</span>' : ''}</th>${COLS.map(([, get], i) => `<td class="${cls(i)}">${get(t)}</td>`).join('')}</tr>`).join('')
  }</tbody></table><p class="note">Weekend means shifts that start on Saturday or Sunday.${shared ? ' A shift with two names counts for both people.' : ''}</p>`;
}
/* Runs with the totals, wherever they are shown */
function openList() {
  const { by, open, of } = openShifts();
  return `<h3 class="openhead">Open shifts <span>${open} of ${of}</span></h3><dl class="openlist">${
    by.map(([s, days]) => `<div><dt>${heading(s)}</dt><dd>${ranges(days).map((r) => `<span>${r}</span>`).join(', ') || '<i>None</i>'}</dd></div>`).join('')}</dl>`;
}
function renderTotals() { $('totals').innerHTML = totalsTable() + openList(); }

function listText() {
  const mon = MONTHS[state.month].slice(0, 3), keys = Object.keys(state.claims).sort();
  const lines = [`Gardendale FED shift requests, ${MONTHS[state.month]} ${state.year}`, ''];
  for (const p of people()) {
    const mine = keys.filter((k) => state.claims[k].some((n) => same(n, p)));
    lines.push(`${p} (${mine.length} shift${mine.length > 1 ? 's' : ''})`);
    for (const s of SHIFTS) {
      const ds = mine.filter((k) => k.endsWith('|' + s.id)).map((k) => +k.slice(8, 10) + (state.claims[k].length > 1 ? '*' : ''));
      if (ds.length) lines.push(`  ${s.name} (${s.time}): ${mon} ${ds.join(', ')}`);
    }
    lines.push('');
  }
  const { by, open, of } = openShifts();
  lines.push(`Open for the pool: ${open} of ${of} shifts`);
  if (open) for (const [s, days] of by) lines.push(`  ${s.name} (${s.time}): ${days.length ? `${mon} ${ranges(days).join(', ')}` : 'none'}`);
  const multi = keys.filter((k) => state.claims[k].length > 1);
  if (multi.length) { lines.push('', '* More than one name on this shift, in the order they signed up:'); for (const k of multi) lines.push(`  ${label(k)}: ${state.claims[k].join(', ')}`); }
  if (state.clashes.length) {
    lines.push('', 'Same person with less than 10 hours between shifts:');
    for (const c of state.clashes) lines.push(`  ${c.name}: ${label(c.first)} and ${label(c.second)} (${c.gap < 0 ? 'overlap' : c.gap ? `${c.gap} hours between` : 'back to back'})`);
  }
  return lines.join('\n');
}

function render() {
  $('monthname').textContent = `${MONTHS[state.month]} ${state.year}`;
  for (const b of document.querySelectorAll('[data-act="tab"]')) b.setAttribute('aria-pressed', b.dataset.id === state.tab);
  for (const id of ['calendar', 'totals', 'list']) $(id).hidden = state.tab !== id || !state.claims;
  for (const id of ['how', 'tools']) $(id).hidden = state.editing;
  $('editbar').hidden = !state.editing; $('lock').hidden = !state.admin;
  $('side').hidden = !state.claims;
  if (!state.claims) { renderMine(); return; }
  $('names').innerHTML = state.people.map((p) => `<option value="${esc(p)}">`).join('');
  renderMine(); renderCalendar(); renderSide(); renderTotals(); renderEdit();
  const text = listText(); if ($('out').value !== text) $('out').value = text;
  if ($('log').open) loadLog();
}

function logLine(r) {
  const who = esc(r.name), shift = esc(label(`${r.day}|${r.shift}`));
  if (r.admin) return r.did === 'took' ? `Admin put ${who} on ${shift}` : `Admin took ${who} off ${shift}`;
  return `${who} ${r.did} ${shift}`;
}
let logRev = null;
async function loadLog() {
  if (logRev === state.rev) return;
  logRev = state.rev;
  try {
    const res = await api('/api/log'); if (!res.ok) throw new Error(res.status);
    const rows = await res.json();
    $('logrows').innerHTML = rows.map((r) => `<li><time>${new Date(r.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time> ${logLine(r)}</li>`).join('') || '<li>No changes yet.</li>';
  } catch { logRev = null; }
}
$('log').addEventListener('toggle', () => { if ($('log').open) loadLog(); });

/* The person's shifts in the month on screen, as a file their own calendar can open. Made here, not on the server. */
function exportMine() {
  const me = myName(), mine = [];
  for (let d = 1; d <= daysIn(); d++) for (const shift of SHIFTS) {
    const day = `${ym()}-${pad(d)}`; if (state.claims[`${day}|${shift.id}`]?.some((n) => same(n, me))) mine.push({ day, shift });
  }
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([icsFile(me, mine)], { type: 'text/calendar' })); // iPhones have refused the file when the type also names a charset
  a.href = url; a.download = `gfed-requested-shifts-${ym()}-${me.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}.ics`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60e3);
  toast(`Exported ${count(mine.length)} for ${MONTHS[state.month]}. These are requests, not the final schedule.`);
}

function showMonth(year, month) { Object.assign(state, { year, month, claims: null, rev: null }); render(); refresh(); }
function move(by) { const d = new Date(state.year, state.month + by, 1); showMonth(d.getFullYear(), d.getMonth()); }
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  switch (b.dataset.act) {
    case 'prev': move(-1); return;
    case 'next': move(1); return;
    case 'day': goToDay(+b.dataset.day); return;
    case 'tab': state.tab = b.dataset.id; render(); return;
    case 'slot': tap(b.dataset.key); return;
    case 'edit': if (state.admin) startEditing(); else askAdmin(); return;
    case 'mail': openMail(); return;
    case 'editdone': state.editing = false; render(); return;
    case 'adminoff': adminOff(); return;
    case 'mailback': mailStep(false); return;
    case 'mailadd': addMail(); return;
    case 'takeoff': takeOff(editing, state.claims[editing][+b.dataset.i]); return;
    case 'close': b.closest('dialog').close(); return;
    case 'export': exportMine(); return;
    case 'clear': $('nm').value = ''; nameChanged(); $('nm').focus(); return;
    case 'copy': {
      const t = $('out'); t.select();
      navigator.clipboard.writeText(t.value).then(() => toast('Copied. Paste it into an email.'), () => toast('Select the list and copy it by hand.'));
    }
  }
});

const store = { get: () => { try { return localStorage.getItem(NAME_STORE) || ''; } catch { return ''; } }, set: (v) => { try { localStorage.setItem(NAME_STORE, v); } catch { /* private browsing */ } } };
$('nm').value = store.get();
function nameChanged() { store.set(myName()); renderMine(); if (state.claims) { renderCalendar(); renderSide(); renderTotals(); } }
$('nm').addEventListener('input', nameChanged);
render(); refresh();
