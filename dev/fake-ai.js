// The real Worker with a stand-in AI that costs nothing: it answers with whatever was pasted, so a check writes the reply itself.
// Emails about changes are kept in memory instead of sent, wait seconds instead of minutes, and can be read at /dev/mail.
// /dev/second-name puts a second name on a shift, which the real calendar allowed until December 2026. Shifts like that may still exist.
import worker, { Calendar as RealCalendar } from '../src/worker.js';

export class Calendar extends RealCalendar {
  constructor(ctx, env) {
    const box = [];
    super(ctx, { ...env, EMAIL: { async send(m) { box.push(m); if (m.text.includes('Bounce') && box.filter((x) => x.text.includes('Bounce')).length === 1) throw Object.assign(new Error('no'), { code: 'E_DELIVERY_FAILED' }); } } });
    this.box = box; this.mail = { quiet: 1500, most: 4000, retry: 1000 };
  }
  secondName({ day, shift, name }) { this.put(day, shift, name, false, Date.now()); this.changed(); }
  outbox() { return { waiting: this.mailSince() !== undefined, mail: this.box }; }
}

let calls = 0;
const AI = {
  async run(model, request, options) {
    calls++;
    const pasted = request.messages[0].content.match(/<emails>\n([\s\S]*)\n<\/emails>/)[1];
    if (pasted === 'no credits') throw new Error('Insufficient unified billing credits. Please add additional credits.');
    if (pasted === 'broken') throw new Error('Something else went wrong');
    if (pasted === 'refused') return { type: 'message', stop_reason: 'refusal', content: [] };
    if (pasted === 'second try') return { type: 'message', stop_reason: calls % 2 ? 'schema_enforcement_failed' : 'end_turn', content: [{ type: 'text', text: '{"month":7,"people":[]}' }] };
    if (pasted === 'show the call') return { type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ month: 7, people: [{ name: 'Call', note: JSON.stringify([model, options, request.output_config.effort]) }] }) }] };
    if (pasted.startsWith('slow ')) await new Promise((r) => setTimeout(r, 1500));
    return { type: 'message', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: pasted.replace(/^slow /, '').replace(/^From:.*$/gm, '') }] };
  },
};
export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname, calendar = env.CALENDAR.get(env.CALENDAR.idFromName('gardendale'));
    if (path === '/dev/mail') return Response.json(await calendar.outbox());
    if (path === '/dev/second-name') { await calendar.secondName(await request.json()); return new Response(null, { status: 204 }); }
    return worker.fetch(request, { ...env, AI }, ctx);
  },
};
