// Small pieces of the page that can be checked without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

test('open dates in a row are joined up, and nothing is lost', () => {
  const ranges = new Function(`${app.match(/^function ranges\([\s\S]*?^}/m)[0]}; return ranges;`)();
  for (const [days, want] of [[[], []], [[4], ['4']], [[4, 5], ['4', '5']], [[4, 5, 6], ['4–6']], [[1, 3, 4, 5, 7, 8, 30], ['1', '3–5', '7', '8', '30']], [Array.from({ length: 31 }, (_, i) => i + 1), ['1–31']]]) assert.deepEqual(ranges(days), want);
  for (let n = 0; n < 500; n++) {
    const days = Array.from({ length: 31 }, (_, i) => i + 1).filter((d) => Math.sin(n * 97 + d * 31) > 0);
    const back = ranges(days).flatMap((r) => { const [a, b = a] = r.split('–').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
    assert.deepEqual(back, days);
  }
});
