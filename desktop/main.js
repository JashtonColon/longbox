'use strict';
/* Longbox for Windows. The screens are the phone app's (see lib/assets.js); this file is what
   MainActivity.java, Site.java, BrowseActivity.java and Bg.java do on the phone.

   One window holds four pages: the title strip, Comic Scraper's site browser (hidden behind the app),
   Longbox itself, and the bar shown under a site that asks "verify you are human". Longbox's own page
   never loads anything from the internet: what sites send back reaches it only as text. */
const { app, BrowserWindow, WebContentsView, ipcMain, protocol, session, nativeTheme, dialog, shell, clipboard, powerSaveBlocker, Notification, Menu, safeStorage, nativeImage } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os'), { Readable } = require('stream');
const C = require('./lib/core'), grab = require('./lib/grab'), ads = require('./lib/ads'), web = require('./lib/net'), assets = require('./lib/assets');
const { Helper } = require('./lib/helper'), { Watch } = require('./lib/watch'), { Sync } = require('./lib/sync'), { Updater, PAGE } = require('./lib/updater');

const ROOT = __dirname, TITLE = 36, MUSEUMS = ['digitalcomicmuseum.com', 'comicbookplus.com'];
if (process.env.LONGBOX_HOME) { app.setPath('home', process.env.LONGBOX_HOME); app.setPath('userData', path.join(process.env.LONGBOX_HOME, '.longbox-data')); for (const d of ['documents', 'downloads', 'desktop']) app.setPath(d, path.join(process.env.LONGBOX_HOME, d[0].toUpperCase() + d.slice(1))); }   // for the tests
protocol.registerSchemesAsPrivileged([{ scheme: 'longbox', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.setAppUserModelId('com.longbox.reader');
if (!app.requestSingleInstanceLock()) app.quit(); else app.whenReady().then(start);

let win, view, site, bar, helper, core, watch, sync, upd, plain, agent, siteOn = false, reading = false, night0, paperDark = false, paper = '#E6EBF1', saveRoot = null, busyDl = false, quitting = false, awake = null, wake = null, imageWay = 0;
const waiting = new Set();
const store = n => path.join(app.getPath('userData'), n + '.json');
const defaultComics = () => path.join(app.getPath('documents'), 'Comics');
const comicsDir = () => { for (const d of [saveRoot, defaultComics()]) if (d) try { fs.mkdirSync(d, { recursive: true }); return d; } catch { /* unplugged drive */ } return defaultComics(); };
const emit = (n, d) => { if (view && !view.webContents.isDestroyed()) view.webContents.send('event', n, d); };

/* ---- saved data; library sign-ins and the Drive key are encrypted by Windows for this user ---- */
const STORES = ['state', 'settings', 'catalogs', 'follows', 'lists', 'orders', 'meta', 'debuglog', 'rules'], SECRET = ['catalogs', 'drive'];
function loadStore(n) {
  let t; try { t = fs.readFileSync(store(n), 'utf8'); } catch { return ''; }
  if (t.startsWith('enc:')) try { return safeStorage.decryptString(Buffer.from(t.slice(4), 'base64')); } catch { return ''; }
  return t;
}
function saveStore(n, t) {
  if (SECRET.includes(n) && safeStorage.isEncryptionAvailable()) t = 'enc:' + safeStorage.encryptString(t).toString('base64');
  try { C.writeSync(store(n), t); return true; } catch { return false; }
}
const parse = (t, d) => { try { return JSON.parse(t) || d; } catch { return d; } };

/* ---- the window ---- */
async function start() {
  Menu.setApplicationMenu(null);
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  plain = session.fromPartition('plain');
  helper = null;
  core = new C.Core({ asset: assets.reader(ROOT), shrink: (b, w) => helper.shrink(b, w), pdfPages: f => helper.pdfPages(f), pdfPage: (f, n, w) => helper.pdfPage(f, n, w), net: netImage }, path.join(app.getPath('userData'), 'cache'));
  const own = session.fromPartition('persist:longbox'), help = session.fromPartition('helper');
  own.protocol.handle('longbox', r => serve(r)); help.protocol.handle('longbox', r => serveHelper(r));
  for (const s of [own, help, plain]) s.setPermissionRequestHandler((w, p, cb) => cb(false));
  for (const s of [own, help]) s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(longbox|blob|data|devtools):/.test(d.url) }));   // Longbox's own pages never touch the internet
  helper = new Helper(ROOT);
  watch = new Watch(why => emit('changed', why));
  sync = new Sync(plain, { load: () => parse(loadStore('drive'), {}), save: o => saveStore('drive', JSON.stringify(o)) }, emit);
  upd = new Updater(plain, path.join(app.getPath('userData'), 'updates'), app.getVersion(), emit, then => finish(then));
  night0 = nativeTheme.shouldUseDarkColors; paperDark = night0; paper = night0 ? '#121B2F' : '#E6EBF1';
  nativeTheme.on('updated', () => { if (nativeTheme.shouldUseDarkColors !== night0) { night0 = nativeTheme.shouldUseDarkColors; emit('night', night0); } });

  const b = parse(loadStore('window'), {});
  win = new BrowserWindow({ width: b.width || 1240, height: b.height || 860, x: b.x, y: b.y, minWidth: 420, minHeight: 520, show: false, title: 'Longbox', icon: path.join(ROOT, 'build', 'icon.png'), backgroundColor: paper,
    titleBarStyle: 'hidden', titleBarOverlay: { color: paper, symbolColor: paperDark ? '#EDF2F8' : '#16213A', height: TITLE }, webPreferences: { partition: 'persist:longbox', sandbox: true } });
  const { screen } = require('electron'), a = screen.getDisplayMatching(win.getBounds()).workArea, w = win.getBounds();
  if (w.x > a.x + a.width - 80 || w.x + w.width < a.x + 80 || w.y < a.y - 10 || w.y > a.y + a.height - 80) win.center();              // the monitor it was on is gone
  if (b.max) win.maximize();
  win.loadURL('longbox://app/screen/title.html'); win.webContents.on('did-finish-load', bars);

  site = makeSite();
  view = new WebContentsView({ webPreferences: { preload: path.join(ROOT, 'preload.js'), partition: 'persist:longbox', sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  view.setBackgroundColor(paper); lock(view.webContents, u => u.startsWith('longbox://app/'));
  bar = new WebContentsView({ webPreferences: { partition: 'persist:longbox', sandbox: true } });
  bar.webContents.on('will-navigate', (e, u) => { e.preventDefault(); if (u.startsWith('longbox://app/back')) showSite(false); });
  bar.webContents.loadURL('longbox://app/screen/bar.html'); bar.setVisible(false);
  for (const v of [site, view, bar]) win.contentView.addChildView(v);
  for (const e of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(e, () => { layout(); emit('full', win.isFullScreen()); }); layout();
  for (const [e, v] of [['minimize', true], ['hide', true], ['restore', false], ['show', false]]) win.on(e, () => emit('hidden', v));
  win.on('focus', () => { (siteOn ? site : view).webContents.focus(); win.flashFrame(false); });
  win.on('close', closing);
  view.webContents.on('render-process-gone', () => view.webContents.reload());
  view.webContents.once('did-finish-load', () => { win.show(); view.webContents.focus(); });
  view.webContents.loadURL('longbox://app/');
  app.on('second-instance', (e, argv) => { if (win.isMinimized()) win.restore(); win.focus(); openPaths(argv.slice(1)); });
  openPaths(process.argv.slice(1).filter(a => app.isPackaged || path.resolve(a) !== ROOT));
}
/** Nothing a page does may open windows or go somewhere else. */
function lock(wc, ok) { wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.on('will-navigate', (e, u) => { if (!ok(u)) e.preventDefault(); }); }
function layout() {
  const [w, h] = win.getContentSize(), top = win.isFullScreen() ? 0 : TITLE, low = siteOn ? 76 : 0;
  view.setBounds({ x: 0, y: top, width: w, height: h - top }); site.setBounds({ x: 0, y: top, width: w, height: h - top - low }); bar.setBounds({ x: 0, y: h - 76, width: w, height: 76 });
}
function bars() {
  const dark = siteOn || paperDark, c = siteOn ? '#16213A' : paper, ink = dark ? '#EDF2F8' : '#16213A';
  try { win.setTitleBarOverlay({ color: c, symbolColor: ink, height: TITLE }); } catch { /* no overlay here */ }
  win.setBackgroundColor(c); win.webContents.executeJavaScript(`document.body.style.background=${JSON.stringify(c)};document.body.style.color=${JSON.stringify(ink)};0`).catch(() => {});
}
async function closing(e) {
  if (quitting) return; e.preventDefault();
  if (busyDl) {
    const r = await dialog.showMessageBox(win, { type: 'question', message: 'Comics are still downloading', detail: 'Longbox has to stay open for them to finish. It can keep going while it\u2019s minimized.', buttons: ['Keep downloading', 'Close anyway'], defaultId: 0, cancelId: 0, noLink: true });
    if (r.response === 0) return win.minimize();
  }
  finish();
}
/** Saves everything, then closes. */
async function finish(then) {
  if (quitting) return; quitting = true;
  saveStore('window', JSON.stringify({ ...win.getNormalBounds(), max: win.isMaximized() }));
  await Promise.race([view.webContents.executeJavaScript('try{window.LB&&LB.flush();window.DBG&&DBG.flush()}catch(e){}0').catch(() => {}), new Promise(r => setTimeout(r, 2000))]);
  if (watch) watch.stop(); sync.cancel(); if (then) then();
  app.exit(0);
}

/* ---- Longbox's own address, longbox://app/ ---- */
const send = (status, mime, body, more) => new Response(body, { status, headers: { 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', ...more } });
async function serve(req) {
  const u = new URL(req.url); if (u.hostname !== 'app') return send(404, 'text/plain', 'Not found');
  let p; try { p = decodeURIComponent(u.pathname); } catch { return send(404, 'text/plain', 'Not found'); }
  const r = await core.handle(p), h = { 'Cache-Control': r.cache ? 'max-age=86400' : 'no-store' };
  if (r.untrusted) h['Content-Security-Policy'] = "default-src 'self' data: 'unsafe-inline'; script-src 'none'; connect-src 'none'";
  return send(r.status, r.mime, r.file ? Readable.toWeb(fs.createReadStream(r.file)) : r.body, h);
}
async function serveHelper(req) {
  const p = decodeURIComponent(new URL(req.url).pathname), base = p.startsWith('/pdfjs/') ? [path.join(ROOT, 'node_modules', 'pdfjs-dist'), p.slice(7)] : /^\/screen\/helper\.(html|js)$/.test(p) ? [ROOT, p.slice(1)] : null;
  if (!base || p.includes('..') || p.includes('\\')) return send(404, 'text/plain', 'Not found');
  try { return send(200, C.mime(p), await fs.promises.readFile(path.join(...base))); } catch { return send(404, 'text/plain', 'Not found'); }
}

/* ---- books opened from Explorer or dropped on the window ---- */
async function openPaths(list) {
  for (const p of list || []) {
    if (typeof p !== 'string' || p.startsWith('-')) continue;
    const s = await fs.promises.stat(p).catch(() => null); if (!s) continue;
    if (s.isDirectory()) { if (path.dirname(path.resolve(p)) !== path.resolve(p)) emit('addfolder', C.fwd(path.resolve(p))); continue; }
    const r = await core.addFile(p); if (r) { emit('openbook', r); break; }
  }
}

/* ---- network for the free libraries ---- */
/** Sign-in for a saved library, sent only to that library's own address. */
function headers(url) {
  const h = { 'User-Agent': web.AGENT };
  for (const c of parse(loadStore('catalogs'), [])) try { if (c.user && new URL(c.url).origin === new URL(url).origin) { h.Authorization = 'Basic ' + Buffer.from(`${c.user}:${c.pass || ''}`).toString('base64'); break; } } catch { /* odd address */ }
  return h;
}
async function netImage(url) { const r = await web.get(plain, url, { headers, max: 12 << 20 }); web.check(r.code); return helper.shrink(r.body, 420); }
async function download(req, url, dir, name) {
  try { const f = await web.save(plain, url, dir, name, headers, (done, total) => emit('progress', { req, done, total })); emit('downloaded', { req, file: path.basename(f) }); }
  catch (e) { emit('failed', { req, why: web.why(e) }); }
}

/* ---- Comic Scraper's browser for the comic sites ---- */
function makeSite() {
  const ses = session.fromPartition('persist:sites');
  ses.setPermissionRequestHandler((w, p, cb) => cb(false)); ses.on('will-download', e => e.preventDefault());
  const v = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, backgroundThrottling: false } }), wc = v.webContents;
  agent = wc.getUserAgent().replace(/ (longbox|electron)\/[^ ]+/gi, ''); wc.setUserAgent(agent); ses.setUserAgent(agent);
  wc.setAudioMuted(true); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, u) => { if (!/^https?:/.test(u)) e.preventDefault(); });
  wc.on('will-prevent-unload', e => e.preventDefault()); wc.on('render-process-gone', () => wc.reload());
  wc.loadURL('about:blank'); return v;
}
function showSite(on) {
  siteOn = on; view.setVisible(!on); bar.setVisible(on); layout(); bars(); (on ? site : view).webContents.focus();
  if (on && !win.isFocused()) { win.flashFrame(true); note('A site needs you', 'It wants to check that you\u2019re human. Open Longbox to do it.'); }
}
/** Runs a script (it may return a promise) in the site's page; the answer comes back as text. */
async function siteRun(req, expr) {
  if (!/^\w{1,40}$/.test(req)) return; waiting.add(req);
  const js = `(async()=>{try{const v=await (${expr});return JSON.stringify({ok:true,v:v===undefined?null:v})}catch(e){return JSON.stringify({ok:false,e:String(e&&e.message||e)})}})()`;
  let r; try { r = await site.webContents.mainFrame.executeJavaScript(js); } catch { return; }                     // the page went away: the screens' own timer notices
  if (waiting.delete(req)) emit('site', { req, r: String(r || '') });
}
/** Cookies the site browser has for these addresses, once each. */
async function cookies(...urls) {
  const all = new Map(), jar = session.fromPartition('persist:sites').cookies;
  for (const u of urls) if (/^https?:/.test(u || '')) for (const c of await jar.get({ url: u })) if (!all.has(c.name)) all.set(c.name, c.value);
  return [...all].map(([k, v]) => `${k}=${v}`).join('; ');
}
async function fetchText(req, url, asBrowser, referer) {
  try {
    const r = await web.get(plain, url, { headers: async u => ({ 'User-Agent': asBrowser ? agent : web.AGENT, Referer: referer, Cookie: asBrowser ? await cookies(u) : '' }) });
    emit('stext', { req, ok: r.code < 400, code: r.code, text: r.body.toString('utf8') });
  } catch (e) { emit('stext', { req, ok: false, code: 0, text: web.why(e) }); }
}
/** One page picture. way 0: the site's cookies and the reader page as Referer; 1: the site's home page as Referer; 2: neither. */
async function picture(url, referer, way, asBrowser) {
  const ref = way === 2 || !referer ? '' : way === 1 ? new URL('/', referer).href : referer, host = new URL(url).hostname.split('.');
  const parent = host.length > 2 ? `https://${host.slice(1).join('.')}/` : '';
  const r = await web.get(plain, url, { max: 40 << 20, headers: async u => ({ 'User-Agent': asBrowser ? agent : web.AGENT, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', Referer: ref, Cookie: asBrowser && way !== 2 ? await cookies(u, parent, referer) : '' }) });
  if (r.code >= 400) throw new web.Plain(`HTTP ${r.code} ${r.head('content-type') || ''}, ${grab.describe(r.body.subarray(0, 4096))} from ${new URL(r.url).hostname}`);
  return r.body;
}
async function anyWay(url, referer) {                             // the way that worked last goes first
  let last; const first = imageWay;
  for (let v = 0; v < 3; v++) { const w = (first + v) % 3; try { const b = await picture(url, referer, w, true); if (grab.sniffPic(b)) { imageWay = w; return b; } last = new web.Plain('not a picture: ' + grab.describe(b)); } catch (e) { last = e; } }
  throw last;
}
const grabs = { busy: 0, list: [] }, adStop = new Set();
/** A picture shrunk to 240 pixels wide as [width, height, grey levels...], for the ad-page check. */
async function shrunkGrey(b) {
  const img = nativeImage.createFromBuffer(Buffer.from(b));
  if (img.isEmpty()) return helper.grey(b);                         // WebP and others nativeImage can't read
  const s = img.resize({ width: 240, quality: 'good' }), { width: w, height: h } = s.getSize(), px = s.toBitmap(), out = [w, h];
  for (let i = 0; i < w * h; i++) out.push((px[i * 4 + 2] * 299 + px[i * 4 + 1] * 587 + px[i * 4] * 114) / 1000);   // BGRA
  return out;
}
function nextGrab() {
  if (grabs.busy >= 2 || !grabs.list.length) return; grabs.busy++;
  const [req, json] = grabs.list.shift(); let last = 0;
  (async () => {
    const j = JSON.parse(json), refs = j.pages.map((_, i) => (j.refs ? j.refs[i] : j.ref) || '');
    const r = await grab.run({ dir: j.dir || '', name: String(j.name), pages: j.pages, refs, info: j.info }, comicsDir(), j.browser === false ? (u, f) => picture(u, f, 0, false) : anyWay,
      (done, total) => { if (Date.now() - last > 300 || done === total) { last = Date.now(); emit('sprogress', { req, done, total }); } }, shrunkGrey);
    emit('sdone', { req, file: path.basename(r.file), path: C.fwd(r.file), bytes: fs.statSync(r.file).size, missing: r.missing, dropped: (r.dropped || []).join(', ') });
  })().catch(e => emit('sfail', { req, why: web.why(e) })).finally(() => { grabs.busy--; nextGrab(); });
}

/* ---- the free comic museums: a window of their own; whatever you download there goes to the library ---- */
let museum;
function browse(url) {
  const ok = u => { try { const h = new URL(u).hostname; return /^https?:/.test(u) && MUSEUMS.some(s => h === s || h.endsWith('.' + s)); } catch { return false; } };
  if (!ok(url)) return; if (museum && !museum.isDestroyed()) { museum.focus(); return museum.loadURL(url); }
  const ses = session.fromPartition('persist:museums'), rest = 'Downloads go straight to your library'; let n = 0;
  museum = new BrowserWindow({ parent: win, width: 1100, height: 800, title: rest, autoHideMenuBar: true, webPreferences: { session: ses, sandbox: true, contextIsolation: true } });
  const mine = museum, say = t => { if (!mine.isDestroyed()) mine.setTitle(t); };
  museum.on('page-title-updated', e => e.preventDefault()); ses.setPermissionRequestHandler((w, p, cb) => cb(false));
  lock(museum.webContents, ok); museum.webContents.setWindowOpenHandler(({ url: u }) => { if (ok(u)) mine.loadURL(u); return { action: 'deny' }; });
  if (!browse.on) { browse.on = true; ses.on('will-download', (e, item) => {
    const dir = comicsDir(), part = path.join(dir, `.museum-${Date.now()}-${++n}.part`), name = C.safeName(item.getFilename()); item.setSavePath(part);
    item.on('updated', () => { const t = item.getTotalBytes(), d = item.getReceivedBytes(); if (museum) (museum.isDestroyed() ? () => {} : t => museum.setTitle(t))(t ? `Downloading ${name}, ${Math.round(100 * d / t)}%` : `Downloading ${name}, ${d >> 20} MB`); });
    item.once('done', async (x, st) => { let t; try { if (st !== 'completed') throw new web.Plain('The download didn\u2019t finish.'); t = 'Saved ' + path.basename(await C.place(part, dir, name)); emit('downloaded', {}); } catch (er) { fs.rmSync(part, { force: true }); t = web.why(er); } if (museum && !museum.isDestroyed()) museum.setTitle(t); });
  }); }
  museum.loadURL(url); say(rest);
}

/* ---- small things ---- */
function note(title, body) { if (!Notification.isSupported()) return; const n = new Notification({ title, body, icon: path.join(ROOT, 'build', 'icon.png') }); n.on('click', () => { if (win.isMinimized()) win.restore(); win.focus(); if (!siteOn) emit('open', 'downloads'); }); n.show(); }
const block = (on, id, kind) => { if (on && id == null) return powerSaveBlocker.start(kind); if (!on && id != null) powerSaveBlocker.stop(id); return on ? id : null; };
/** The folders whose name says nothing about a series: books right inside go by their own names. */
const loose = () => ['home', 'documents', 'downloads', 'desktop', 'pictures', 'videos', 'music'].map(n => { try { return C.fwd(app.getPath(n)).toLowerCase(); } catch { return ''; } }).concat(C.fwd(comicsDir()).toLowerCase());

/* ---- what the screens can ask for ---- */
const NOW = {
  hasAccess: () => true, night: () => night0, appVersion: () => app.getVersion(), loose,
  load: n => STORES.includes(n) ? loadStore(n) : '', save: (n, t) => STORES.includes(n) && saveStore(n, String(t)),
  volumes: () => JSON.stringify([C.fwd(app.getPath('home'))]), listDirs: () => '[]',
  saveRoot: () => C.fwd(comicsDir()), defaultComics: () => C.fwd(defaultComics()),
  setSaveRoot(p) {
    if (!p || !p.trim()) { saveRoot = null; return ''; }
    const d = path.resolve(p.trim()), t = path.join(d, '.longbox-write-test');
    try { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(t, ''); fs.rmSync(t); saveRoot = d; return ''; } catch (e) { return e.code === 'ENOENT' ? 'That folder isn\u2019t there. Is its drive plugged in?' : 'Windows doesn\u2019t let Longbox save in that folder. Pick another one.'; }
  },
  async remove(id) { const f = core.files.get(id); if (!f) return false; await shell.trashItem(path.resolve(f)); core.forget(id); return true; },
  saveThumb: (id, b64) => core.saveThumb(id, Buffer.from(b64, 'base64')),
  rarBegin: id => core.rarBegin(id), rarPage: (id, n, b64) => core.rarPage(id, n, Buffer.from(b64, 'base64')), rarEnd: id => core.rarEnd(id),
  comicsIn: d => JSON.stringify(C.comicsIn(comicsDir(), d)),
  debugInfo() {
    const c = comicsDir(); let free = -1, write = false; try { const s = fs.statfsSync(c); free = Math.round(s.bavail * s.bsize / 1048576); } catch { /* unknown */ } try { fs.accessSync(c, fs.constants.W_OK); write = true; } catch { /* no */ }
    return JSON.stringify({ version: app.getVersion(), android: os.release(), model: os.arch(), comics: C.fwd(c), exists: fs.existsSync(c), write, access: true, freeMB: free });
  },
  driveStatus: () => JSON.stringify(sync.status()), driveSetup: (id, s) => sync.setup(String(id), String(s))
};
const DO = {
  ready() { emit('hidden', win.isMinimized()); }, askAccess() {},
  async scan(folders, everywhere) {
    const picked = [...new Set([...parse(folders, []).filter(f => typeof f === 'string').map(f => path.resolve(f)), defaultComics(), comicsDir()])];
    emit('scan', await core.scan(everywhere ? [app.getPath('home')] : [], picked));
    watch.watch(everywhere ? [...picked, app.getPath('downloads')] : picked);
  },
  look(dark, color, isReading) { if (!/^#[0-9a-f]{6}$/i.test(color)) return; paperDark = !!dark; paper = color; reading = !!isReading; awake = block(reading, awake, 'prevent-display-sleep'); view.setBackgroundColor(color); bars(); },
  rarAbort: () => core.rarAbort(),
  async http(req, url) { let o; try { const r = await web.get(plain, url, { headers, max: 8 << 20 }); web.check(r.code); o = { req, ok: true, text: r.body.toString('utf8') }; } catch (e) { o = { req, ok: false, text: web.why(e) }; } emit('http', o); },
  download: (req, url, name) => download(req, url, comicsDir(), name),
  downloadTo: (req, url, dir, name) => download(req, url, dir && dir.trim() ? path.join(comicsDir(), C.safeName(dir)) : comicsDir(), name),
  siteGo(url) { if (/^https?:\/\//.test(url)) site.webContents.loadURL(url).catch(() => {}); },
  siteRun, siteForget: r => { waiting.delete(r); }, siteShow: on => showSite(!!on), fetchText,
  grab(req, json) { grabs.list.push([req, json]); nextGrab(); },
  /* ad pages in comics already in the library (lib/ads.js): look first, then take them out */
  async adCheck(req) {
    try {
      const all = [...core.files], found = []; let done = 0, last = 0;
      for (const [id, file] of all) {
        if (adStop.delete(req)) break;
        let f = null; try { f = await ads.find(file, shrunkGrey); } catch (e) { /* damaged: skip */ }
        if (f) found.push({ id, name: path.basename(file), pages: f.pages, count: f.count, which: f.which[0] });
        done++; if (Date.now() - last > 400 || done === all.length) { last = Date.now(); emit('adprog', { req, done, total: all.length }); }
      }
      emit('addone', { req, checked: done, found });
    } catch (e) { emit('addone', { req, why: web.why(e) }); }
  },
  adStop: req => { adStop.add(req); },
  async adRemove(req, idsJson) {
    const fixed = [], failed = [], ids = parse(idsJson, []);
    for (let i = 0; i < ids.length; i++) {
      const file = core.files.get(ids[i]); if (!file) continue;
      try {
        const f = await ads.find(file, shrunkGrey); if (!f) continue;
        await ads.remove(file, f.names);
        const now = core.record(file, fs.statSync(file)).id;
        fixed.push({ old: ids[i], id: now, name: path.basename(file), pages: f.pages });
      } catch (e) { failed.push({ name: path.basename(file), why: web.why(e) }); }
      emit('adprog', { req, done: i + 1, total: ids.length });
    }
    emit('adfixed', { req, fixed, failed });
  },
  keepAwake: on => { wake = block(!!on, wake, 'prevent-app-suspension'); },
  copyText: t => clipboard.writeText(String(t)),
  async shareText(name, t) { const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('desktop'), C.safeName(name) + '.txt'), filters: [{ name: 'Text', extensions: ['txt'] }] }); if (!r.canceled) fs.promises.writeFile(r.filePath, String(t)).catch(() => {}); },
  bgShow(t, x, done, total) { busyDl = true; win.setProgressBar(total > 0 ? Math.max(.02, done / total) : 2); }, bgStop() { busyDl = false; win.setProgressBar(-1); }, tell: note,
  later: (id, ms) => { setTimeout(() => emit('later', id), Math.max(0, Math.min(+ms || 0, 600000))); },
  driveConnect: () => sync.connect(), driveCancel: () => sync.cancel(), driveForget: () => sync.forget(),
  driveOpen: u => shell.openExternal(/^https:\/\/(www\.)?google\.com\/device$/.test(u) ? u : 'https://www.google.com/device'),
  async driveGet(req) { try { emit('drivedata', { req, ok: true, text: await sync.get() }); } catch (e) { emit('drivedata', { req, ok: false, why: web.why(e) }); } },
  async drivePut(req, t) { try { await sync.put(t); emit('drivedata', { req, ok: true }); } catch (e) { emit('drivedata', { req, ok: false, why: web.why(e) }); } },
  checkUpdate: r => upd.check(r), installUpdate: u => upd.install(u), cancelUpdate() {}, openReleases: u => shell.openExternal(String(u).startsWith(PAGE) ? u : PAGE), browse,
  fullscreen: on => win.setFullScreen(on == null ? !win.isFullScreen() : !!on), openPaths, showFile: id => { const f = core.files.get(id); if (f) shell.showItemInFolder(path.resolve(f)); }
};
const mine = e => view && e.sender === view.webContents && e.senderFrame === view.webContents.mainFrame && e.senderFrame.url.startsWith('longbox://app/');
ipcMain.on('now', async (e, n, a) => { let r = null; try { if (mine(e) && Object.hasOwn(NOW, n)) r = await NOW[n](...a); } catch (x) { console.error(n, x); r = false; } e.returnValue = r; });
ipcMain.on('do', (e, n, a) => { if (mine(e) && Object.hasOwn(DO, n)) Promise.resolve().then(() => DO[n](...a)).catch(x => console.error(n, x)); });
ipcMain.handle('pickFolder', async (e, title, at) => { if (!mine(e)) return ''; const r = await dialog.showOpenDialog(win, { title, defaultPath: at ? path.resolve(at) : app.getPath('home'), properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : C.fwd(r.filePaths[0]); });
