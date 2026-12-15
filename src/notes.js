// Session Mirror · private session notes.
// Uses the browser's own built-in AI when it is ready (Chrome), otherwise downloads a small
// open model (Qwen 3.5, 2B) that runs on this device with WebLLM. Nothing is sent anywhere.
import { fmt } from './analyze.js';

const WEBLLM = 'https://esm.run/@mlc-ai/web-llm@0.2.89';
export const LOCAL_MODEL = 'Qwen3.5-2B-q4f16_1-MLC';
let engine = null;

const clean = s => String(s ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*<\/?think>\s*/g, '').trim();

/** Returns { name, ask(system, user) } for the best private model this browser has. */
export async function getEngine(onProgress = () => {}) {
  if (engine) return engine;
  try {
    if (globalThis.LanguageModel && (await LanguageModel.availability()) === 'available') {
      engine = {
        name: 'Chrome built-in AI',
        ask: async (system, user) => {
          const s = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: system }] });
          try { return clean(await s.prompt(user)); } finally { s.destroy?.(); }
        },
      };
      return engine;
    }
  } catch { /* fall through to the local model */ }
  if (!navigator.gpu) throw new Error('Session notes need a browser with WebGPU, such as a recent Chrome or Edge on a laptop.');
  const { CreateMLCEngine } = await import(WEBLLM);
  const llm = await CreateMLCEngine(LOCAL_MODEL, { initProgressCallback: p => onProgress(p) });
  engine = {
    name: 'Qwen 3.5 (2B), running in this browser',
    ask: async (system, user) => {
      const r = await llm.chat.completions.create({
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0.3, max_tokens: 700, extra_body: { enable_thinking: false },
      });
      return clean(r.choices[0].message.content);
    },
  };
  return engine;
}

const SYSTEM = 'You help a coach write private notes after a session. Use only what is in the text you are given. Never invent facts, names or numbers. Write in plain, warm English. Do not give the client advice.';

/** Map-reduce over the transcript so long sessions fit a small model's context. */
export async function writeNotes(turns, m, names, onStep = () => {}) {
  const who = s => (s === m.coach ? names.coach : names.client);
  const lines = turns.map(t => `${who(t.speaker)} (${fmt(t.start)}): ${t.text}`);
  const parts = [];
  let cur = '';
  for (const l of lines) { if (cur.length + l.length > 5500 && cur) { parts.push(cur); cur = ''; } cur += l + '\n'; }
  if (cur) parts.push(cur);

  const e = await getEngine(p => onStep({ kind: 'load', ...p }));
  const bits = [];
  for (let i = 0; i < parts.length; i++) {
    onStep({ kind: 'read', done: i, total: parts.length, name: e.name });
    bits.push(await e.ask(SYSTEM,
      `Part ${i + 1} of ${parts.length} of a coaching session between ${names.coach} (the coach) and ${names.client} (the client).\n\n${parts[i]}\n\nIn 3 to 5 short bullet points, note what ${names.client} explored, any insight or shift, and anything they decided. Use their own words where you can.`));
  }
  onStep({ kind: 'write', name: e.name });
  const facts = [
    m.commitments.length ? `They said they will: ${m.commitments.map(c => c.text).join(' | ')}` : 'They did not state a clear commitment.',
    m.feelings.length ? `Feelings they named: ${m.feelings.map(f => f.word).join(', ')}` : '',
  ].filter(Boolean).join('\n');
  const notes = await e.ask(SYSTEM,
    `Notes from each part of the session:\n${bits.join('\n')}\n\n${facts}\n\nWrite the session notes with exactly these four headings in bold: **What we explored**, **What shifted**, **What they will do**, **A question to open next session**. Under 170 words in total. If something is not in the notes, write "Not discussed".`);
  let better = null;
  const moment = m.advice[0] || m.questions.closed[0];
  if (moment) {
    better = await e.ask(SYSTEM,
      `At ${fmt(moment.at)} the coach said: "${moment.text}"\nSuggest one open coaching question (starting with "What" or "How") the coach could have asked instead. It must let the client find their own answer: do not suggest or hint at any solution, and do not repeat the coach's idea. Under 15 words. Reply with the question only.`);
  }
  return { notes, better, engine: e.name };
}
