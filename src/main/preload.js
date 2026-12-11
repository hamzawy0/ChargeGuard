const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('chargeGuard', {
  getState: () => ipcRenderer.invoke('cg:get-state'),
  updateSettings: (partial) => ipcRenderer.invoke('cg:update-settings', partial),
  applyLimits: (payload) => ipcRenderer.invoke('cg:apply-limits', payload),
  toggleEnabled: (enabled) => ipcRenderer.invoke('cg:toggle-enabled', enabled),
  rescanCompatibility: () => ipcRenderer.invoke('cg:rescan-compatibility'),
  installDellDriver: () => ipcRenderer.invoke('cg:install-dell-driver'),
  getHistory: (hours) => ipcRenderer.invoke('cg:get-history', hours),
  clearHistory: () => ipcRenderer.invoke('cg:clear-history'),
  // Maintenance Suite
  getSystemStats: () => ipcRenderer.invoke('cg:maint-sys-stats'),
  killProcess: (pid, name) => ipcRenderer.invoke('cg:maint-kill-proc', { pid, name }),
  scanJunk: () => ipcRenderer.invoke('cg:maint-scan-junk'),
  cleanJunk: (ids) => ipcRenderer.invoke('cg:maint-clean-junk', ids),
  runSpeedup: (action) => ipcRenderer.invoke('cg:maint-speedup', action),
  runRepair: (action) => ipcRenderer.invoke('cg:maint-repair', action),
  scanAppUpdates: () => ipcRenderer.invoke('cg:maint-scan-apps'),
  upgradeApp: (id) => ipcRenderer.invoke('cg:maint-upgrade-app', id),
  upgradeAllApps: () => ipcRenderer.invoke('cg:maint-upgrade-all'),
  scanDrivers: () => ipcRenderer.invoke('cg:maint-scan-drivers'),
  installDrivers: (driverTitle) => ipcRenderer.invoke('cg:maint-install-drivers', driverTitle),
  // Smart Duplicates Finder
  getDrives: () => ipcRenderer.invoke('cg:dup-drives'),
  pickFolder: () => ipcRenderer.invoke('cg:dup-pick-folder'),
  scanDuplicates: (pathA, pathB) => ipcRenderer.invoke('cg:dup-scan', { pathA, pathB }),
  cancelDuplicates: () => ipcRenderer.invoke('cg:dup-cancel'),
  deleteDuplicates: (paths) => ipcRenderer.invoke('cg:dup-delete', paths),
  revealInExplorer: (targetPath) => ipcRenderer.invoke('cg:reveal-path', targetPath),
  runHealthScan: () => ipcRenderer.invoke('cg:maint-health-scan'),
  fixSingleIssue: (issueId) => ipcRenderer.invoke('cg:maint-fix-single', issueId),
  runFixAll: () => ipcRenderer.invoke('cg:maint-fix-all'),
  getFixLog: () => ipcRenderer.invoke('cg:maint-get-fix-log'),
  clearFixLog: () => ipcRenderer.invoke('cg:maint-clear-fix-log'),
  // Fan / Thermal
  setFanMode: (mode) => ipcRenderer.invoke('cg:fan-set-mode', mode),
  // Network Usage
  getNetworkUsage: () => ipcRenderer.invoke('cg:net-get'),
  resetNetworkUsage: () => ipcRenderer.invoke('cg:net-reset'),
  // Disks, Partitions, USB & Rescue CD
  getDisks: () => ipcRenderer.invoke('cg:disks-get'),
  repairDrive: (letter, deep) => ipcRenderer.invoke('cg:disks-repair', { letter, deep }),
  shrinkVolume: (letter, shrinkMB) => ipcRenderer.invoke('cg:disks-shrink', { letter, shrinkMB }),
  createPartition: (diskNumber, label, fileSystem) => ipcRenderer.invoke('cg:disks-create-part', { diskNumber, label, fileSystem }),
  runRescueTool: (toolId) => ipcRenderer.invoke('cg:rescue-run', toolId),
  openDiskMgmt: () => ipcRenderer.invoke('cg:disks-open-mgmt'),
  // PowerTools Suite (Groups 1, 2, 3, 4, 6)
  toggleCaffeine: (enable) => ipcRenderer.invoke('cg:pt-caffeine', enable),
  setPowerTimer: (action, minutes) => ipcRenderer.invoke('cg:pt-timer-set', { action, minutes }),
  cancelPowerTimer: () => ipcRenderer.invoke('cg:pt-timer-cancel'),
  activateGameMode: (enable) => ipcRenderer.invoke('cg:pt-game-mode', enable),
  getStartupApps: () => ipcRenderer.invoke('cg:pt-startup-list'),
  toggleStartupApp: (payload) => ipcRenderer.invoke('cg:pt-startup-toggle', payload),
  analyzeCrashes: () => ipcRenderer.invoke('cg:pt-bsod-analyze'),
  fixHardware: (comp) => ipcRenderer.invoke('cg:pt-hw-fix', comp),
  runDefender: (action) => ipcRenderer.invoke('cg:pt-defender', action),
  listInstalledApps: () => ipcRenderer.invoke('cg:pt-apps-list'),
  uninstallApp: (cmd) => ipcRenderer.invoke('cg:pt-app-uninstall', cmd),
  inspectBatteryDrain: () => ipcRenderer.invoke('cg:pt-drain-inspect'),
  getBrightness: () => ipcRenderer.invoke('cg:pt-brightness-get'),
  setBrightness: (lvl) => ipcRenderer.invoke('cg:pt-brightness-set', lvl),
  getSmartServices: () => ipcRenderer.invoke('cg:pt-services-list'),
  toggleService: (name, start) => ipcRenderer.invoke('cg:pt-service-toggle', { name, start }),
  runPingTest: () => ipcRenderer.invoke('cg:pt-ping-test'),
  setDnsPreset: (preset) => ipcRenderer.invoke('cg:pt-dns-set', preset),
  exportHealthReport: () => ipcRenderer.invoke('cg:pt-export-report'),
  backupSettings: () => ipcRenderer.invoke('cg:pt-backup-settings'),
  restoreSettings: () => ipcRenderer.invoke('cg:pt-restore-settings'),
  openWindowsSettings: (uri) => ipcRenderer.invoke('cg:open-win-settings', uri),
  toggleWidget: (show) => ipcRenderer.invoke('cg:toggle-widget', show),
  toggleWidgetById: (widgetId, show) => ipcRenderer.invoke('cg:toggle-widget-id', { widgetId, show }),
  pinWidgetById: (widgetId, pinned) => ipcRenderer.invoke('cg:pin-widget-id', { widgetId, pinned }),
  openMainWindow: (tab) => ipcRenderer.invoke('cg:open-main', tab),
  windowAction: (action) => ipcRenderer.invoke('cg:window-action', action),
  openExternal: (url) => ipcRenderer.invoke('cg:open-external', url),
  checkForUpdates: () => ipcRenderer.invoke('cg:check-updates'),
  installUpdate: () => ipcRenderer.invoke('cg:install-update'),
  onStateUpdate: (cb) => {
    const listener = (_, state) => cb(state);
    ipcRenderer.on('cg:state-update', listener);
    return () => ipcRenderer.removeListener('cg:state-update', listener);
  },
  onSwitchTab: (cb) => {
    const listener = (_, tab) => cb(tab);
    ipcRenderer.on('cg:switch-tab', listener);
    return () => ipcRenderer.removeListener('cg:switch-tab', listener);
  }
});
