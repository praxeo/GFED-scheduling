export const STARTS = { D: 6, D2: 10, E: 16, N: 20 }, LENGTH = 10; // hours. The page has its own copy in SHIFTS (public/app.js), and a test checks they agree.

/**
 * Pairs of shifts one person can't comfortably work: they overlap, or the second starts the moment the first ends.
 * Takes rows of { day: '2027-04-01', shift: 'D', name, key }, and gives back [{ name, first, second, overlap }] in date order.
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
        if (b.from > a.from + LENGTH) break;
        out.push({ name: a.name, first: a.id, second: b.id, overlap: b.from < a.from + LENGTH, from: a.from });
      }
    });
  }
  return out.sort((a, b) => a.from - b.from).map(({ from, ...c }) => c);
}
