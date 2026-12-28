'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('Main', {
  jobs: f => { ipcRenderer.on('job', (e, id, op, arg) => f(id, op, arg)); ipcRenderer.send('helper-ready'); },
  done: (id, ok, v) => ipcRenderer.send('job-done', id, ok, v),
  read: (key, a, b) => ipcRenderer.invoke('helper-read', key, a, b)
});
