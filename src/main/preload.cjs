const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sila', {
  platform: process.platform,
  call: (name, ...args) => ipcRenderer.invoke('call', name, ...args),
  send: (name, ...args) => ipcRenderer.send('send', name, ...args),
  on: (name, fn) => ipcRenderer.on(`sila:${name}`, (_e, ...args) => fn(...args)),
});
