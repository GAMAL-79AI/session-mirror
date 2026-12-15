// Session Mirror · analysis engine.
// Turns timed words into speaker turns and a mirror of the session.
// Plain rules, no AI, so every number can be checked against the transcript.
// MIT License · made by 79 Elements

/* ------------------------------------------------------------- utterances */

/** Group timed words into utterances, splitting at pauses and sentence ends. */
// Every sentence is its own utterance: speakers change at sentence ends far more often than inside them.
export function splitUtterances(words, { pause = 0.7, sentencePause = 0, maxLen = 18 } = {}) {
  const out = [];
  let cur = null;
  for (const w of words) {
    const text = (w.text ?? '').trim();
    if (!text) continue;
    const [s, e0] = w.timestamp ?? [w.start, w.end];
    const e = e0 ?? s;
    if (cur) {
      const gap = s - cur.end;
      const endsSentence = /[.?!]["')\]]?$/.test(cur.text);
      if (gap >= pause || (endsSentence && gap >= sentencePause) || (endsSentence && cur.end - cur.start >= maxLen)) {
        out.push(cur); cur = null;
      }
    }
    if (!cur) cur = { start: s, end: e, text };
    else { cur.end = Math.max(cur.end, e); cur.text += ' ' + text; }
  }
  if (cur) out.push(cur);
  return out.map(u => ({ ...u, text: tidy(u.text) }));
}

const tidy = t => t.replace(/\s+([,.?!;:])/g, '$1').replace(/\s+/g, ' ').trim();

/* --------------------------------------------------------------- speakers */

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const norm = a => { const n = Math.sqrt(dot(a, a)) || 1; return Array.from(a, x => x / n); };

/**
 * Two-speaker clustering of utterance voice embeddings (cosine k-means, k = 2).
 * Utterances without an embedding (too short) take the speaker of their neighbours.
 */
export function assignSpeakers(utts) {
  const idx = utts.map((u, i) => (u.embedding ? i : -1)).filter(i => i >= 0);
  if (idx.length < 2) return utts.map(u => ({ ...u, speaker: 0 }));
  const E = new Map(idx.map(i => [i, norm(utts[i].embedding)]));
  // Start from the two voices that are least alike.
  let a = idx[0], b = idx[1], worst = Infinity;
  const first = E.get(idx[0]);
  for (const i of idx) { const d = dot(first, E.get(i)); if (d < worst) { worst = d; b = i; } }
  worst = Infinity;
  for (const i of idx) { const d = dot(E.get(b), E.get(i)); if (d < worst) { worst = d; a = i; } }
  let C = [E.get(a), E.get(b)];
  const label = new Map();
  for (let it = 0; it < 25; it++) {
    let moved = false;
    for (const i of idx) {
      const v = E.get(i), l = dot(v, C[0]) >= dot(v, C[1]) ? 0 : 1;
      if (label.get(i) !== l) { label.set(i, l); moved = true; }
    }
    const sum = [new Array(first.length).fill(0), new Array(first.length).fill(0)];
    for (const i of idx) { const v = E.get(i), s = sum[label.get(i)]; for (let k = 0; k < v.length; k++) s[k] += v[k]; }
    C = sum.map((s, k) => (s.some(x => x) ? norm(s) : C[k]));
    if (!moved) break;
  }
  // Short sentences the voice model is unsure about follow their neighbours instead.
  const margin = new Map(idx.map(i => [i, Math.abs(dot(E.get(i), C[0]) - dot(E.get(i), C[1]))]));
  const sorted = [...margin.values()].sort((x, y) => x - y), med = sorted[Math.floor(sorted.length / 2)] || 0;
  const out = utts.map((u, i) => ({ ...u, speaker: label.has(i) && !(u.end - u.start < 1.8 && margin.get(i) < 0.35 * med) ? label.get(i) : null }));
  for (let i = 0; i < out.length; i++) {
    if (out[i].speaker !== null) continue;
    const prev = out.slice(0, i).reverse().find(u => u.speaker !== null);
    const next = out.slice(i + 1).find(u => u.speaker !== null);
    out[i].speaker = (prev && (!next || out[i].start - prev.end <= next.start - out[i].end) ? prev : next)?.speaker ?? 0;
  }
  return out.map(({ embedding, ...u }) => u);
}

/** Join consecutive utterances by the same speaker into turns. */
export function mergeTurns(utts) {
  const turns = [];
  for (const u of utts) {
    const last = turns[turns.length - 1];
    if (last && last.speaker === u.speaker) { last.end = u.end; last.text = tidy(last.text + ' ' + u.text); }
    else turns.push({ start: u.start, end: u.end, speaker: u.speaker, text: u.text });
  }
  return turns;
}

/* ---------------------------------------------------------------- language */

export const sentences = text => (text.match(/[^.?!]+[.?!]*["')\]]?/g) || []).map(s => s.trim()).filter(Boolean);

const FILLER = /^(?:(?:so|and|but|okay|ok|well|um+|uh+|right|now|yeah|alright|then|just|hmm+|mm+|oh)[,]?\s+)+/i;
const OPEN = /^(what|how|why|where|when|who|whom|whose|which|in what way|tell me|say more|talk me through|walk me through|describe|help me understand|share|imagine|if you could|what if)\b/i;
const CLOSED = /^(do|does|did|is|are|was|were|am|can|could|would|will|should|shall|have|has|had|may|might|must|isn't|aren't|wasn't|weren't|don't|doesn't|didn't|won't|wouldn't|can't|couldn't|shouldn't|haven't|hasn't)\b/i;

/** 'open', 'closed' or 'other' for a sentence that ends with a question mark. */
export function classifyQuestion(sentence) {
  const s = sentence.replace(FILLER, '').trim();
  if (OPEN.test(s)) return 'open';
  if (CLOSED.test(s)) return 'closed';
  return 'other';
}

const ADVICE = /\b(you should|you need to|you have to|you must|you ought to|you could try|try to|my advice|i(?: would|'d) (?:suggest|recommend|advise)|if i were you|what i(?: would|'d) do|i think you should|the best thing (?:to do|is))\b/i;
const COMMIT = /\b(i will|i'll|i'm going to|i am going to|i'm gonna|i commit|my plan is|i want to start|i'm starting|starting (?:tomorrow|today|monday|this week)|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week|the end of the week))\b/i;
const SELF = /\b(i'm (?:not|just|always|never|too|so|bad|terrible|hopeless|useless|the kind of|someone who|a)|i am (?:not|just|always|never|too|bad|the kind of|someone who|a)|i can't|i cannot|i always|i never|i should|i'm afraid|i don't deserve|i'm not good enough)\b/i;
export const FEELINGS = ['afraid', 'scared', 'anxious', 'worried', 'overwhelmed', 'stuck', 'tired', 'exhausted', 'drained', 'excited', 'proud', 'guilty', 'ashamed', 'angry', 'frustrated', 'sad', 'lonely', 'hopeful', 'relieved', 'nervous', 'stressed', 'lost', 'confused', 'happy', 'grateful', 'calm', 'free', 'embarrassed', 'disappointed', 'curious', 'confident', 'jealous', 'hurt', 'resentful'];
const FEEL = new RegExp(`\\b(${FEELINGS.join('|')})\\b`, 'gi');

/* ----------------------------------------------------------------- mirror */

/** The speaker who asks the most questions is most likely the coach. */
export function guessCoach(turns) {
  const q = [0, 0], first = turns[0]?.speaker ?? 0;
  for (const t of turns) q[t.speaker] += (t.text.match(/\?/g) || []).length;
  if (q[0] === q[1]) return first;
  return q[0] > q[1] ? 0 : 1;
}

export const fmt = sec => {
  const s = Math.max(0, Math.round(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(r).padStart(2, '0')}`;
};

/**
 * The mirror. turns: [{start, end, speaker, text}], coach: speaker index.
 * Returns plain numbers and timed moments; nothing is guessed by a model.
 */
export function analyze(turns, coach) {
  const client = coach === 0 ? 1 : 0;
  const dur = turns.length ? turns[turns.length - 1].end - turns[0].start : 0;
  const talk = [0, 0];
  for (const t of turns) talk[t.speaker] += Math.max(0, t.end - t.start);
  const total = talk[0] + talk[1] || 1;

  const q = { open: [], closed: [], other: [] }, stacked = [], advice = [], interrupts = [], space = [];
  const commitments = [], selfTalk = [], feelings = new Map();
  let longest = null;

  turns.forEach((t, i) => {
    const prev = turns[i - 1];
    const ss = sentences(t.text);
    if (t.speaker === coach) {
      const qs = ss.filter(s => s.endsWith('?'));
      qs.forEach(s => q[classifyQuestion(s)].push({ at: t.start, text: s }));
      if (qs.length >= 2) stacked.push({ at: t.start, text: qs.join(' '), count: qs.length });
      ss.filter(s => ADVICE.test(s)).forEach(s => advice.push({ at: t.start, text: s }));
      if (!longest || t.end - t.start > longest.end - longest.start) longest = t;
      if (prev && prev.speaker === client) {
        const gap = t.start - prev.end;
        space.push({ at: prev.end, gap });
        if (gap < 0.15 && !/[.?!]["')\]]?$/.test(prev.text)) interrupts.push({ at: t.start, text: prev.text.split(' ').slice(-8).join(' ') + ' …' });
      }
    } else {
      ss.filter(s => COMMIT.test(s)).forEach(s => commitments.push({ at: t.start, text: s }));
      ss.filter(s => SELF.test(s)).forEach(s => selfTalk.push({ at: t.start, text: s }));
      for (const m of t.text.matchAll(FEEL)) {
        const w = m[1].toLowerCase();
        if (!feelings.has(w)) feelings.set(w, { word: w, count: 0, at: t.start });
        feelings.get(w).count++;
      }
    }
  });

  const asked = q.open.length + q.closed.length + q.other.length;
  const gaps = space.map(s => s.gap).sort((a, b) => a - b);
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
  const opened = turns.filter(t => t.speaker === client).sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, 3)
    .map(t => ({ at: t.start, seconds: t.end - t.start, text: t.text }));

  const m = {
    duration: dur, coach, client,
    talk: { coach: talk[coach], client: talk[client], coachShare: talk[coach] / total },
    questions: { total: asked, open: q.open, closed: q.closed, other: q.other, openShare: asked ? q.open.length / asked : 0, perTenMinutes: dur ? asked / (dur / 600) : 0 },
    stacked, advice, interrupts,
    space: { median, held: space.filter(s => s.gap >= 3).length, transitions: space.length },
    longestCoachTurn: longest ? { at: longest.start, seconds: longest.end - longest.start, text: longest.text } : null,
    opened, commitments, selfTalk: selfTalk.slice(0, 8),
    feelings: [...feelings.values()].sort((a, b) => b.count - a.count),
    turns: turns.length,
  };
  m.tip = tip(m);
  return m;
}

/** One concrete thing to try next time, tied to a moment. Plain rules; the AI may rewrite it. */
export function tip(m) {
  const share = m.talk.coachShare;
  if (share > 0.5 && m.longestCoachTurn) {
    return { at: m.longestCoachTurn.at, title: 'Leave more room',
      text: `You spoke for ${Math.round(share * 100)}% of the talking time. Your longest stretch was ${fmt(m.longestCoachTurn.seconds)} at ${fmt(m.longestCoachTurn.at)}. Next time, try stopping after one sentence and asking what they make of it.` };
  }
  if (m.advice.length) {
    const a = m.advice[0];
    return { at: a.at, title: 'Ask before you advise',
      text: `At ${fmt(a.at)} you said “${a.text}” A question here, like “What options do you already see?”, could let them find it themselves.` };
  }
  if (m.questions.closed.length > m.questions.open.length && m.questions.closed.length) {
    const c = m.questions.closed[0];
    return { at: c.at, title: 'Open the question',
      text: `At ${fmt(c.at)} you asked “${c.text}” That invites a yes or no. Starting with “what” or “how” invites a story.` };
  }
  if (m.stacked.length) {
    const s = m.stacked[0];
    return { at: s.at, title: 'One question at a time',
      text: `At ${fmt(s.at)} you asked ${s.count} questions in a row. Ask one, then wait: they can only answer one.` };
  }
  if (m.space.transitions && m.space.median < 1) {
    return { at: null, title: 'Let the silence work',
      text: `You usually answered within ${m.space.median.toFixed(1)} seconds. Waiting three seconds after they finish often brings out what they were about to say next.` };
  }
  return { at: null, title: 'Keep doing this',
    text: `The client did most of the talking and most of your questions were open. That is the shape of a session that belongs to the client.` };
}

/* ------------------------------------------------------------------ export */

export function toMarkdown(m, turns, names, notes) {
  const n = s => (s === m.coach ? names.coach : names.client);
  const L = [];
  L.push(`# Session notes`, '', `Length ${fmt(m.duration)} · ${names.coach} ${Math.round(m.talk.coachShare * 100)}% of the talking · ${m.questions.total} questions (${m.questions.open.length} open)`, '');
  if (notes) L.push('## Summary', '', notes.trim(), '');
  if (m.commitments.length) L.push('## What they said they will do', '', ...m.commitments.map(c => `- ${c.text} (${fmt(c.at)})`), '');
  if (m.feelings.length) L.push('## Feeling words they used', '', m.feelings.map(f => f.word).join(', '), '');
  if (m.selfTalk.length) L.push('## How they spoke about themselves', '', ...m.selfTalk.map(c => `- “${c.text}” (${fmt(c.at)})`), '');
  L.push('## For next time', '', `**${m.tip.title}.** ${m.tip.text}`, '');
  L.push('## Transcript', '', ...turns.map(t => `**${n(t.speaker)}** (${fmt(t.start)}): ${t.text}`), '');
  L.push('---', 'Made privately on this device with Session Mirror. Nothing was uploaded.');
  return L.join('\n');
}
