// Session Mirror · the page.
import { assignSpeakers, mergeTurns, guessCoach, analyze, sentences, classifyQuestion, toMarkdown, fmt } from './analyze.js';
import { writeNotes } from './notes.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SR = 16000;
const state = { turns: [], coach: 0, m: null, notes: null, better: null, url: null, worker: null };

/* ---------------------------------------------------------------- start */
const consent = $('#consent'), choose = $('#choose'), file = $('#file'), drop = $('#drop');
consent.addEventListener('change', () => { choose.disabled = !consent.checked; });
choose.addEventListener('click', () => file.click());
file.addEventListener('change', () => file.files[0] && start(file.files[0]));
['dragenter', 'dragover'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', ev => {
  const f = ev.dataTransfer.files[0];
  if (!f) return;
  if (!consent.checked) { $('#device').innerHTML = '<span class="error">Please tick the consent box first: only review sessions your client agreed to.</span>'; return; }
  start(f);
});
$('#sample').addEventListener('click', async () => {
  const r = await fetch('./sample/sample-session.mp3');
  start(new File([await r.blob()], 'sample-session.mp3', { type: 'audio/mpeg' }), { sample: true });
});
$('#again').addEventListener('click', () => location.reload());

(async () => {
  let gpu = false;
  try { gpu = !!(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch {}
  $('#device').textContent = gpu
    ? 'Your browser can use your graphics chip: a one-hour session takes a few minutes.'
    : 'This browser has no WebGPU, so it will use your processor: it works, but slowly. Chrome or Edge on a laptop is fastest.';
})();

/* ---------------------------------------------------------------- audio */
async function decode(f) {
  const buf = await f.arrayBuffer();
  const ctx = new AudioContext();
  const audio = await ctx.decodeAudioData(buf);
  ctx.close();
  const off = new OfflineAudioContext(1, Math.ceil(audio.duration * SR), SR);
  const src = off.createBufferSource();
  src.buffer = audio; src.connect(off.destination); src.start();
  const out = await off.startRendering();
  return out.getChannelData(0);
}

/* ---------------------------------------------------------------- work */
const STAGES = ['speech', 'listen', 'voices', 'mirror'];
function stage(s) {
  const i = STAGES.indexOf(s);
  document.querySelectorAll('#steps div').forEach((d, k) => { d.className = k < i ? 'done' : k === i ? 'on' : ''; });
}
const status = t => { $('#status').textContent = t; };
const bar = p => { $('#bar').style.width = `${Math.round(Math.max(0, Math.min(1, p)) * 100)}%`; };
const mb = b => `${Math.round(b / 1e6)} MB`;

async function start(f, { sample = false } = {}) {
  $('#start').hidden = true; $('#work').hidden = false; $('#result').hidden = true;
  stage('speech'); status('Reading the recording…'); bar(0);
  if (state.url) URL.revokeObjectURL(state.url);
  state.url = URL.createObjectURL(f);
  $('#player').src = state.url;
  let audio;
  try { audio = await decode(f); }
  catch { return fail('This file could not be read as audio. Try MP3, M4A or WAV.'); }
  const secs = audio.length / SR, minutes = secs / 60; // read before the audio moves to the worker
  if (minutes > 120) return fail('This recording is over two hours long. Please trim it to one session.');
  state.worker?.terminate();
  const w = state.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const files = new Map();
  w.onmessage = ({ data: d }) => {
    if (d.type === 'stage') {
      if (d.stage === 'speech' || d.stage === 'voices-model') { stage('speech'); status(d.note || 'Getting the voice model ready…'); }
      if (d.stage === 'listen') { stage('listen'); status(`Listening to ${fmt(secs)} of conversation…`); bar(0); }
      if (d.stage === 'voices') { stage('voices'); status('Telling the two voices apart…'); bar(0); }
    }
    if (d.type === 'download') {
      files.set(d.file, d);
      let l = 0, t = 0; files.forEach(x => { l += x.loaded; t += x.total; });
      status(`Downloading the ${d.stage === 'speech' ? 'speech' : 'voice'} model, once: ${mb(l)} of ${mb(t)}`); bar(l / t);
    }
    if (d.type === 'heard') {
      bar(d.done / d.total);
      status(`Listening… ${fmt(Math.min(d.at + 28, secs))} of ${fmt(secs)}`);
      if (d.text) $('#ticker').textContent = `“${d.text.slice(0, 180)}${d.text.length > 180 ? '…' : ''}”`;
    }
    if (d.type === 'voices') bar(d.done / d.total);
    if (d.type === 'error') fail(`Something went wrong while listening: ${d.message}`);
    if (d.type === 'stopped') location.reload();
    if (d.type === 'done') { stage('mirror'); status('Holding up the mirror…'); finish(d.utterances, sample); }
  };
  w.postMessage({ type: 'run', audio, quality: $('#accurate').checked ? 'accurate' : 'fast' }, [audio.buffer]);
}
$('#cancel').addEventListener('click', () => { state.worker?.postMessage({ type: 'stop' }); setTimeout(() => location.reload(), 400); });

function fail(msg) {
  $('#status').innerHTML = `<span class="error">${esc(msg)}</span>`;
  $('#cancel').textContent = 'Start over';
}

/* -------------------------------------------------------------- results */
function finish(utts, sample) {
  if (!utts.length) return fail('No speech was found in this recording.');
  state.turns = mergeTurns(assignSpeakers(utts));
  state.coach = guessCoach(state.turns);
  if (sample) { $('#coachName').value = 'Maya'; $('#clientName').value = 'Daniel'; }
  $('#work').hidden = true; $('#result').hidden = false;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const names = () => ({ coach: $('#coachName').value.trim() || 'Coach', client: $('#clientName').value.trim() || 'Client' });
$('#swap').addEventListener('click', () => { state.coach = state.coach ? 0 : 1; state.notes = null; state.better = null; $('#notesOut').textContent = ''; render(); });
['#coachName', '#clientName'].forEach(s => $(s).addEventListener('input', () => render()));
let resizing;
addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => state.turns.length && !$('#result').hidden && render(), 150); });

const jump = at => `<button class="link" data-at="${at}">${fmt(at)}</button>`;

function render() {
  const m = state.m = analyze(state.turns, state.coach);
  const N = names(), coach = state.coach;
  const pct = x => Math.round(x * 100);

  // timeline
  // drawn at the timeline's real width, so markers stay round on every screen
  const W = Math.round($('#tl').getBoundingClientRect().width) || 1000;
  $('#tl').setAttribute('viewBox', `0 0 ${W} 120`);
  const t0 = state.turns[0].start, D = Math.max(1, m.duration), X = t => ((t - t0) / D) * W;
  let svg = `<rect x="0" y="38" width="${W}" height="44" rx="6" fill="#f1ece2"/>`;
  for (const t of state.turns) {
    const c = t.speaker === coach;
    svg += `<rect class="m" data-at="${t.start}" x="${X(t.start).toFixed(1)}" y="${c ? 38 : 60}" width="${Math.max(0.8, X(t.end) - X(t.start)).toFixed(1)}" height="22" fill="${c ? 'var(--coach)' : 'var(--client)'}"><title>${esc((c ? N.coach : N.client) + ' · ' + fmt(t.start))}</title></rect>`;
  }
  const mark = (list, y, color, shape) => list.forEach(q => {
    const x = X(q.at).toFixed(1);
    svg += shape === 'd'
      ? `<rect class="m" data-at="${q.at}" x="${x - 4}" y="${y - 4}" width="8" height="8" fill="${color}" transform="rotate(45 ${x} ${y})"><title>${esc(fmt(q.at) + ' · ' + q.text)}</title></rect>`
      : `<circle class="m" data-at="${q.at}" cx="${x}" cy="${y}" r="4.5" fill="${color}"><title>${esc(fmt(q.at) + ' · ' + q.text)}</title></circle>`;
  });
  mark(m.questions.open, 22, 'var(--open)'); mark(m.questions.closed, 22, 'var(--closed)'); mark(m.advice, 10, 'var(--advice)', 'd');
  mark(m.commitments, 100, 'var(--commit)');
  $('#tl').innerHTML = svg;
  $('#axis').innerHTML = [0, .25, .5, .75, 1].map(k => `<span>${fmt(D * k)}</span>`).join('');

  // the mirror
  const q = m.questions, s = m.space;
  $('#cards').innerHTML = [
    `<div class="card stat"><div class="k">Talk balance</div><div class="v">${pct(m.talk.coachShare)}%<small> you</small></div>
      <div class="split"><i style="width:${pct(m.talk.coachShare)}%;background:var(--coach)"></i><i style="flex:1;background:var(--client)"></i></div>
      <p>${esc(N.client)} talked for ${fmt(m.talk.client)}, you for ${fmt(m.talk.coach)}. ${m.talk.coachShare <= 0.4 ? 'The session belonged to them.' : m.talk.coachShare <= 0.5 ? 'Close to even.' : 'You did most of the talking.'}</p></div>`,
    `<div class="card stat"><div class="k">Questions</div><div class="v">${q.total}<small> asked${m.duration >= 600 ? ` · ${q.perTenMinutes.toFixed(1)} per 10 min` : ''}</small></div>
      <div class="split"><i style="width:${q.total ? pct(q.open.length / q.total) : 0}%;background:var(--open)"></i><i style="width:${q.total ? pct(q.closed.length / q.total) : 0}%;background:var(--closed)"></i><i style="flex:1;background:#e4e1da"></i></div>
      <p>${q.open.length} open, ${q.closed.length} closed${q.other.length ? `, ${q.other.length} other` : ''}.${m.stacked.length ? ` ${m.stacked.length} time${m.stacked.length > 1 ? 's' : ''} you asked several at once (${jump(m.stacked[0].at)}).` : ''}</p></div>`,
    `<div class="card stat"><div class="k">Space after they speak</div><div class="v">${s.median.toFixed(1)}<small> seconds, typical</small></div>
      <p>You waited three seconds or more ${s.held} time${s.held === 1 ? '' : 's'} out of ${s.transitions}.${m.interrupts.length ? ` ${m.interrupts.length} possible time${m.interrupts.length > 1 ? 's' : ''} you came in before they finished (${jump(m.interrupts[0].at)}).` : ' You never seemed to cut them off.'}</p></div>`,
    `<div class="card stat"><div class="k">Advice given</div><div class="v">${m.advice.length}</div>
      <p>${m.advice.length ? `First at ${jump(m.advice[0].at)}.` : 'None: they found their own way.'}${m.longestCoachTurn ? ` Your longest stretch: ${fmt(m.longestCoachTurn.seconds)} at ${jump(m.longestCoachTurn.at)}.` : ''}</p></div>`,
  ].join('');

  // tip
  $('#tip').innerHTML = `<div class="k">For next time</div><h3>${esc(m.tip.title)}</h3><p>${esc(m.tip.text)}</p>${m.tip.at != null ? `<p>Listen back: ${jump(m.tip.at)}</p>` : ''}${state.better ? `<p class="small" style="color:#bdb6a8">A question you could ask instead:</p><div class="better">${esc(state.better)}</div>` : ''}`;

  // the client
  const li = (list, f) => list.length ? `<ul>${list.map(f).join('')}</ul>` : '<p class="small">Nothing stood out.</p>';
  $('#clientSide').innerHTML = `<h2>${esc(N.client)}, in their own words</h2>
    <h3>What they said they will do</h3>${li(m.commitments, c => `<li>${esc(c.text)} ${jump(c.at)}</li>`)}
    <h3>Feeling words they used</h3>${m.feelings.length ? `<div class="chips">${m.feelings.map(f => `<span class="chip">${esc(f.word)}${f.count > 1 ? ` ×${f.count}` : ''}</span>`).join('')}</div>` : '<p class="small">Nothing stood out.</p>'}
    <h3>How they spoke about themselves</h3>${li(m.selfTalk, c => `<li>“${esc(c.text)}” ${jump(c.at)}</li>`)}
    <h3>Where they opened up most</h3>${li(m.opened, c => `<li>${jump(c.at)}, ${Math.round(c.seconds)} seconds: “${esc(c.text.slice(0, 140))}${c.text.length > 140 ? '…' : ''}”</li>`)}`;

  // transcript with the moments marked
  const markUp = (t) => sentences(t.text).map(sn => {
    let cls = '';
    if (t.speaker === coach) {
      if (sn.endsWith('?')) cls = classifyQuestion(sn) === 'open' ? 'q-open' : 'q-closed';
      if (m.advice.some(a => a.text === sn)) cls = 'adv';
    } else if (m.commitments.some(c => c.text === sn)) cls = 'cmt';
    return cls ? `<span class="${cls}">${esc(sn)}</span>` : esc(sn);
  }).join(' ');
  $('#transcript').innerHTML = state.turns.map((t, i) => `<div class="turn c${t.speaker === coach ? 0 : 1}" id="t${i}" data-start="${t.start}"><time data-at="${t.start}">${fmt(t.start)}</time><div><span class="who">${esc(t.speaker === coach ? N.coach : N.client)}</span><p>${markUp(t)}</p></div></div>`).join('');
}

// any time link plays the recording there and shows the moment in the transcript
document.addEventListener('click', e => {
  const el = e.target.closest('[data-at]');
  if (!el || !state.turns.length) return;
  const at = +el.dataset.at, p = $('#player');
  p.currentTime = Math.max(0, at - 0.3); p.play().catch(() => {});
  let k = 0;
  state.turns.forEach((t, i) => { if (t.start <= at + 0.01) k = i; });
  document.querySelectorAll('.turn.hl').forEach(x => x.classList.remove('hl'));
  const row = $(`#t${k}`);
  if (row) { row.classList.add('hl'); row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
});

/* ---------------------------------------------------------------- notes */
$('#writeNotes').addEventListener('click', async () => {
  const btn = $('#writeNotes'), why = $('#notesWhy');
  btn.disabled = true;
  try {
    const r = await writeNotes(state.turns, state.m, names(), st => {
      if (st.kind === 'load') why.textContent = st.progress != null && st.progress < 1
        ? `Downloading the notes model, once: ${Math.round(st.progress * 100)}%. Your browser keeps it for next time.`
        : 'Starting the notes model on your graphics chip…';
      if (st.kind === 'read') why.textContent = `Reading the session with ${st.name}… part ${st.done + 1} of ${st.total}`;
      if (st.kind === 'write') why.textContent = `Writing your notes with ${st.name}…`;
    });
    state.notes = r.notes; state.better = r.better;
    $('#notesOut').innerHTML = esc(r.notes).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    why.textContent = `Written on this device by ${r.engine}. Check it before you keep it: small models can be wrong.`;
    render();
  } catch (err) {
    why.innerHTML = `<span class="error">${esc(err.message || err)}</span>`;
  } finally { btn.disabled = false; }
});
$('#download').addEventListener('click', () => {
  const md = toMarkdown(state.m, state.turns, names(), state.notes);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = `session-notes-${new Date().toISOString().slice(0, 10)}.md`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#copy').addEventListener('click', async () => {
  const md = toMarkdown(state.m, state.turns, names(), state.notes);
  try { await navigator.clipboard.writeText(md); $('#copy').textContent = 'Copied'; }
  catch { $('#copy').textContent = 'Use Download instead'; }
  setTimeout(() => { $('#copy').textContent = 'Copy'; }, 2000);
});
