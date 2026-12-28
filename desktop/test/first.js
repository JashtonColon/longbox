// quick look: starts the app, waits, takes pictures
const { _electron } = require('playwright'), fs = require('fs'), path = require('path');
(async () => {
  const a = await _electron.launch({ args: ['--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', '--host-resolver-rules=MAP * 127.0.0.1:8443', path.join(__dirname, '..')], env: { ...process.env, LONGBOX_HOME: process.argv[2] } });
  a.process().stderr.on('data', d => { const s = String(d); if (!/dbus|gpu|vaapi|GLib|libva/i.test(s)) process.stderr.write(s); });
  await new Promise(r => setTimeout(r, 7000));
  const list = await a.evaluate(({ webContents }) => webContents.getAllWebContents().map(w => w.getURL())); console.log(list);
  const js = s => a.evaluate(({ webContents }, s) => webContents.getAllWebContents().find(w => w.getURL() === 'longbox://app/').executeJavaScript(s), s);
  console.log(await js('[books.length, Object.keys(series).join(), DBG.lines().slice(-5).map(l=>l.m).join(" | ")]'));
  console.log(await js('fetch("/thumb/"+books.find(b=>b.ext=="pdf").id).then(r=>r.status+" "+r.headers.get("content-type"))'));
  await a.close().catch(() => {});
})().catch(e => { console.error(e); process.exit(1); });
