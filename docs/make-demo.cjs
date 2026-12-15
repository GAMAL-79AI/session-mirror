// Films the Session Mirror demo clip from the real page.
// The listening worker is replaced by a replay of messages recorded from a real run
// (docs/recorded-run.json), sped up, so the clip shows real results in 30 seconds.
// Usage: node docs/make-demo.cjs <url-of-local-server>   (needs playwright and ffmpeg)
const { chromium } = require(process.env.PW || 'playwright');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const URL0 = process.argv[2] || 'http://localhost:8823/';
const DIR = __dirname, FR = path.join(DIR, 'frames');
const run = JSON.parse(fs.readFileSync(path.join(DIR, 'recorded-run.json'), 'utf8'));

(async () => {
  fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
  await p.addInitScript(msgs => {
    // replay: speech model 0.6 s, listening ~5 s, voices ~1.6 s
    window.Worker = class { constructor() { this.onmessage = null; }
      postMessage(m) { if (m.type !== 'run') return;
        const heard = msgs.filter(x => x.type === 'heard'), voices = msgs.filter(x => x.type === 'voices'), done = msgs.find(x => x.type === 'done');
        const plan = [[0, { type: 'stage', stage: 'speech', note: 'Using your graphics chip' }], [600, { type: 'stage', stage: 'listen' }]];
        let t = 700; heard.forEach(h => { t += 5000 / heard.length; plan.push([t, h]); });
        plan.push([t + 300, { type: 'stage', stage: 'voices' }]); t += 300;
        voices.forEach(v => { t += 1600 / Math.max(1, voices.length); plan.push([t, v]); });
        plan.push([t + 300, done]);
        plan.forEach(([ms, d]) => setTimeout(() => this.onmessage && this.onmessage({ data: d }), ms)); }
      terminate() {} };
  }, run);
  await p.goto(URL0); await p.waitForTimeout(800);

  const card = (html) => p.evaluate(h => { const d = document.createElement('div'); d.id = 'card'; d.innerHTML = h;
    d.style.cssText = 'position:fixed;inset:0;z-index:99;display:grid;place-items:center;text-align:center;background:#14171c;color:#F3EEE4;transition:opacity .6s';
    document.body.append(d); }, html);
  // a caption pill at the bottom, for people watching without sound
  const cap = (t) => p.evaluate(t => { let d = document.querySelector('#cap'); if (!d) { d = document.createElement('div'); d.id = 'cap'; d.style.cssText = 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:98;background:#14171c;color:#F3EEE4;font:600 24px system-ui,Segoe UI,sans-serif;padding:14px 26px;border-radius:999px;box-shadow:0 12px 30px -10px rgba(0,0,0,.45);transition:opacity .3s;white-space:nowrap'; document.body.append(d); } d.style.opacity = t ? 1 : 0; if (t) d.innerHTML = t; }, t);
  const uncard = () => p.evaluate(() => { const d = document.querySelector('#card'); d.style.opacity = 0; setTimeout(() => d.remove(), 700); });
  const T = 'font-family:Iowan Old Style,Palatino Linotype,Georgia,serif;font-weight:400;letter-spacing:-.02em;margin:0';
  const S = 'font:500 26px system-ui,Segoe UI,sans-serif;color:#bdb6a8;margin:22px 0 0';

  // frame grabber
  let on = true; const times = []; let n = 0;
  const grab = (async () => { while (on) { await p.screenshot({ path: path.join(FR, `${String(n++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 }); times.push(Date.now()); } })();
  const wait = ms => p.waitForTimeout(ms);
  const scrollTo = (sel, off = 24) => p.evaluate(([s, o]) => window.scrollTo({ top: document.querySelector(s).getBoundingClientRect().top + scrollY - o, behavior: 'smooth' }), [sel, off]);

  await card(`<div><h1 style="${T};font-size:72px">Your coaching session,<br><em style="color:#E3B85F">mirrored.</em></h1><p style="${S}">Free · private · it runs entirely in your browser</p></div>`);
  await wait(2800); await uncard(); await wait(1600);
  await cap('1 · Drop in a session recording'); await p.click('#consent'); await wait(700);
  await p.click('#sample'); await cap('2 · It listens <span style="color:#E3B85F">on your device</span>: nothing is uploaded');
  await p.waitForSelector('#result:not([hidden])', { timeout: 30000 }); await cap('3 · The shape of the session: who spoke, and how'); await wait(2800);
  await scrollTo('#cards'); await cap('4 · Talk balance, questions, silence, advice'); await wait(3000);
  await scrollTo('#tip'); await cap('5 · One thing to try next time, at the exact moment'); await wait(2400);
  await p.click('#tip .link'); await wait(1600);
  await scrollTo('#clientSide'); await cap('6 · Your client, in their own words'); await wait(3200); await cap('');
  await card(`<div><h1 style="${T};font-size:68px">Session Mirror</h1><p style="${S}">Free and open source · nothing leaves your device</p><p style="font:600 30px ui-monospace,Consolas,monospace;color:#E3B85F;margin:34px 0 0">github.com/GAMAL-79AI/session-mirror</p><p style="${S};font-size:20px;margin-top:40px">Made by 79 Elements</p></div>`);
  await wait(3500);
  on = false; await grab; await b.close();

  // constant 25 fps video from the real frame timings
  const lines = []; const files = fs.readdirSync(FR).sort();
  files.forEach((f, i) => { const d = ((times[i + 1] ?? times[i] + 80) - times[i]) / 1000; lines.push(`file '${path.join(FR, f).replace(/\\/g, '/')}'`, `duration ${d.toFixed(3)}`); });
  lines.push(`file '${path.join(FR, files.at(-1)).replace(/\\/g, '/')}'`);
  fs.writeFileSync(path.join(DIR, 'frames.txt'), lines.join('\n'));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(DIR, 'frames.txt'), '-vf', 'fps=25,format=yuv420p', '-c:v', 'libx264', '-crf', '20', '-movflags', '+faststart', path.join(DIR, 'demo.mp4')]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', path.join(DIR, 'demo.mp4'), '-vf', 'fps=10,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', path.join(DIR, 'demo.gif')]);
  fs.rmSync(FR, { recursive: true, force: true }); fs.rmSync(path.join(DIR, 'frames.txt'));
  console.log('frames', files.length, 'seconds', ((times.at(-1) - times[0]) / 1000).toFixed(1));
})();
