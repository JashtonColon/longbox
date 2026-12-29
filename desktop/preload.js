'use strict';
/* The "Native" object Longbox's screens talk to. On the phone it's Java; here each call goes to main.js.
   Calls that answer straight away are sent synchronously, as on the phone. */
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const NOW = ['hasAccess', 'night', 'load', 'save', 'volumes', 'listDirs', 'setSaveRoot', 'saveRoot', 'defaultComics', 'remove', 'saveThumb', 'rarBegin', 'rarPage', 'rarEnd', 'comicsIn', 'debugInfo', 'driveStatus', 'driveSetup', 'appVersion', 'loose'];
const SEND = ['askAccess', 'scan', 'look', 'rarAbort', 'http', 'download', 'downloadTo', 'siteGo', 'siteRun', 'siteForget', 'siteShow', 'keepAwake', 'fetchText', 'grab', 'adCheck', 'adStop', 'adRemove', 'copyText', 'shareText', 'bgShow', 'bgStop', 'tell', 'later',
  'driveConnect', 'driveCancel', 'driveForget', 'driveOpen', 'driveGet', 'drivePut', 'checkUpdate', 'installUpdate', 'cancelUpdate', 'openReleases', 'browse', 'fullscreen', 'ready', 'showFile'];
const api = {};
for (const n of NOW) api[n] = (...a) => ipcRenderer.sendSync('now', n, a);
for (const n of SEND) api[n] = (...a) => { ipcRenderer.send('do', n, a); };
api.pickFolder = (title, at) => ipcRenderer.invoke('pickFolder', String(title || ''), String(at || ''));
api.dropped = files => ipcRenderer.send('do', 'openPaths', [[...files].map(f => webUtils.getPathForFile(f)).filter(Boolean)]);
let hear = null; const early = [];
ipcRenderer.on('event', (e, name, data) => { if (hear) hear(name, data); else early.push([name, data]); });
api.listen = f => { hear = f; for (const [n, d] of early.splice(0)) f(n, d); };
contextBridge.exposeInMainWorld('Native', api);
