// Session Mirror · listening worker.
// Runs speech recognition and voice fingerprints inside the browser, off the main thread.
// Audio never leaves this worker except as text and numbers back to the page.
import { pipeline, AutoProcessor, AutoModel, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
import { splitUtterances } from './analyze.js';

env.allowLocalModels = false;
const SR = 16000;
const SPEECH = { fast: 'onnx-community/whisper-base_timestamped', accurate: 'onnx-community/whisper-small_timestamped' };
const VOICE = 'onnx-community/wespeaker-voxceleb-resnet34-LM'; // the voice model inside pyannote's speaker pipeline, 26 MB

let asr = null, asrName = null, proc = null, spk = null, device = 'wasm', stop = false;
const post = (type, data = {}) => self.postMessage({ type, ...data });

async function webgpu() {
  try { return !!(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch { return false; }
}
const downloads = stage => p => {
  if (p.status === 'progress' && p.total) post('download', { stage, file: p.file, loaded: p.loaded, total: p.total });
};

async function load(quality) {
  const name = SPEECH[quality] || SPEECH.fast;
  device = (await webgpu()) ? 'webgpu' : 'wasm';
  if (asrName !== name) {
    post('stage', { stage: 'speech', note: device === 'webgpu' ? 'Using your graphics chip' : 'Using your processor (slower)' });
    asr = await pipeline('automatic-speech-recognition', name, {
      device,
      dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback: downloads('speech'),
    });
    asrName = name;
  }
  if (!spk) {
    post('stage', { stage: 'voices-model' });
    proc = await AutoProcessor.from_pretrained(VOICE, { progress_callback: downloads('voices') });
    spk = await AutoModel.from_pretrained(VOICE, { device: 'wasm', dtype: 'fp32', progress_callback: downloads('voices') });
  }
}

// Cut the recording into pieces of about 28 seconds, each ending in the quietest moment
// near the cut, so words are not split in half.
function windows(a, len = 28, look = 4) {
  const out = [], frame = SR / 10;
  let s = 0;
  while (s < a.length) {
    let e = Math.min(a.length, s + len * SR);
    if (e < a.length) {
      let best = e, low = Infinity;
      for (let x = e - look * SR; x + frame <= e; x += frame / 2) {
        let en = 0;
        for (let k = x; k < x + frame; k += 4) en += a[k] * a[k];
        if (en < low) { low = en; best = x + frame / 2; }
      }
      e = Math.round(best);
    }
    out.push([s, e]);
    s = e;
  }
  return out;
}
const rms = a => { let s = 0; for (let i = 0; i < a.length; i += 8) s += a[i] * a[i]; return Math.sqrt(s / (a.length / 8 || 1)); };

async function run(audio, quality) {
  stop = false;
  await load(quality);
  const W = windows(audio), words = [];
  post('stage', { stage: 'listen', total: W.length, device });
  for (let i = 0; i < W.length; i++) {
    if (stop) return post('stopped');
    const [s, e] = W[i], piece = audio.subarray(s, e);
    if (rms(piece) > 0.004) { // skip near-silence: speech models invent words in it
      const r = await asr(piece, { return_timestamps: 'word', language: 'english', task: 'transcribe' });
      const off = s / SR, end = e / SR;
      for (const c of r.chunks ?? []) {
        const [a, b] = c.timestamp ?? [];
        if (a == null) continue;
        words.push({ text: c.text, timestamp: [off + a, Math.min(end, off + (b ?? a + 0.3))] });
      }
      post('heard', { done: i + 1, total: W.length, text: r.text?.trim() ?? '', at: off });
    } else {
      post('heard', { done: i + 1, total: W.length, text: '', at: s / SR });
    }
  }
  const utts = splitUtterances(words);
  post('stage', { stage: 'voices', total: utts.length });
  for (let i = 0; i < utts.length; i++) {
    if (stop) return post('stopped');
    const u = utts[i];
    if (u.end - u.start >= 0.6) {
      // up to 6 seconds from the middle of the sentence, trimmed at the edges where timings blur
      const mid = (u.start + u.end) / 2, half = Math.min(3, (u.end - u.start) / 2 - 0.08);
      const a = Math.max(0, Math.floor((mid - half) * SR)), b = Math.min(audio.length, Math.floor((mid + half) * SR));
      const out = await spk(await proc(audio.subarray(a, b)));
      const emb = out.embeddings ?? out.pooler_output ?? Object.values(out)[0];
      u.embedding = Array.from(emb.data);
    }
    if (i % 5 === 0) post('voices', { done: i + 1, total: utts.length });
  }
  post('done', { utterances: utts, device, model: asrName });
}

self.onmessage = async ({ data }) => {
  if (data.type === 'stop') { stop = true; return; }
  if (data.type === 'run') {
    try { await run(data.audio, data.quality); }
    catch (err) { post('error', { message: String(err?.message || err) }); }
  }
};
