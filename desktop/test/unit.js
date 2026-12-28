'use strict';
/* The parts that need no window: wording swaps, zip, names, releases. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const Module = require('module'), load = Module._load; Module._load = (n, ...a) => n === 'electron' ? {} : load(n, ...a);
const { patch, EXACT, from } = require('../lib/assets'), zip = require('../lib/zip'), C = require('../lib/core'), { pick, cmp } = require('../lib/updater');
(async () => {
  const root = path.join(__dirname, '..');
  for (const f of Object.keys(EXACT)) patch(f, fs.readFileSync(path.join(from(root), f), 'utf8'), true);
  for (const f of fs.readdirSync(from(root)).filter(f => /\.js$/.test(f) && f !== 'unrar-worker.js')) new (require('vm').Script)(patch(f, fs.readFileSync(path.join(from(root), f), 'utf8')));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-')), f = path.join(d, 'a.cbz'), w = new zip.Writer(f), big = Buffer.alloc(300000, 'xyz');
  w.add('001.jpg', Buffer.from('one')); w.add('d/é 2.jpg', big); w.close();
  assert(execFileSync('python3', ['-m', 'zipfile', '-t', f]).toString().includes('Done testing')); let m = await zip.list(f); assert((await zip.read(f, m.get('d/é 2.jpg'))).equals(big));
  fs.writeFileSync(path.join(d, 'p.txt'), big); execFileSync('python3', ['-m', 'zipfile', '-c', 'b.zip', 'p.txt'], { cwd: d }); m = await zip.list(d + '/b.zip'); assert((await zip.read(d + '/b.zip', m.get('p.txt'))).equals(big));
  fs.writeFileSync(d + '/c.zip', Buffer.concat([Buffer.from('junk in front'), fs.readFileSync(d + '/b.zip')])); m = await zip.list(d + '/c.zip'); assert((await zip.read(d + '/c.zip', m.get('p.txt'))).equals(big));
  fs.writeFileSync(d + '/bad.cbz', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(900, 1)])); await assert.rejects(zip.list(d + '/bad.cbz'));
  // the same id the phone gives a book (Core.java: SHA-1 of "name|size", first 8 bytes)
  assert.equal(C.idOf('Neon_Courier_001.cbr', 1234), execFileSync('sh', ['-c', 'printf "Neon_Courier_001.cbr|1234" | sha1sum']).toString().slice(0, 16));
  assert.equal(C.safeName('What If...'), 'What If'); assert.equal(C.safeName('a/b:c?.cbz'), 'a b c .cbz'); assert.equal(C.safeName('CON'), '_CON'); assert.equal(C.safeName('..'), 'comic'); assert(C.safeName('x'.repeat(200) + '.cbz').length <= 120);
  assert(['p10', 'p2', 'p1'].sort(C.natural).join() === 'p1,p2,p10');
  const rel = (t, ...n) => ({ tag_name: t, html_url: 'https://github.com/JashtonColon/longbox/releases/tag/' + t, assets: n.map(name => ({ name, size: 5, digest: 'sha256:x', browser_download_url: `https://github.com/JashtonColon/longbox/releases/download/${t}/${name}` })) });
  assert.equal(pick([rel('v1.4.1', 'Longbox.apk'), rel('v1.4', 'Longbox.apk', 'Longbox-Setup.exe'), rel('v1.3.9', 'Longbox-Setup.exe')]).tag, 'v1.4'); assert.equal(pick([rel('v2', 'Longbox.apk')]), null); assert(cmp('v1.3.10', '1.3.9') > 0);
  console.log('unit: passed');
})().catch(e => { console.error('unit: FAILED', e); process.exit(1); });
