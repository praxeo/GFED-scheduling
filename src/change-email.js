import { HOME } from './address.js';

const NAMES = { D: 'Day', D2: 'D2', E: 'Evening', N: 'Night' };
const count = (n) => `${n} shift${n === 1 ? '' : 's'}`;
function label(day, shift) {
  const at = new Date(`${day}T00:00:00Z`), part = (o) => at.toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
  return `${NAMES[shift]} ${part({ weekday: 'short' })} ${part({ month: 'short', day: 'numeric' })}`;
}
const labelKey = (id) => label(...id.split('|'));

/**
 * One plain email that says what changed, or null if nothing did.
 * `took` and `gave` are rows of { day, shift, name, key, admin }. `shared` maps 'day|shift' to its names when there is more than one.
 */
export function changeEmail({ took, gave, clashes, shared }) {
  if (!took.length && !gave.length) return null;
  const people = new Map();
  for (const [did, rows] of [['took', took], ['gave', gave]]) {
    for (const r of rows) {
      if (!people.has(r.key)) people.set(r.key, { name: r.name, took: [], gave: [] });
      people.get(r.key)[did].push(r);
    }
  }
  const everyone = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));

  const lines = [];
  for (const p of everyone) {
    lines.push(p.name);
    for (const [title, rows] of [
      ['Took', p.took.filter((r) => !r.admin)], ['Added by admin', p.took.filter((r) => r.admin)],
      ['Gave back', p.gave.filter((r) => !r.admin)], ['Removed by admin', p.gave.filter((r) => r.admin)],
    ]) if (rows.length) lines.push(`  ${title}: ${rows.map((r) => label(r.day, r.shift)).join(', ')}`);
    lines.push('');
  }

  const watch = [
    ...clashes.map((c) => `  ${c.name}: ${labelKey(c.first)} and ${labelKey(c.second)} ${c.overlap ? 'overlap' : 'are back to back'}`),
    ...Object.entries(shared).map(([id, names]) => `  ${labelKey(id)} has ${names.length} names: ${names.join(', ')}`),
  ];
  if (watch.length) lines.push('Worth a look', ...watch, '');
  lines.push(`Calendar and list for the scheduler: https://${HOME}`);

  const one = everyone[0], did = [one.took.length && `+${count(one.took.length)}`, one.gave.length && `-${count(one.gave.length)}`].filter(Boolean).join(', ');
  const some = everyone.slice(0, 3).map((p) => p.name).join(', '), more = everyone.length - 3;
  const subject = everyone.length === 1 ? `Gardendale shifts: ${one.name} ${did}` : `Gardendale shifts changed: ${some}${more > 0 ? ` and ${more} more` : ''}`;
  return { subject, text: lines.join('\n') };
}
