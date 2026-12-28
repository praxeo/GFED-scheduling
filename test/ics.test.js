// Checks the calendar file people export (public/ics.js), using the page's own shift table. Made-up names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LENGTH, STARTS } from '../src/clashes.js';

const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const icsFile = new Function(`${read('ics.js')}; return icsFile;`)();
const SHIFTS = new Function(`${read('app.js').match(/const SHIFTS = \[[\s\S]*?\];/)[0]}; return SHIFTS;`)();

const NOW = new Date('2027-01-05T12:34:56Z');
const make = (name, ...picks) => icsFile(name, picks.map(([day, id]) => ({ day, shift: SHIFTS.find((s) => s.id === id) })), NOW);
const events = (text) => text.replace(/\r\n /g, '').split('BEGIN:VEVENT\r\n').slice(1).map((e) => Object.fromEntries(e.split('\r\n').filter((l) => /^[A-Z]/.test(l)).map((l) => [l.split(/[:;]/)[0], l])));

test('the page and the server agree on when each shift starts and how long it is', () => {
  assert.deepEqual(Object.fromEntries(SHIFTS.map((s) => [s.id, s.start])), STARTS);
  for (const s of SHIFTS) assert.equal(s.hours, LENGTH, s.id);
});

test('each shift is an event in Gardendale time, and evenings and nights end the next day', () => {
  const out = events(make('Vega', ['2027-04-14', 'D'], ['2027-04-14', 'D2'], ['2027-04-14', 'E'], ['2027-04-30', 'N'], ['2027-12-31', 'N']));
  assert.deepEqual(out.map((e) => [e.SUMMARY, e.DTSTART, e.DTEND]), [
    ['SUMMARY:GFED – Day', 'DTSTART;TZID=America/Chicago:20270414T060000', 'DTEND;TZID=America/Chicago:20270414T160000'],
    ['SUMMARY:GFED – D2', 'DTSTART;TZID=America/Chicago:20270414T100000', 'DTEND;TZID=America/Chicago:20270414T200000'],
    ['SUMMARY:GFED – Evening', 'DTSTART;TZID=America/Chicago:20270414T160000', 'DTEND;TZID=America/Chicago:20270415T020000'],
    ['SUMMARY:GFED – Night', 'DTSTART;TZID=America/Chicago:20270430T200000', 'DTEND;TZID=America/Chicago:20270501T060000'],
    ['SUMMARY:GFED – Night', 'DTSTART;TZID=America/Chicago:20271231T200000', 'DTEND;TZID=America/Chicago:20280101T060000'],
  ]);
});

test('nights over a clock change still run 8p to 6a, and the file says when clocks change', () => {
  const text = make('Vega', ['2027-03-13', 'N'], ['2027-11-06', 'N']);
  assert.deepEqual(events(text).map((e) => e.DTEND), ['DTEND;TZID=America/Chicago:20270314T060000', 'DTEND;TZID=America/Chicago:20271107T060000']);
  assert.match(text, /BEGIN:DAYLIGHT\r\nTZOFFSETFROM:-0600\r\nTZOFFSETTO:-0500\r\n[\s\S]*?RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\r\nEND:DAYLIGHT/);
  assert.match(text, /BEGIN:STANDARD\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0600\r\n[\s\S]*?RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU\r\nEND:STANDARD/);
});

test('events say they are requests, and where', () => {
  const [e] = events(make('Vega', ['2027-04-14', 'N']));
  assert.equal(e.LOCATION, 'LOCATION:Gardendale Freestanding Emergency Department');
  assert.equal(e.STATUS, 'STATUS:TENTATIVE');
  assert.match(e.DESCRIPTION, /^DESCRIPTION:Requested shift\\, not a final schedule\./);
});

test('exporting again gives the same ids, however the name is capitalized, and no two events share one', () => {
  const picks = [['2027-04-14', 'D'], ['2027-04-14', 'D2'], ['2027-04-15', 'D']], ids = (name) => events(make(name, ...picks)).map((e) => e.UID);
  assert.deepEqual(ids('Vega'), ids('VEGA'));
  assert.equal(new Set([...ids('Vega'), ...ids('Wu')]).size, 6);
});

test('the file follows the format: CRLF, short lines, and nothing odd from an unusual name', () => {
  for (const name of ['Vega', "O'Neal-Núñez", 'Van Horn; Jr, 王\\', 'x'.repeat(30)]) {
    const text = make(name, ['2027-04-14', 'N']);
    assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:') && text.endsWith('END:VCALENDAR\r\n'));
    assert.doesNotMatch(text.replaceAll('\r\n', ''), /[\r\n]/);
    for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
    assert.match(events(text)[0].UID, /^UID:[\w%.!~*'()-]+@gfedschedule\.com$/);
  }
});
