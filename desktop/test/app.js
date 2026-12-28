'use strict';
/* Runs the real app on a test home folder and clicks through it. Usage: see test/run.sh */
const { _electron } = require('playwright'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const HOME = process.argv[2], SHOTS = process.argv[3], EXE = process.env.LONGBOX_EXE; fs.mkdirSync(SHOTS, { recursive: true });
let bad = 0, n = 0; const ok = (name, c, x) => { n++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + name, c ? '' : JSON.stringify(x) ?? ''); };
const nap = ms => new Promise(r => setTimeout(r, ms)), errs = [];
async function boot(more = []) {
  const flags = ['--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', '--host-resolver-rules=MAP * 127.0.0.1:' + (process.env.FAKE_PORT || 8443)];
  const a = await _electron.launch({ ...(EXE ? { executablePath: EXE, args: [...flags, ...more] } : { args: [...flags, path.join(__dirname, '..'), ...more] }), env: { ...process.env, LONGBOX_HOME: HOME } });
  await a.evaluate(({ app, webContents }) => { globalThis.errs = []; const hook = w => w.on('console-message', e => { if (e.level === 'error' && !/404|sandboxed/.test(e.message) && !/^https/.test(w.getURL())) globalThis.errs.push(e.message); }); webContents.getAllWebContents().forEach(hook); app.on('web-contents-created', (e, w) => hook(w)); });
  const js = s => a.evaluate(({ webContents }, s) => webContents.getAllWebContents().find(w => w.getURL() === 'longbox://app/').executeJavaScript(s), s);
  const until = async (s, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(150)) { try { const v = await js(s); if (v) return v; } catch { /* loading */ } } return false; };
  const input = ev => a.evaluate(({ webContents }, ev) => webContents.getAllWebContents().find(w => w.getURL() === 'longbox://app/').sendInputEvent(ev), ev);
  const key = async (k, m = []) => { await input({ type: 'keyDown', keyCode: k, modifiers: m }); await input({ type: 'keyUp', keyCode: k, modifiers: m }); await nap(330); };
  const click = async (x, y) => { await input({ type: 'mouseMove', x, y }); await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); await input({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await nap(350); };
  const wheel = async (d, m = []) => { await input({ type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: -d, modifiers: m, canScroll: true }); await nap(450); };
  const shot = async f => { await nap(500); execFileSync('import', ['-window', 'root', path.join(SHOTS, f + '.png')]); };
  const size = (w, h) => a.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows().find(b => b.isVisible()).setBounds({ x: 0, y: 0, width: w, height: h }); }, [w, h]);
  await until('typeof scanned !== "undefined" && live'); await nap(600);
  return { a, js, until, key, click, wheel, shot, size, input };
}
const shut = async t => { errs.push(...await t.a.evaluate(() => globalThis.errs)); const p = t.a.process(), gone = new Promise(r => p.once('exit', r)); t.a.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find(b => b.isVisible()).close(); }).catch(() => {}); return Promise.race([gone.then(() => true), nap(6000).then(() => false)]); };

(async () => {
  let t = await boot(); const { js, until, key, click, wheel, shot, size } = t; await size(1280, 860); await nap(500);
  await shot('01-home-first');
  ok('no folder was added by itself', !(await js('set.folders.length'))); ok('the page fits under the title strip', await js('innerHeight') === 824, await js('innerHeight'));
  ok('finds the books in Documents, Comics and Downloads', await js('books.length') === 22, await js('books.length'));
  ok('leaves the bank statement alone', !await js('books.some(b => /Bank/.test(b.name))'));
  ok('a book in Downloads goes by its own name', await js('!!series["The Last Icehouse"]'), await js('Object.keys(series)'));
  const said = await js('(() => { let s = ""; for (const x of ["home","library","get"]) s += screens[x](); settings(); s += sheet.innerHTML; info(books[0].id); s += sheet.innerHTML; close(); return s.replace(/<[^>]*>/g, " ").match(/.{0,30}(phone|android).{0,20}/ig) || []; })()');
  ok('nothing on the screens says phone or Android', !said.length, said);
  const kind = q => js(`fetch('/pages/' + books.find(b => ${q}).id).then(r => r.json())`);
  ok('zip named .cbr opens', (await kind("b.series === 'Neon Courier'")).n === 14); ok('cbt', (await kind("b.ext === 'cbt'")).n === 14); ok('pdf', (await kind("b.ext === 'pdf'")).n === 8);
  ok('a fake cbz explains itself', (await kind("b.name === 'broken'")).kind === 'error');
  ok('every cover is made (RAR too)', await until("(async () => { const l = books.filter(b => !/broken|Tidekeeper/.test(b.name)); const r = await Promise.all(l.map(b => fetch('/thumb/' + b.id).then(r => r.ok))); return r.every(Boolean); })()", 60000));
  const px = await js("(async () => { const px = async u => { const i = new Image(); i.src = u; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }; const p = books.find(b => b.ext === 'pdf'); return [await px('/page/' + p.id + '/3'), await px('/thumb/' + p.id)]; })()");
  ok('PDF pages and covers have the right size', px[0][0] === 1600 && px[1][0] <= 420 && px[1][1] > 500, px);

  // reading
  const rid = await js("series['Harbor Lights'][0].id"); await js(`read('${rid}'); 0`); await until('R && R.n'); await nap(500);
  ok('two pages side by side in a wide window', await js('!!R.sp')); await key('Right'); ok('arrow key turns to a pair', await js('R.i') === 1, await js('R.i')); await shot('02-reader-spread');
  await wheel(120); ok('mouse wheel turns', await js('R.i') === 3, await js('R.i')); await wheel(-120); ok('wheel up goes back', await js('R.i') === 1, await js('R.i'));
  await key('Space'); ok('space turns', await js('R.i') === 3, await js('R.i')); await key('PageUp'); ok('page up goes back', await js('R.i') === 1, await js('R.i'));
  await click(1200, 400); ok('click on the right turns', await js('R.i') === 3, await js('R.i')); await click(40, 400); ok('click on the left goes back', await js('R.i') === 1, await js('R.i'));
  await wheel(-240, ['control']); ok('ctrl + wheel zooms in', await js('R.z') > 1.2, await js('R.z')); await shot('03-zoomed'); await key('0'); ok('0 resets the zoom', await js('R.z') === 1, await js('R.z'));
  await key('End'); ok('End goes to the last page', await js('R.i') >= 12, await js('R.i')); await key('Home'); ok('Home goes to the first', await js('R.i') === 0);
  await t.input({ type: 'mouseMove', x: 600, y: 10 }); await nap(500); ok('controls show near the top edge', !await js('R.bare')); await shot('04-controls');
  await key('F11'); ok('F11 is fullscreen', await until('innerHeight > 900', 4000), await js('innerHeight')); await key('Escape'); ok('Escape leaves fullscreen first', await js('!!R') && await until('innerHeight < 900', 4000), await js('innerHeight')); await key('Escape'); ok('then the book', !await js('!!R'));
  await js(`read('${rid}'); 0`); await until('R && R.n'); await js("act.setmode({ m: 'scroll' }); 0"); await nap(700); await key('PageDown'); await nap(500); await key('PageDown'); await nap(500); await key('PageDown'); await nap(800); ok('scroll mode moves with the keyboard', await js('R.i') > 0, await js('R.i')); await js("act.setmode({ m: 'ltr' }); leave(); 0");
  await js("read(series['Red Static'][1].id); 0"); ok('a RAR unpacks and opens', await until('R && R.n === 14', 60000), await js('reader.innerText')); await key('Right'); await key('Right'); await shot('05-rar'); await js('leave(); 0');
  await js("read(books.find(b => b.ext === 'epub').id); 0"); ok('an EPUB opens', await until('R && R.epub && R.n > 0 && $("#chapter") && $("#chapter").contentDocument && $("#chapter").contentDocument.documentElement.textContent.length > 20')); await shot('06-epub'); await js('leave(); 0');
  await js("read(books.find(b => b.ext === 'pdf').id); 0"); await until('R && R.n === 8'); await key('Right'); await nap(1200); await shot('07-pdf'); ok('PDF pages show', await js('[...document.querySelectorAll(".pg img")].some(i => i.naturalWidth === 1600)')); await js('leave(); 0');
  await js("read(series['Moss and Bramble'][0].id); 0"); await until('R && R.n'); await key('End'); await key('Right'); ok('the end card offers the next issue', await until('!!$(".over.end .next")', 4000)); await shot('08-end'); await key('Right'); ok('one more turn opens it', await until("R && R.b.id === series['Moss and Bramble'][1].id", 5000)); await js('leave(); 0');

  // screens
  await js("stack = []; tab = 'home'; render(); 0"); await shot('09-home');
  await js("tab = 'library'; render(); 0"); await shot('10-library'); await js(`info('${rid}'); 0`); await nap(300); await shot('11-info'); ok('Show in folder is there', await js('!!$("[data-act=showfile]")')); await js('close(); 0');
  await js('settings(); 0'); await nap(300); await shot('12-settings'); await js("close(); tab = 'get'; render(); 0"); await shot('13-get');
  await js("act.theme({ t: 'dark' }); close(); tab = 'home'; render(); 0"); await nap(300); await shot('14-dark'); await size(520, 860); await nap(400); await shot('15-narrow'); await size(1280, 860); await js("act.theme({ t: 'light' }); close(); 0");
  await key('F', ['control']); ok('ctrl + F goes to search', await js('tab === "library" && document.activeElement.id === "q"'));

  // new and deleted files show up by themselves
  const D = path.join(HOME, 'Documents', 'Comics'), nine = path.join(D, 'Harbor Lights', 'Harbor_Lights_009.cbz'); fs.copyFileSync(path.join(D, 'Harbor Lights', 'Harbor_Lights_001.cbz'), nine);
  ok('a new file shows up by itself', await until('books.length === 23', 12000), await js('books.length'));
  await t.a.evaluate(({ shell }) => { globalThis.binned = []; shell.trashItem = async p => { globalThis.binned.push(p); process.getBuiltinModule('fs').renameSync(p, p + '.binned'); }; });
  await js("act.del({ id: books.find(b => /009/.test(b.name)).id }); 0"); await nap(300); ok('delete goes to the Recycle Bin and leaves the shelf', await js('books.length') === 22 && (await t.a.evaluate(() => globalThis.binned)).join() === nine, await js('books.length'));
  fs.mkdirSync(path.join(HOME, 'Shelf', 'More'), { recursive: true }); fs.copyFileSync(path.join(HOME, 'Documents', 'Bank statement.pdf'), path.join(HOME, 'Shelf', 'More', 'Guide.pdf'));
  await t.a.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(HOME, 'Shelf')); await js('act.folders()'); ok('a folder picked in Windows\u2019 folder window is added', await until("books.some(b => b.name === 'Guide')", 8000));

  // Comic Scraper, against the fake sites
  await js("set.saveAsked = true; saveSet(); stack = []; tab = 'get'; render(); act.scr(); 0"); await shot('16-scraper');
  await js("(() => { const f = document.querySelector('.scr-form'), i = f.querySelector('input'); i.value = 'teen titans'; f.requestSubmit(); })()");
  ok('searches the site through the hidden browser', await until("/Teen Titans \\(2003\\)/.test(view.innerText)", 60000), await js("DBG.lines().slice(-6).map(l => l.m)")); await shot('17-results');
  await js("[...view.querySelectorAll('.item')].find(b => /Teen Titans \\(2003\\)/.test(b.innerText)).click()"); ok('opens the series and reads its issues', await until("/#3/.test(view.innerText)", 60000), await js('view.innerText.slice(0, 400)')); await shot('18-series');
  for (const i of [1, 2]) { await js(`[...view.querySelectorAll('.item')].find(b => /^#${i}\\b/.test(b.innerText.trim())).click()`); await nap(400); }
  const S = path.join(D, 'Teen Titans (2003)'), has = () => { try { return fs.readdirSync(S, { recursive: true }).filter(f => f.endsWith('.cbz')); } catch { return []; } };
  for (let i = 0; i < 150 && has().length < 2; i++) await nap(500); await until('!SCR.running', 30000); ok('downloads two issues into their series folder', has().length === 2, [has(), await js("DBG.lines().slice(-8).map(l => l.m)")]);
  ok('they reach the library', await until("(series['Teen Titans (2003)'] || []).length === 2", 15000)); await shot('19-downloads');
  ok('with their pages and details', await js("(async () => { const b = (series['Teen Titans (2003)'] || [])[0]; if (!b) return false; const p = await (await fetch('/pages/' + b.id)).json(), m = await (await fetch('/meta/' + b.id)).text(); return p.n === 3 && m.includes('<ComicInfo'); })()"));
  await js('Native.siteShow(true); 0'); await nap(700); await shot('20-site-shown'); await t.a.evaluate(({ webContents }) => webContents.getAllWebContents().find(w => /bar\.html$/.test(w.getURL())).executeJavaScript('document.querySelector("a").click()')); await nap(600); await shot('21-site-hidden');
  ok('Longbox itself can\u2019t reach the internet', await js("fetch('https://batcave.biz/').then(() => false, () => true)"));

  // closing and opening again
  await js("mark(books.find(b => b.series === 'Neon Courier').id, { p: 7, n: 14, at: Date.now() }); 0"); errs.length = 0; ok('closes', await shut(t));
  const cbz = path.join(HOME, 'elsewhere.cbz'); fs.copyFileSync(path.join(D, 'Harbor Lights', 'Harbor_Lights_002.cbz'), cbz);
  t = await boot([cbz]); ok('a file opened from Explorer opens in the reader', await t.until("R && R.b.name === 'elsewhere' && R.n === 14", 10000)); await t.js('leave(); 0');
  ok('your place is kept', await t.js("st(books.find(b => b.series === 'Neon Courier').id).p") === 7); await t.shot('22-reopened'); await shut(t);
  ok('no script errors', !errs.filter(e => !/batcave\.biz|Content Security Policy|ERR_BLOCKED/.test(e)).length, errs);
  console.log(`${n - bad} of ${n} passed`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
