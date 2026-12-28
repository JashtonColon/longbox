'use strict';
/* Web requests, through Electron's network code (so Windows' proxy settings and certificates count). */
const { net } = require('electron'), fs = require('fs'), path = require('path');
const { place, safeName } = require('./core');
const AGENT = 'Longbox/1.0 (Windows comic reader)';

class Plain extends Error {}                                      // a message that's fine to show as it is
function why(e) {
  if (e instanceof Plain) return e.message;
  const s = String(e && (e.message || e));
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(s)) return 'Can\u2019t find that address. Check your internet connection.';
  if (/TIMED_OUT|ERR_CONNECTION|ERR_ADDRESS/.test(s)) return 'No answer from that address.';
  if (/ERR_CERT|ERR_SSL/.test(s)) return 'That address doesn\u2019t have a safe connection.';
  if (e && e.code === 'ENOSPC') return 'The disk is full.';
  if (e && (e.code === 'EACCES' || e.code === 'EPERM')) return 'Windows doesn\u2019t let Longbox save there.';
  return e && !e.code && s && !/net::/.test(s) ? s : 'The connection failed.';
}

/** One request without redirects. onStart(res) may return a function that takes each chunk. */
function once(ses, url, { method = 'GET', headers = {}, body, max = 16 << 20, onStart }) {
  return new Promise((ok, no) => {
    if (!/^https?:\/\//i.test(url)) return no(new Plain('Unsupported link.'));
    const r = net.request({ method, url, session: ses, credentials: 'omit', redirect: 'manual' }); let over = false, idle;
    const end = (f, v) => { if (over) return; over = true; clearTimeout(idle); f(v); }, fail = e => { end(no, e); try { r.abort(); } catch { /* finished */ } };
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => fail(new Error('TIMED_OUT')), 30000); }; alive();
    for (const [k, v] of Object.entries(headers)) if (v) r.setHeader(k, v);
    r.on('redirect', (code, m, to) => { end(ok, { code, to: new URL(to, url).href }); try { r.abort(); } catch { /* finished */ } });
    r.on('response', res => {
      const head = n => { const v = res.headers[n]; return Array.isArray(v) ? v[0] : v; }, out = { code: res.statusCode, head }, parts = []; let size = 0, take;
      try { take = onStart && onStart(out); } catch (e) { return fail(e); }
      res.on('data', b => { alive(); if (over) return; if (take) { try { take(b); } catch (e) { fail(e); } return; } size += b.length; if (size > max) return fail(new Plain('The answer was too big.')); parts.push(b); });
      res.on('end', () => { out.body = Buffer.concat(parts); end(ok, out); });
      res.on('error', fail); res.on('aborted', () => fail(new Plain('The download was cut off. Try again.')));
    });
    r.on('error', fail); if (body) r.write(body); r.end();
  });
}
/** Follows redirects; headers(url) is asked again for every address, so a sign-in never leaks to another one. */
async function get(ses, url, o = {}) {
  for (let hop = 0; hop < 6; hop++) {
    const r = await once(ses, url, { ...o, headers: typeof o.headers === 'function' ? await o.headers(url) : o.headers });
    if (!r.to) return Object.assign(r, { url }); url = r.to;
  }
  throw new Plain('Too many redirects.');
}
/** Downloads a book into dir and gives it its real type. */
async function save(ses, url, dir, name, headers, step) {
  fs.mkdirSync(dir, { recursive: true });
  const part = path.join(dir, `.get-${Date.now()}-${Math.random().toString(36).slice(2)}.part`); let fd = null, done = 0, total = 0, last = 0;
  try {
    const r = await get(ses, url, { headers, onStart: x => {
      if (x.code >= 400) return null;
      total = Number(x.head('content-encoding') ? 0 : x.head('content-length')) || 0; fd = fs.openSync(part, 'w');
      return b => { let n = 0; while (n < b.length) n += fs.writeSync(fd, b, n); done += b.length; if (Date.now() - last > 250) { last = Date.now(); step(done, total); } };
    } });
    if (fd != null) { fs.closeSync(fd); fd = null; }
    check(r.code);
    if (total && done < total) throw new Plain('The download was cut off. Try again.');
    return await place(part, dir, safeName(name));
  } finally { if (fd != null) fs.closeSync(fd); fs.rmSync(part, { force: true }); }
}
function check(code) { if (code === 401 || code === 403) throw new Plain('The library didn\u2019t accept that sign-in.'); if (code >= 400) throw new Plain(`The site answered with error ${code}.`); }
module.exports = { get, save, check, why, Plain, AGENT };
