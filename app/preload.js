'use strict';

// Bridge between the sandboxed renderer and the main process. Nothing here touches the
// network: AI requests are forwarded over IPC to main.js/ai-harness.js, which runs the
// OpenAI Agents SDK against the local Magpie gateway. The gateway key never crosses this bridge.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('photoStudio', {
  platform: process.platform,
  getDemoImage: () => ipcRenderer.invoke('asset:demo'),
  openFile: () => ipcRenderer.invoke('dialog:open-file'),
  saveProject: (payload) => ipcRenderer.invoke('dialog:save-project', payload),
  exportImage: (payload) => ipcRenderer.invoke('dialog:export-image', payload),
  ocr: (payload) => ipcRenderer.invoke('ocr:recognize', payload),
  appInfo: () => ipcRenderer.invoke('app:info'),
  listTemplates: () => ipcRenderer.invoke('recipes:list'),
  lutsList: () => ipcRenderer.invoke('luts:list'),
  lutsListSync: () => ipcRenderer.sendSync('luts:list-sync'),
  lutsRead: (payload) => ipcRenderer.invoke('luts:read', payload),
  lutsReadSync: (payload) => ipcRenderer.sendSync('luts:read-sync', payload),
  lutsImport: (payload) => ipcRenderer.invoke('luts:import', payload),
  lutsRemove: (payload) => ipcRenderer.invoke('luts:remove', payload),
  aiConfig: () => ipcRenderer.invoke('ai:config'),
  aiListModels: () => ipcRenderer.invoke('ai:list-models'),
  aiRun: (payload) => ipcRenderer.invoke('ai:run', payload),
  aiAbort: (runId) => ipcRenderer.invoke('ai:abort', runId),
  aiApprove: (payload) => ipcRenderer.invoke('ai:approve', payload),
  aiToolResult: (payload) => ipcRenderer.invoke('ai:tool-result', payload),
  aiSummarize: (payload) => ipcRenderer.invoke('ai:summarize', payload),
  aiRankPhotos: (payload) => ipcRenderer.invoke('ai:rank-photos', payload),
  savePhotoCopies: (payload) => ipcRenderer.invoke('photos:save-copies', payload),
  privacyPreview: (payload) => ipcRenderer.invoke('privacy:preview', payload),
  privacyStrip: (payload) => ipcRenderer.invoke('privacy:strip', payload),
  tasksList: (payload) => ipcRenderer.invoke('tasks:list', payload),
  tasksStatus: (payload) => ipcRenderer.invoke('tasks:status', payload),
  taskControl: (payload) => ipcRenderer.invoke('tasks:control', payload),
  permissionsGet: () => ipcRenderer.invoke('permissions:get'),
  permissionsSet: (payload) => ipcRenderer.invoke('permissions:set', payload),
  autosave: {
    load: () => ipcRenderer.invoke('autosave:load'),
    write: (payload) => ipcRenderer.invoke('autosave:write', payload),
    clear: () => ipcRenderer.invoke('autosave:clear'),
    setDirty: (payload) => ipcRenderer.send('autosave:set-dirty', payload)
  },
  onAiEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ai:event', listener);
    return () => ipcRenderer.removeListener('ai:event', listener);
  },
  onMenuCommand: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, command, payload) => callback(command, payload);
    ipcRenderer.on('menu:command', listener);
    return () => ipcRenderer.removeListener('menu:command', listener);
  },
  updater: {
    state: () => ipcRenderer.invoke('updater:state'),
    check: (payload) => ipcRenderer.invoke('updater:check', payload),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    skip: (payload) => ipcRenderer.invoke('updater:skip', payload),
    openRelease: () => ipcRenderer.invoke('updater:open-release')
  },
  onUpdaterEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('updater:event', listener);
    return () => ipcRenderer.removeListener('updater:event', listener);
  }
});
