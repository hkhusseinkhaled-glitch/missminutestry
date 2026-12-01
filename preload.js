'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = ['state:update', 'buddy:event', 'buddy:cmd', 'focus:tick'];

contextBridge.exposeInMainWorld('mm', {
  getState: () => ipcRenderer.invoke('state:get'),
  action: (name, payload) => ipcRenderer.send('state:action', name, payload),
  setIgnoreMouse: (v) => ipcRenderer.send('overlay:ignore', !!v),
  contextMenu: () => ipcRenderer.send('overlay:context'),
  visible: (v) => ipcRenderer.send('overlay:visible', !!v),
  on: (channel, cb) => {
    if (!CHANNELS.includes(channel)) return () => {};
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
});
