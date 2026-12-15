// Makes docs/results.png (the mirror after a real run) and docs/cover.png (the GitHub social preview, 1280x640).
const { chromium } = require(process.env.PW || 'playwright');
const fs = require('fs'), path = require('path');
const run = JSON.parse(fs.readFileSync(path.join(__dirname, 'recorded-run.json'), 'utf8'));
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 2 });
  await p.addInitScript(msgs => { window.Worker = class { postMessage(m) { if (m.type === 'run') setTimeout(() => this.onmessage({ data: msgs.find(x => x.type === 'done') }), 50); } terminate() {} }; }, run);
  await p.goto(process.argv[2] || 'http://localhost:8823/');
  await p.click('#consent'); await p.click('#sample');
  await p.waitForSelector('#result:not([hidden])'); await p.waitForTimeout(800);
  await p.evaluate(() => scrollTo(0, 0));
  const a = await p.locator('.timeline').boundingBox(), c = await p.locator('#cards').boundingBox();
  await p.screenshot({ path: path.join(__dirname, 'results.png'), clip: { x: a.x - 10, y: a.y - 10, width: a.width + 20, height: c.y + c.height - a.y + 20 } });
  const img = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'results.png')).toString('base64');
  const q = await b.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
  await q.setContent(`<body style="margin:0;width:1280px;height:640px;overflow:hidden;background:#14171c;color:#F3EEE4;font-family:system-ui,'Segoe UI',sans-serif;position:relative">
  <div style="position:absolute;left:64px;top:96px;width:470px">
    <div style="font:600 18px ui-monospace,Consolas,monospace;letter-spacing:.14em;color:#E3B85F">OPEN SOURCE · FREE</div>
    <h1 style="font:400 66px/1.02 'Iowan Old Style','Palatino Linotype',Georgia,serif;letter-spacing:-.02em;margin:18px 0 0">Session<br>Mirror</h1>
    <p style="font:400 25px/1.4 system-ui,'Segoe UI',sans-serif;color:#d7d1c4;margin:24px 0 0">A private AI mirror for coaches. Drop in a session: see how you talked, asked and listened.</p>
    <p style="font:600 19px system-ui;color:#7fd0ad;margin:26px 0 0">● Runs in your browser. Nothing is uploaded.</p>
    <p style="font:500 16px system-ui;color:#8f8a80;position:absolute;top:430px;margin:0">Made by 79 Elements</p>
  </div>
  <img src="${img}" style="position:absolute;left:580px;top:50%;transform:translateY(-50%);width:660px;border-radius:16px;box-shadow:0 30px 70px -20px rgba(0,0,0,.7)">
  </body>`);
  await q.waitForTimeout(300); await q.screenshot({ path: path.join(__dirname, 'cover.png') });
  await b.close();
})();
