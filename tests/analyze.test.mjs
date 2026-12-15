// node tests/analyze.test.mjs
import assert from 'node:assert/strict';
import { splitUtterances, assignSpeakers, mergeTurns, classifyQuestion, guessCoach, analyze, toMarkdown, fmt, sentences } from '../src/analyze.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('questions are classified', () => {
  assert.equal(classifyQuestion('What would make this week feel lighter?'), 'open');
  assert.equal(classifyQuestion('So, how did that land for you?'), 'open');
  assert.equal(classifyQuestion('Tell me more about that?'), 'open');
  assert.equal(classifyQuestion('Do you think that would help?'), 'closed');
  assert.equal(classifyQuestion('Okay, and is that true?'), 'closed');
  assert.equal(classifyQuestion("Didn't you say that before?"), 'closed');
  assert.equal(classifyQuestion('Really?'), 'other');
});

t('words split into utterances at pauses and sentence ends', () => {
  const W = (text, s, e) => ({ text, timestamp: [s, e] });
  const u = splitUtterances([W('Hello', 0, .4), W('there.', .45, .8), W('How', 1.3, 1.5), W('are', 1.55, 1.7), W('you?', 1.75, 2), W('Fine', 4, 4.3)]);
  assert.deepEqual(u.map(x => x.text), ['Hello there.', 'How are you?', 'Fine']);
  assert.equal(u[1].start, 1.3);
});

t('two voices are separated and short pieces follow their neighbours', () => {
  const A = [1, 0, 0.1], B = [0, 1, 0.1];
  const u = assignSpeakers([
    { start: 0, end: 2, text: 'a1', embedding: A }, { start: 2.1, end: 2.4, text: 'a2' },
    { start: 3, end: 5, text: 'b1', embedding: B }, { start: 5.5, end: 7, text: 'a3', embedding: [0.9, 0.1, 0.1] },
  ]);
  assert.deepEqual(u.map(x => x.speaker === u[0].speaker), [true, true, false, true]);
  assert.ok(!('embedding' in u[0]));
});

t('turns merge and the coach is the one who asks', () => {
  const turns = mergeTurns([
    { start: 0, end: 3, speaker: 1, text: 'What brings you here today?' },
    { start: 3.5, end: 10, speaker: 0, text: "I'm stuck at work." },
    { start: 10.2, end: 14, speaker: 0, text: "I always say yes." },
    { start: 16, end: 18, speaker: 1, text: 'How does saying yes serve you?' },
  ]);
  assert.equal(turns.length, 3);
  assert.equal(turns[1].text, "I'm stuck at work. I always say yes.");
  assert.equal(guessCoach(turns), 1);
});

t('the mirror counts what happened', () => {
  const C = 0, K = 1;
  const turns = [
    { start: 0, end: 20, speaker: C, text: 'Welcome back. What would you like to focus on today? And is it the same as last week?' },
    { start: 23, end: 60, speaker: K, text: "I feel overwhelmed. I'm not good enough at saying no and I always end up exhausted." },
    { start: 60.05, end: 70, speaker: C, text: 'You should just block your calendar.' },
    { start: 74, end: 100, speaker: K, text: "I'll block Friday mornings. I will tell my manager by Monday. I feel hopeful" },
    { start: 100.1, end: 104, speaker: C, text: 'How will you know it worked?' },
  ];
  const m = analyze(turns, C);
  assert.equal(m.questions.total, 3);
  assert.equal(m.questions.open.length, 2);
  assert.equal(m.questions.closed.length, 1);
  assert.equal(m.stacked.length, 1);
  assert.equal(m.advice.length, 1);
  assert.equal(m.commitments.length, 2);
  assert.ok(m.selfTalk.length >= 1);
  assert.deepEqual(m.feelings.map(f => f.word).sort(), ['exhausted', 'hopeful', 'overwhelmed']);
  assert.equal(m.interrupts.length, 1, 'cut in after an unfinished sentence');
  assert.equal(m.space.held, 0);
  assert.equal(Math.round(m.talk.coachShare * 100), 35);
  assert.equal(m.tip.title, 'Ask before you advise');
  const md = toMarkdown(m, turns, { coach: 'Coach', client: 'Client' }, null);
  assert.ok(md.includes("I'll block Friday mornings."));
  assert.ok(md.includes('Nothing was uploaded'));
});

t('helpers', () => {
  assert.equal(fmt(75), '1:15');
  assert.equal(fmt(3725), '1:02:05');
  assert.deepEqual(sentences('One. Two? Three'), ['One.', 'Two?', 'Three']);
});

console.log(`\n${n} tests passed`);
