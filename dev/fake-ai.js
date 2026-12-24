// The real Worker with a stand-in AI that costs nothing: it answers with whatever was pasted, so a check writes the reply itself.
import worker from '../src/worker.js';
export { Calendar } from '../src/worker.js';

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
export default { fetch: (request, env, ctx) => worker.fetch(request, { ...env, AI }, ctx) };
