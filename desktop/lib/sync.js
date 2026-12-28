'use strict';
/* Google Drive sync (twin of Sync.java): Google's "device" sign-in, scope drive.appdata only, and one
   file, longbox-state.json, moved up and down. The screens do the merging. */
const { get, Plain, AGENT, why } = require('./net');
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata', TOKEN = 'https://oauth2.googleapis.com/token', NAME = 'longbox-state.json';
const FILES = 'https://www.googleapis.com/drive/v3/files', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const nap = ms => new Promise(r => setTimeout(r, ms));

class Sync {
  /** store: {load(), save(obj)} keeps the client and key, encrypted by Windows. */
  constructor(ses, store, emit) { Object.assign(this, { ses, store, emit, access: null, until: 0, turn: 0 }); }
  status() { const c = this.store.load(); return { setup: !!c.id, connected: !!c.refresh }; }
  setup(id, secret) {
    id = id.trim(); if (!id.endsWith('.apps.googleusercontent.com')) return 'That doesn\u2019t look like a Google client ID. It ends in .apps.googleusercontent.com.';
    this.store.save({ id, secret: secret.trim() }); this.access = null; return '';
  }
  forget() { const c = this.store.load(); delete c.refresh; this.store.save(c); this.access = null; }
  cancel() { this.turn++; }
  async post(url, form) {
    const r = await get(this.ses, url, { method: 'POST', body: new URLSearchParams(form).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, max: 1 << 20 });
    try { return JSON.parse(r.body.toString('utf8')); } catch { throw new Plain(`Google answered with error ${r.code}.`); }
  }
  static google(e) {
    if (e.error === 'invalid_client') return 'Google didn\u2019t accept the client ID or secret. Check them in Settings.';
    if (e.error === 'unauthorized_client' || e.error === 'invalid_scope') return 'That Google client can\u2019t be used this way. Make it a "TVs and Limited Input devices" client.';
    return e.error_description || 'Google answered: ' + e.error;
  }
  keep(t) { this.access = t.access_token; this.until = Date.now() + (t.expires_in || 3600) * 1000 - 60000; }
  async connect() {
    const me = ++this.turn;
    try {
      const c = this.store.load(); if (!c.id) throw new Plain('Set up Google Drive first.');
      const d = await this.post('https://oauth2.googleapis.com/device/code', { client_id: c.id, scope: SCOPE }); if (d.error) throw new Plain(Sync.google(d));
      if (me !== this.turn) return;
      this.emit('drive', { step: 'code', code: d.user_code, url: d.verification_url || d.verification_uri || 'https://www.google.com/device' });
      const until = Date.now() + (d.expires_in || 1800) * 1000; let gap = Math.max(5, d.interval || 5) * 1000;
      while (me === this.turn && Date.now() < until) {
        await nap(gap); if (me !== this.turn) return;
        const t = await this.post(TOKEN, { client_id: c.id, client_secret: c.secret, device_code: d.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
        if (t.error === 'authorization_pending') continue; if (t.error === 'slow_down') { gap += 5000; continue; }
        if (t.error) throw new Plain(t.error === 'access_denied' ? 'Google Drive access wasn\u2019t allowed.' : Sync.google(t));
        this.store.save({ ...c, refresh: t.refresh_token }); this.keep(t); return this.emit('drive', { step: 'connected' });
      }
      if (me === this.turn) throw new Plain('The code ran out. Try again.');
    } catch (e) { if (me === this.turn) this.emit('drive', { step: 'failed', why: why(e) }); }
  }
  async token() {
    if (this.access && Date.now() < this.until) return this.access;
    const c = this.store.load(); if (!c.refresh) throw new Plain('Google Drive isn\u2019t connected.');
    const t = await this.post(TOKEN, { client_id: c.id, client_secret: c.secret, refresh_token: c.refresh, grant_type: 'refresh_token' });
    if (t.error === 'invalid_grant') { this.forget(); throw new Plain('Google Drive needs you to connect again.'); } if (t.error) throw new Plain(Sync.google(t));
    this.keep(t); return this.access;
  }
  async call(method, url, type, body) {
    const r = await get(this.ses, url, { method, body, max: 32 << 20, headers: { Authorization: 'Bearer ' + await this.token(), 'User-Agent': AGENT, 'Content-Type': type } });
    if (r.code === 401) { this.access = null; throw new Plain('Google Drive didn\u2019t accept the sign-in. Try again.'); }
    if (r.code >= 400) throw new Plain(`Google Drive answered with error ${r.code}.`);
    return r.body.toString('utf8');
  }
  async fileId() { const l = JSON.parse(await this.call('GET', `${FILES}?spaces=appDataFolder&fields=files(id)&q=${encodeURIComponent(`name='${NAME}'`)}`)); return l.files && l.files[0] ? l.files[0].id : null; }
  async get() { const id = await this.fileId(); return id ? this.call('GET', `${FILES}/${id}?alt=media`) : ''; }
  async put(text) {
    const id = await this.fileId(); if (id) return this.call('PATCH', `${UPLOAD}/${id}?uploadType=media`, 'application/json', text);
    const b = 'lbx' + Date.now().toString(16);
    return this.call('POST', `${UPLOAD}?uploadType=multipart`, `multipart/related; boundary=${b}`, `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: NAME, parents: ['appDataFolder'] })}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${b}--\r\n`);
  }
}
module.exports = { Sync };
