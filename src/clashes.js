export const STARTS = { D: 6, D2: 10, E: 16, N: 20 }, LENGTH = 10; // hours. The page has its own copy in SHIFTS (public/app.js), and a test checks they agree.
const OFF = 10; // hours. Less than this between two shifts is pointed out. The list names the number too (listText in public/app.js).

/**
 * Pairs of shifts one person can't comfortably work: they overlap, or there are too few hours between them.
 * Takes rows of { day: '2027-04-01', shift: 'D', name, key }, and gives back [{ name, first, second, overlap, gap }] in date order.
 * `gap` is the hours between them: 0 is back to back, and less than 0 is an overlap. `overlap` says only the last, for pages opened before `gap` was added.
 */
export function findClashes(rows) {
  const mine = new Map();
  for (const r of rows) {
    const from = Date.parse(`${r.day}T00:00:00Z`) / 36e5 + STARTS[r.shift];
    if (!mine.has(r.key)) mine.set(r.key, []);
    mine.get(r.key).push({ id: `${r.day}|${r.shift}`, from, name: r.name });
  }
  const out = [];
  for (const shifts of mine.values()) {
    shifts.sort((a, b) => a.from - b.from);
    shifts.forEach((a, i) => {
      for (const b of shifts.slice(i + 1)) {
        const gap = b.from - a.from - LENGTH;
        if (gap >= OFF) break;
        out.push({ name: a.name, first: a.id, second: b.id, overlap: gap < 0, gap, from: a.from });
      }
    });
  }
  return out.sort((a, b) => a.from - b.from).map(({ from, ...c }) => c);
}
