const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, shell, screen, nativeImage, dialog, powerSaveBlocker } = require('electron');

// Lightweight low-RAM Electron switches
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=96');
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('renderer-process-limit', '2');
const { SettingsStore } = require('./store');
const { HistoryStore } = require('./history');
const { getBatteryStatus, scanCompatibility, applyChargeLimits, installDellDriver, getWindowsPowerEvents } = require('./hardware');
const maint = require('./maintenance');
const dup = require('./duplicates');
const prayers = require('./prayers');
const { NetworkTracker } = require('./network');
const disks = require('./disks');
const pt = require('./powertools');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (_) {
  autoUpdater = null;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let store;
let historyStore;
let networkTracker;
let mainWindow = null;
const widgetWindows = new Map(); // widgetId -> BrowserWindow
let tray = null;

const WIDGET_SIZES = {
  smart: { w: 312, h: 274 },
  battery: { w: 268, h: 158 },
  prayer: { w: 300, h: 232 },
  perf: { w: 296, h: 196 },
  fan: { w: 288, h: 168 },
  network: { w: 292, h: 176 },
  cleaner: { w: 284, h: 164 },
  clock: { w: 264, h: 138 },
  health: { w: 288, h: 170 },
  disks: { w: 296, h: 186 }
};
let isQuitting = false;
let pollTimer = null;
let activeDupCancel = null;

let currentBattery = {
  hasBattery: true,
  percent: 0,
  isPluggedIn: false,
  isCharging: false,
  isDischarging: false,
  healthPercent: null
};
let currentCompatibility = null;
let currentTelemetry = { cpuPercent: 0, ramPercent: 0, ramUsedGB: 0, ramTotalGB: 0, tempC: null };
let currentNetwork = { live: { downBps: 0, upBps: 0, activeSource: '...', activeType: 'none' }, todayTotal: 0, allTimeTotal: 0, sources: [] };
let updateState = {
  status: 'idle', // idle | checking | available | not-available | downloading | downloaded | error | dev
  version: app.getVersion(),
  availableVersion: null,
  progress: 0,
  message: ''
};

// Alert de-duplication state
let highAlertSent = false;
let lowAlertSent = false;
let lastPrayerAlertKey = '';
let lastTempAlertAt = 0;
let caffeineBlockerId = null;
let powerTimerHandle = null;
let powerTimerInfo = null; // { action, targetIso }

function getAssetPath(filename) {
  return path.join(__dirname, '..', '..', 'assets', filename);
}

function getFullState() {
  const s = store.getAll();
  return {
    settings: s,
    battery: currentBattery,
    telemetry: currentTelemetry,
    prayer: prayers.getNextPrayerInfo(s.prayerCity || 'cairo'),
    network: currentNetwork,
    compatibility: currentCompatibility,
    caffeineActive: caffeineBlockerId !== null && powerSaveBlocker.isStarted(caffeineBlockerId),
    powerTimer: powerTimerInfo,
    appVersion: app.getVersion(),
    updateState
  };
}

function broadcastState() {
  const state = getFullState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cg:state-update', state);
  }
  for (const [, win] of widgetWindows) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('cg:state-update', state);
    }
  }
  updateTrayMenu();
}

function showNotification(title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({
        title,
        body,
        icon: getAssetPath('icon.png')
      }).show();
    }
  } catch (err) {
    console.error('Notification error:', err);
  }
}

function evaluateAlerts(battery) {
  const s = store.getAll();
  if (!s.enabled || !s.notificationsEnabled || !battery.hasBattery) {
    highAlertSent = false;
    lowAlertSent = false;
    return;
  }

  const isAr = s.language === 'ar';
  const pct = battery.percent;

  // High threshold check
  if (battery.isPluggedIn && pct >= s.maxPercent) {
    if (!highAlertSent) {
      highAlertSent = true;
      const hwActive = currentCompatibility && currentCompatibility.canHardwareControl;
      if (hwActive) {
        showNotification(
          isAr ? 'ChargeGuard — تم إيقاف الشحن' : 'ChargeGuard — Charging Paused',
          isAr
            ? `وصلت البطارية إلى ${pct}% (الحد الأقصى ${s.maxPercent}%). اللاب يعمل الآن على الشاحن مباشرة لحماية البطارية.`
            : `Battery reached ${pct}% (limit ${s.maxPercent}%). Running on AC bypass to protect battery.`
        );
      } else {
        showNotification(
          isAr ? 'ChargeGuard — افصل الشاحن الآن' : 'ChargeGuard — Unplug Charger',
          isAr
            ? `وصلت البطارية إلى ${pct}% (الحد الأقصى ${s.maxPercent}%). افصل الشاحن للحفاظ على عمر البطارية.`
            : `Battery reached ${pct}% (max limit ${s.maxPercent}%). Unplug charger to preserve battery health.`
        );
      }
    }
  } else if (pct <= s.maxPercent - 3 || !battery.isPluggedIn) {
    highAlertSent = false;
  }

  // Low threshold check
  if (!battery.isPluggedIn && pct <= s.minPercent) {
    if (!lowAlertSent) {
      lowAlertSent = true;
      showNotification(
        isAr ? 'ChargeGuard — وصّل الشاحن' : 'ChargeGuard — Plug In Charger',
        isAr
          ? `انخفضت البطارية إلى ${pct}% (الحد الأدنى ${s.minPercent}%). يرجى توصيل الشاحن.`
          : `Battery dropped to ${pct}% (min limit ${s.minPercent}%). Please connect your charger.`
      );
    }
  } else if (pct >= s.minPercent + 3 || battery.isPluggedIn) {
    lowAlertSent = false;
  }

  // Smart Pre-Prayer Alert (5 min before)
  if (s.prayerAlertEnabled) {
    const pr = prayers.getNextPrayerInfo(s.prayerCity || 'cairo');
    const remMs = new Date(pr.nextTimeIso).getTime() - Date.now();
    const alertId = `${pr.nextKey}-${pr.nextTimeIso.slice(0, 13)}`;
    if (remMs > 0 && remMs <= 5 * 60 * 1000 && lastPrayerAlertKey !== alertId) {
      lastPrayerAlertKey = alertId;
      showNotification(
        isAr ? `🕌 اقترب موعد صلاة ${pr.nextNameAr}` : `🕌 ${pr.nextNameEn} Prayer in 5 min`,
        isAr ? `الموعد: ${pr.nextTimeFormatted} (${pr.cityNameAr})` : `Time: ${pr.nextTimeFormatted} (${pr.cityNameEn})`
      );
    }
  }

  // Smart High-Temperature Alert (>= 85°C)
  if (s.highTempAlertEnabled && currentTelemetry && currentTelemetry.tempC >= 85 && Date.now() - lastTempAlertAt > 10 * 60 * 1000) {
    lastTempAlertAt = Date.now();
    showNotification(
      isAr ? `🔥 تحذير حرارة مرتفعة (${currentTelemetry.tempC}°C)` : `🔥 High CPU Temp (${currentTelemetry.tempC}°C)`,
      isAr ? 'افتح ChargeGuard وشغّل المروحة على وضع التيربو لتبريد اللاب!' : 'Open ChargeGuard and switch Fan to Turbo mode!'
    );
  }
}

let pollTick = 0;

async function pollBattery() {
  pollTick++;
  const anyVisible = (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) || widgetWindows.size > 0;
  // Always poll battery for protection alerts; only poll CPU/RAM/Temp/Network when UI or widget is visible
  const status = await getBatteryStatus();
  currentBattery = status;

  if (anyVisible) {
    const telem = await maint.getLiveTelemetry();
    if (telem) currentTelemetry = telem;
    // Sample network every 2nd tick (or on first tick) to keep CPU/RAM ultra-light
    if (networkTracker && (pollTick === 1 || pollTick % 2 === 0)) {
      const net = await networkTracker.sample();
      if (net) currentNetwork = net;
    }
  }

  if (historyStore) {
    historyStore.recordSample(status);
  }
  evaluateAlerts(status);
  broadcastState();
}

function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1020,
    height: 690,
    minWidth: 880,
    minHeight: 580,
    frame: false,
    backgroundColor: '#060913',
    icon: getAssetPath('icon.ico'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && store.get('minimizeToTray')) {
      e.preventDefault();
      mainWindow.hide();
      if (mainWindow.webContents && mainWindow.webContents.session) {
        mainWindow.webContents.session.clearCache().catch(() => {});
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createWidgetWindow(widgetId = 'smart') {
  const id = WIDGET_SIZES[widgetId] ? widgetId : 'smart';
  const existing = widgetWindows.get(id);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    return;
  }

  const { w: wWidth, h: wHeight } = WIDGET_SIZES[id];
  const positions = store.get('widgetPositions') || {};
  const pinnedMap = store.get('widgetPinnedMap') || {};
  const savedPos = positions[id] || (id === 'smart' ? store.get('widgetPosition') : null);
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: sw, height: sh } = primaryDisplay.workAreaSize;

  const idx = Object.keys(WIDGET_SIZES).indexOf(id);
  let x = sw - wWidth - 24 - (idx % 3) * 32;
  let y = sh - wHeight - 24 - Math.floor(idx / 3) * 36;
  if (savedPos && typeof savedPos.x === 'number' && typeof savedPos.y === 'number') {
    x = savedPos.x;
    y = savedPos.y;
  }

  const isPinned = pinnedMap[id] !== undefined ? Boolean(pinnedMap[id]) : Boolean(store.get('widgetAlwaysOnTop'));

  const win = new BrowserWindow({
    width: wWidth,
    height: wHeight,
    x,
    y,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    alwaysOnTop: isPinned,
    hasShadow: false,
    icon: getAssetPath('icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'widget.html'), { query: { type: id } });
  win.setOpacity(Math.max(0.3, Math.min(1, Number(store.get('widgetOpacity')) || 0.94)));

  let moveTimeout = null;
  win.on('moved', () => {
    if (moveTimeout) clearTimeout(moveTimeout);
    moveTimeout = setTimeout(() => {
      if (!win.isDestroyed()) {
        const [nx, ny] = win.getPosition();
        const curPos = { ...(store.get('widgetPositions') || {}), [id]: { x: nx, y: ny } };
        store.set({ widgetPositions: curPos });
      }
    }, 300);
  });

  win.on('closed', () => {
    widgetWindows.delete(id);
  });

  widgetWindows.set(id, win);
}

function handleToggleWidgetById(widgetId, show) {
  const id = WIDGET_SIZES[widgetId] ? widgetId : 'smart';
  const active = new Set(store.get('activeWidgets') || []);
  if (show) {
    active.add(id);
    createWidgetWindow(id);
  } else {
    active.delete(id);
    const win = widgetWindows.get(id);
    if (win && !win.isDestroyed()) win.close();
  }
  const arr = Array.from(active);
  store.set({ activeWidgets: arr, showWidget: arr.length > 0 });
  broadcastState();
}

function handlePinWidgetById(widgetId, pinned) {
  const id = WIDGET_SIZES[widgetId] ? widgetId : 'smart';
  const curMap = { ...(store.get('widgetPinnedMap') || {}), [id]: Boolean(pinned) };
  store.set({ widgetPinnedMap: curMap });
  const win = widgetWindows.get(id);
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(Boolean(pinned));
  }
  broadcastState();
}

function updateTrayMenu() {
  if (!tray) return;
  const s = store.getAll();
  const isAr = s.language === 'ar';
  const pct = currentBattery.hasBattery ? `${currentBattery.percent}%` : '--';
  const statusLabel = s.enabled
    ? (isAr ? `مفعّل (${s.minPercent}% - ${s.maxPercent}%)` : `Active (${s.minPercent}% - ${s.maxPercent}%)`)
    : (isAr ? 'متوقف (شحن عادي 100%)' : 'Paused (Full 100%)');

  tray.setToolTip(`ChargeGuard • ${pct} • ${statusLabel}`);

  const menu = Menu.buildFromTemplate([
    {
      label: `ChargeGuard — ${pct}`,
      enabled: false
    },
    { type: 'separator' },
    {
      label: s.enabled
        ? (isAr ? 'إيقاف التحكم في الشحن' : 'Disable Charge Limit')
        : (isAr ? 'تفعيل التحكم في الشحن' : 'Enable Charge Limit'),
      click: async () => {
        await handleToggleEnabled(!s.enabled);
      }
    },
    {
      label: widgetWindows.size > 0
        ? (isAr ? 'إخفاء كل الويدجيت' : 'Hide All Widgets')
        : (isAr ? 'إظهار ويدجيت الديسك توب' : 'Show Desktop Widget'),
      click: () => {
        handleToggleWidget(widgetWindows.size === 0);
      }
    },
    { type: 'separator' },
    {
      label: isAr ? 'فتح التطبيق' : 'Open ChargeGuard',
      click: () => createMainWindow()
    },
    {
      label: isAr ? 'التحقق من التحديثات' : 'Check for Updates',
      click: () => {
        createMainWindow();
        triggerUpdateCheck();
      }
    },
    { type: 'separator' },
    {
      label: isAr ? 'خروج' : 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(menu);
}

function createTray() {
  const iconImg = nativeImage.createFromPath(getAssetPath('tray-icon.png'));
  tray = new Tray(iconImg);
  tray.on('double-click', () => createMainWindow());
  updateTrayMenu();
}

function handleToggleWidget(show) {
  if (show) {
    const active = store.get('activeWidgets');
    const list = Array.isArray(active) && active.length ? active : ['smart'];
    store.set({ showWidget: true, activeWidgets: list });
    list.forEach((id) => createWidgetWindow(id));
  } else {
    store.set({ showWidget: false });
    for (const [, win] of widgetWindows) {
      if (win && !win.isDestroyed()) win.close();
    }
  }
  broadcastState();
}

async function handleToggleEnabled(enabled) {
  const s = store.set({ enabled: Boolean(enabled) });
  const result = await applyChargeLimits({
    enabled: s.enabled,
    minPercent: s.minPercent,
    maxPercent: s.maxPercent,
    compatibility: currentCompatibility
  });
  store.set({
    lastHardwareApply: {
      at: new Date().toISOString(),
      ...result
    }
  });
  if (result && result.mode === 'hardware') {
    currentCompatibility = await scanCompatibility();
  }
  if (historyStore) {
    historyStore.addEvent(s.enabled ? 'limit_enabled' : 'limit_disabled', {
      percent: currentBattery.percent,
      minPercent: s.minPercent,
      maxPercent: s.maxPercent,
      mode: result ? result.mode : 'alert'
    });
  }
  highAlertSent = false;
  lowAlertSent = false;
  broadcastState();
  return result;
}

function setupAutoUpdater() {
  if (!autoUpdater || !app.isPackaged) {
    updateState = {
      status: 'dev',
      version: app.getVersion(),
      availableVersion: null,
      progress: 0,
      message: 'Auto-updater activates automatically in the packaged .exe once linked to GitHub Releases.'
    };
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    updateState = { ...updateState, status: 'checking', message: '' };
    broadcastState();
  });

  autoUpdater.on('update-available', (info) => {
    updateState = {
      ...updateState,
      status: 'available',
      availableVersion: info.version,
      message: `v${info.version}`
    };
    broadcastState();
  });

  autoUpdater.on('update-not-available', () => {
    updateState = {
      ...updateState,
      status: 'not-available',
      availableVersion: null,
      message: ''
    };
    broadcastState();
  });

  autoUpdater.on('download-progress', (p) => {
    updateState = {
      ...updateState,
      status: 'downloading',
      progress: Math.round(p.percent || 0)
    };
    broadcastState();
  });

  autoUpdater.on('update-downloaded', (info) => {
    updateState = {
      ...updateState,
      status: 'downloaded',
      availableVersion: info.version,
      progress: 100
    };
    broadcastState();
  });

  autoUpdater.on('error', (err) => {
    let msg = err ? String(err.message || err) : 'Update check failed';
    if (msg.includes('404')) {
      msg = 'No published release found yet on GitHub (404).';
    } else if (msg.length > 140) {
      msg = msg.slice(0, 140) + '...';
    }
    updateState = {
      ...updateState,
      status: 'error',
      message: msg
    };
    broadcastState();
  });
}

async function triggerUpdateCheck() {
  if (!autoUpdater || !app.isPackaged) {
    updateState = {
      status: 'dev',
      version: app.getVersion(),
      availableVersion: null,
      progress: 0,
      message: 'Packaged GitHub Releases build required for live updates.'
    };
    broadcastState();
    return updateState;
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    updateState = { ...updateState, status: 'error', message: err.message };
    broadcastState();
  }
  return updateState;
}

function registerIpc() {
  ipcMain.handle('cg:get-state', () => getFullState());

  ipcMain.handle('cg:update-settings', (_, partial) => {
    const prev = store.getAll();
    const updated = store.set(partial);

    if (typeof partial.launchAtStartup === 'boolean' && partial.launchAtStartup !== prev.launchAtStartup) {
      try {
        app.setLoginItemSettings({ openAtLogin: updated.launchAtStartup });
      } catch (_) {
        // ignore in dev
      }
    }

    if (typeof partial.widgetAlwaysOnTop === 'boolean') {
      const pinnedMap = {};
      for (const id of Object.keys(WIDGET_SIZES)) pinnedMap[id] = updated.widgetAlwaysOnTop;
      store.set({ widgetPinnedMap: pinnedMap });
      for (const [, win] of widgetWindows) {
        if (win && !win.isDestroyed()) win.setAlwaysOnTop(updated.widgetAlwaysOnTop);
      }
    }

    if (typeof partial.widgetOpacity === 'number') {
      const op = Math.max(0.3, Math.min(1, updated.widgetOpacity));
      for (const [, win] of widgetWindows) {
        if (win && !win.isDestroyed()) win.setOpacity(op);
      }
    }

    if (typeof partial.showWidget === 'boolean' && partial.showWidget !== prev.showWidget) {
      handleToggleWidget(updated.showWidget);
      return getFullState();
    }

    broadcastState();
    return getFullState();
  });

  ipcMain.handle('cg:apply-limits', async (_, payload) => {
    const s = store.set({
      enabled: typeof payload.enabled === 'boolean' ? payload.enabled : store.get('enabled'),
      minPercent: Number(payload.minPercent),
      maxPercent: Number(payload.maxPercent)
    });

    const result = await applyChargeLimits({
      enabled: s.enabled,
      minPercent: s.minPercent,
      maxPercent: s.maxPercent,
      compatibility: currentCompatibility
    });

    store.set({
      lastHardwareApply: {
        at: new Date().toISOString(),
        ...result
      }
    });

    if (result && result.mode === 'hardware') {
      currentCompatibility = await scanCompatibility();
    }
    if (historyStore) {
      historyStore.addEvent('limit_applied', {
        percent: currentBattery.percent,
        minPercent: s.minPercent,
        maxPercent: s.maxPercent,
        mode: result ? result.mode : 'alert'
      });
    }

    highAlertSent = false;
    lowAlertSent = false;
    broadcastState();
    return { result, state: getFullState() };
  });

  ipcMain.handle('cg:toggle-enabled', async (_, enabled) => {
    const result = await handleToggleEnabled(enabled);
    return { result, state: getFullState() };
  });

  ipcMain.handle('cg:rescan-compatibility', async () => {
    currentCompatibility = await scanCompatibility();
    broadcastState();
    return getFullState();
  });

  ipcMain.handle('cg:install-dell-driver', async () => {
    const result = await installDellDriver();
    currentCompatibility = await scanCompatibility();
    broadcastState();
    return { result, state: getFullState() };
  });

  ipcMain.handle('cg:get-history', async (_, hours = 48) => {
    const local = historyStore ? historyStore.getAll() : { points: [], events: [] };
    const windowsEvents = await getWindowsPowerEvents(hours);
    return {
      points: local.points,
      appEvents: local.events,
      windowsEvents
    };
  });

  ipcMain.handle('cg:clear-history', () => {
    const cleared = historyStore ? historyStore.clear() : { points: [], events: [] };
    return cleared;
  });

  // Maintenance Suite IPC
  ipcMain.handle('cg:maint-sys-stats', () => maint.getSystemStats());
  ipcMain.handle('cg:maint-kill-proc', async (_, { pid, name }) => {
    const res = await maint.killProcess(pid, name);
    if (res && res.ok && historyStore) {
      historyStore.addFixLog({
        issueId: 'kill_process',
        titleAr: `إنهاء برنامج مستهلك للرامات: ${name}`,
        titleEn: `Closed high-RAM process: ${name}`,
        detailAr: `PID ${pid}`,
        detailEn: `PID ${pid}`,
        ok: true
      });
    }
    return res;
  });
  ipcMain.handle('cg:maint-scan-junk', () => maint.scanJunkFiles());
  ipcMain.handle('cg:maint-clean-junk', async (_, ids) => {
    const res = await maint.cleanJunkFiles(ids);
    if (historyStore) {
      historyStore.addFixLog({
        issueId: 'junk_files',
        titleAr: 'تنظيف ملفات الـ Temp والمخلفات',
        titleEn: 'Cleaned Temp & Junk Files',
        detailAr: `تم توفير ${res.freedMB || 0} MB (${(ids || []).join(', ')})`,
        detailEn: `Freed ${res.freedMB || 0} MB (${(ids || []).join(', ')})`,
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:maint-speedup', async (_, action) => {
    const res = await maint.runSpeedupAction(action);
    if (res && res.ok && (action === 'power_high' || action === 'power_balanced')) {
      store.set({ powerMode: action === 'power_high' ? 'high' : 'balanced' });
      broadcastState();
    }
    if (historyStore) {
      const names = {
        clear_ram: ['تحرير الرامات (RAM)', 'Optimized RAM'],
        flush_dns: ['تنظيف كاش DNS', 'Flushed DNS Cache'],
        power_high: ['تفعيل وضع الأداء العالي', 'Enabled High Performance Plan'],
        power_balanced: ['تفعيل الوضع المتوازن', 'Enabled Balanced Power Plan']
      };
      const [ar, en] = names[action] || [action, action];
      historyStore.addFixLog({
        issueId: action,
        titleAr: ar,
        titleEn: en,
        detailAr: res.output || '',
        detailEn: res.output || '',
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:maint-repair', async (_, action) => {
    const res = await maint.runWindowsRepair(action);
    if (historyStore) {
      const names = {
        sfc: ['فحص وإصلاح ملفات الويندوز (SFC)', 'System File Checker (SFC)'],
        dism: ['إصلاح صورة الويندوز (DISM)', 'DISM RestoreHealth'],
        chkdsk_scan: ['فحص القرص الصلب والملفات (CHKDSK)', 'Disk & File System Scan (CHKDSK)'],
        wu_repair: ['إصلاح مشاكل تحديثات الويندوز', 'Windows Update Repair'],
        network_reset: ['إصلاح مشاكل الشبكة والإنترنت', 'Network Stack Reset']
      };
      const [ar, en] = names[action] || [action, action];
      historyStore.addFixLog({
        issueId: action,
        titleAr: ar,
        titleEn: en,
        detailAr: res.ok ? 'اكتمل الفحص والإصلاح بنجاح' : (res.error || 'فشل التنفيذ'),
        detailEn: res.ok ? 'Completed successfully' : (res.error || 'Failed'),
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:maint-scan-apps', () => maint.scanAppUpdates());
  ipcMain.handle('cg:maint-upgrade-app', async (_, id) => {
    const res = await maint.upgradeApp(id);
    if (historyStore) {
      historyStore.addFixLog({
        issueId: 'app_update',
        titleAr: `تحديث برنامج: ${id}`,
        titleEn: `Updated App: ${id}`,
        detailAr: res.ok ? 'تم التحديث عبر winget' : (res.error || 'فشل التحديث'),
        detailEn: res.ok ? 'Updated via winget' : (res.error || 'Failed'),
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:maint-upgrade-all', async () => {
    const res = await maint.upgradeAllApps();
    if (historyStore) {
      historyStore.addFixLog({
        issueId: 'app_update_all',
        titleAr: 'تحديث جميع البرامج (winget)',
        titleEn: 'Updated All Apps (winget)',
        detailAr: res.ok ? 'تم تحديث البرامج المتاحة' : (res.error || 'فشل التحديث'),
        detailEn: res.ok ? 'Upgraded available packages' : (res.error || 'Failed'),
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:maint-scan-drivers', () => maint.scanDriverUpdates());
  ipcMain.handle('cg:maint-install-drivers', async (_, driverTitle = '') => {
    const res = await maint.installDriverUpdates(driverTitle);
    if (historyStore) {
      historyStore.addFixLog({
        issueId: 'driver_update',
        titleAr: driverTitle ? `تحديث درايفر: ${driverTitle}` : 'تحديث جميع الدرايفرات المتاحة',
        titleEn: driverTitle ? `Driver Update: ${driverTitle}` : 'Installed All Available Driver Updates',
        detailAr: res.ok
          ? (res.rebootRequired ? 'تم التثبيت بنجاح (يُنصح بإعادة تشغيل الجهاز)' : 'تم التثبيت بنجاح')
          : (res.output || 'تعذر التثبيت'),
        detailEn: res.ok
          ? (res.rebootRequired ? 'Installed successfully (restart recommended)' : 'Installed successfully')
          : (res.output || 'Install failed'),
        ok: Boolean(res.ok)
      });
    }
    return res;
  });

  // Smart Duplicate Finder IPC
  ipcMain.handle('cg:dup-drives', () => dup.getAvailableDrives());
  ipcMain.handle('cg:dup-pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory']
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return null;
    return res.filePaths[0];
  });
  ipcMain.handle('cg:dup-scan', async (_, { pathA, pathB }) => {
    if (activeDupCancel) activeDupCancel.cancelled = true;
    activeDupCancel = { cancelled: false };
    try {
      return await dup.scanDuplicates(pathA, pathB, activeDupCancel);
    } catch (err) {
      return { error: err.message, duplicateFolders: [], duplicateFiles: [] };
    }
  });
  ipcMain.handle('cg:dup-cancel', () => {
    if (activeDupCancel) activeDupCancel.cancelled = true;
    return { ok: true };
  });
  ipcMain.handle('cg:dup-delete', async (_, paths = []) => {
    const fs = require('fs');
    let deletedCount = 0;
    let freedBytes = 0;
    const errors = [];
    for (const p of paths) {
      try {
        if (!fs.existsSync(p)) continue;
        const st = fs.statSync(p);
        if (st.isFile()) freedBytes += st.size;
        await shell.trashItem(p);
        deletedCount++;
      } catch (err) {
        errors.push(`${p}: ${err.message}`);
      }
    }
    if (deletedCount > 0 && historyStore) {
      const freedMB = Math.round((freedBytes / 1048576) * 10) / 10;
      historyStore.addFixLog({
        issueId: 'duplicates_deleted',
        titleAr: `حذف ملفات/فولدرات مكررة (${deletedCount} عنصر)`,
        titleEn: `Deleted Duplicate Files/Folders (${deletedCount} items)`,
        detailAr: `تم نقلها بأمان لسلة المحذوفات`,
        detailEn: `Safely moved to Recycle Bin (${freedMB} MB+)`,
        ok: true
      });
    }
    return { ok: errors.length === 0, deletedCount, freedBytes, errors };
  });
  ipcMain.handle('cg:reveal-path', (_, targetPath) => {
    if (typeof targetPath === 'string' && targetPath.trim()) {
      shell.showItemInFolder(targetPath);
    }
  });
  ipcMain.handle('cg:maint-health-scan', () => maint.runFullHealthScan());
  ipcMain.handle('cg:maint-fix-single', async (_, issueId) => {
    const res = await maint.fixSingleIssue(issueId);
    if (res && res.fixedItem && historyStore) {
      historyStore.addFixLog(res.fixedItem);
    }
    return { ...res, fixLog: historyStore ? historyStore.getFixLog() : [] };
  });
  ipcMain.handle('cg:maint-fix-all', async () => {
    const res = await maint.runFixAllIssues();
    if (res && Array.isArray(res.fixedItems) && historyStore) {
      for (const item of res.fixedItems) {
        historyStore.addFixLog(item);
      }
    }
    return { ...res, fixLog: historyStore ? historyStore.getFixLog() : [] };
  });
  ipcMain.handle('cg:maint-get-fix-log', () => (historyStore ? historyStore.getFixLog() : []));
  ipcMain.handle('cg:maint-clear-fix-log', () => (historyStore ? historyStore.clearFixLog() : []));

  // Fan / Thermal control
  ipcMain.handle('cg:fan-set-mode', async (_, mode) => {
    const cctk = currentCompatibility ? currentCompatibility.cctkPath : null;
    const res = await maint.setFanThermalMode(mode, cctk);
    if (res && res.ok) {
      store.set({ fanMode: mode });
      if (historyStore) {
        historyStore.addFixLog({
          issueId: 'fan_mode',
          titleAr: `تغيير وضع المروحة والتبريد إلى: ${mode}`,
          titleEn: `Thermal/Fan mode set to: ${mode}`,
          detailAr: res.usedBios ? 'تم التطبيق عبر Dell BIOS' : 'تم التطبيق عبر خطة تبريد الويندوز',
          detailEn: res.usedBios ? 'Applied via Dell BIOS' : 'Applied via Windows Cooling Policy',
          ok: true
        });
      }
      broadcastState();
    }
    return res;
  });

  // Network Usage
  ipcMain.handle('cg:net-get', async () => {
    if (networkTracker) currentNetwork = await networkTracker.sample();
    return currentNetwork;
  });
  ipcMain.handle('cg:net-reset', () => {
    if (networkTracker) currentNetwork = networkTracker.reset();
    broadcastState();
    return currentNetwork;
  });

  // Disks, Partitions, USB & Rescue CD
  ipcMain.handle('cg:disks-get', () => disks.getDisksAndVolumes());
  ipcMain.handle('cg:disks-repair', async (_, { letter, deep }) => {
    const res = await disks.repairDrive(letter, deep);
    if (historyStore) {
      historyStore.addFixLog({
        issueId: 'disk_repair',
        titleAr: `فحص وإصلاح القرص/الفلاشة ${letter}:`,
        titleEn: `Scanned & Repaired Drive ${letter}:`,
        detailAr: res.ok ? 'اكتمل الفحص' : (res.error || 'فشل'),
        detailEn: res.ok ? 'Completed' : (res.error || 'Failed'),
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:disks-shrink', (_, { letter, shrinkMB }) => disks.shrinkVolume(letter, shrinkMB));
  ipcMain.handle('cg:disks-create-part', (_, { diskNumber, label, fileSystem }) =>
    disks.createNewPartition(diskNumber, label, fileSystem)
  );
  ipcMain.handle('cg:rescue-run', async (_, toolId) => {
    const res = await disks.runRescueTool(toolId);
    if (res && res.openFile) {
      shell.openPath(res.openFile);
    }
    if (historyStore) {
      historyStore.addFixLog({
        issueId: `rescue_${toolId}`,
        titleAr: `أداة إسطوانة الإصلاح: ${toolId}`,
        titleEn: `Windows Rescue Tool: ${toolId}`,
        detailAr: res.ok ? 'تم التنفيذ بنجاح' : (res.error || 'فشل'),
        detailEn: res.ok ? 'Completed' : (res.error || 'Failed'),
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:disks-open-mgmt', () => {
    const { exec } = require('child_process');
    exec('mmc.exe diskmgmt.msc', { windowsHide: true });
  });

  // PowerTools IPC (Groups 1, 2, 3, 4, 6)
  ipcMain.handle('cg:pt-caffeine', (_, enable) => {
    if (enable) {
      if (caffeineBlockerId === null || !powerSaveBlocker.isStarted(caffeineBlockerId)) {
        caffeineBlockerId = powerSaveBlocker.start('prevent-display-sleep');
      }
    } else if (caffeineBlockerId !== null) {
      try { powerSaveBlocker.stop(caffeineBlockerId); } catch (_) {}
      caffeineBlockerId = null;
    }
    broadcastState();
    return { ok: true, active: caffeineBlockerId !== null };
  });

  ipcMain.handle('cg:pt-timer-set', (_, { action, minutes }) => {
    if (powerTimerHandle) clearTimeout(powerTimerHandle);
    const mins = Math.max(1, Math.min(720, Number(minutes) || 30));
    const targetMs = Date.now() + mins * 60 * 1000;
    powerTimerInfo = { action: action === 'sleep' ? 'sleep' : 'shutdown', targetIso: new Date(targetMs).toISOString() };
    powerTimerHandle = setTimeout(() => {
      const { exec } = require('child_process');
      if (powerTimerInfo && powerTimerInfo.action === 'sleep') {
        exec('rundll32.exe powrprof.dll,SetSuspendState 0,1,0', { windowsHide: true });
      } else {
        exec('shutdown /s /t 10', { windowsHide: true });
      }
      powerTimerInfo = null;
      powerTimerHandle = null;
      broadcastState();
    }, mins * 60 * 1000);
    broadcastState();
    return { ok: true, powerTimer: powerTimerInfo };
  });

  ipcMain.handle('cg:pt-timer-cancel', () => {
    if (powerTimerHandle) clearTimeout(powerTimerHandle);
    powerTimerHandle = null;
    powerTimerInfo = null;
    broadcastState();
    return { ok: true };
  });

  ipcMain.handle('cg:pt-game-mode', async (_, enable) => {
    const next = typeof enable === 'boolean' ? enable : !Boolean(store.get('gameMode'));
    const cctk = currentCompatibility ? currentCompatibility.cctkPath : null;
    if (next) {
      await maint.setFanThermalMode('turbo', cctk);
      await maint.runSpeedupAction('power_high').catch(() => {});
      await maint.runSpeedupAction('clear_ram').catch(() => {});
      store.set({ gameMode: true, fanMode: 'turbo', powerMode: 'high' });
      if (historyStore) {
        historyStore.addFixLog({
          issueId: 'game_mode',
          titleAr: 'تفعيل وضع الألعاب والأداء الأقصى (Game Mode)',
          titleEn: 'Activated Game & Max Performance Mode',
          detailAr: 'أداء عالي + مروحة تيربو + تحرير الرامات',
          detailEn: 'High Performance + Turbo Fan + RAM Boost',
          ok: true
        });
      }
    } else {
      await maint.setFanThermalMode('balanced', cctk);
      await maint.runSpeedupAction('power_balanced').catch(() => {});
      store.set({ gameMode: false, fanMode: 'balanced', powerMode: 'balanced' });
      if (historyStore) {
        historyStore.addFixLog({
          issueId: 'game_mode_off',
          titleAr: 'إيقاف وضع الألعاب والعودة للوضع المتوازن',
          titleEn: 'Disabled Game Mode (Restored Balanced)',
          detailAr: 'وضع طاقة متوازن + مروحة تلقائية',
          detailEn: 'Balanced Power Plan + Optimized Fan',
          ok: true
        });
      }
    }
    broadcastState();
    return { ok: true, gameMode: next };
  });

  ipcMain.handle('cg:pt-startup-list', () => pt.getStartupApps());
  ipcMain.handle('cg:pt-startup-toggle', (_, payload) => pt.toggleStartupApp(payload));
  ipcMain.handle('cg:pt-bsod-analyze', () => pt.analyzeCrashes());
  ipcMain.handle('cg:pt-hw-fix', async (_, comp) => {
    const res = await pt.fixHardwareComponent(comp);
    if (historyStore) {
      historyStore.addFixLog({
        issueId: `hw_${comp}`,
        titleAr: `إصلاح سريع للهاردوير: ${comp}`,
        titleEn: `Hardware Quick Fix: ${comp}`,
        detailAr: res.output || res.error || '',
        detailEn: res.output || res.error || '',
        ok: Boolean(res.ok)
      });
    }
    return res;
  });
  ipcMain.handle('cg:pt-defender', (_, action) => pt.runDefenderAction(action));
  ipcMain.handle('cg:pt-apps-list', () => pt.listInstalledApps());
  ipcMain.handle('cg:pt-app-uninstall', (_, cmd) => pt.uninstallApp(cmd));
  ipcMain.handle('cg:pt-drain-inspect', () => pt.inspectBatteryDrain());
  ipcMain.handle('cg:pt-brightness-get', () => pt.getBrightness());
  ipcMain.handle('cg:pt-brightness-set', (_, lvl) => pt.setBrightness(lvl));
  ipcMain.handle('cg:pt-services-list', () => pt.getSmartServices());
  ipcMain.handle('cg:pt-service-toggle', (_, { name, start }) => pt.toggleService(name, start));
  ipcMain.handle('cg:pt-ping-test', () => pt.runPingTest());
  ipcMain.handle('cg:pt-dns-set', (_, preset) => pt.setDnsPreset(preset));
  ipcMain.handle('cg:pt-export-report', async () => {
    const res = await pt.exportHealthReport(getFullState());
    if (res && res.ok && res.reportPath) shell.openPath(res.reportPath);
    return res;
  });
  ipcMain.handle('cg:pt-backup-settings', async () => {
    const fs = require('fs');
    const r = await dialog.showSaveDialog(mainWindow, {
      defaultPath: 'chargeguard-backup.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    fs.writeFileSync(r.filePath, JSON.stringify(store.getAll(), null, 2), 'utf8');
    return { ok: true, filePath: r.filePath };
  });
  ipcMain.handle('cg:pt-restore-settings', async () => {
    const fs = require('fs');
    const r = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, cancelled: true };
    const parsed = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    store.set(parsed);
    broadcastState();
    return { ok: true };
  });
  ipcMain.handle('cg:open-win-settings', (_, uri) => {
    if (typeof uri === 'string' && /^ms-settings:[a-z0-9-]+$/i.test(uri)) {
      shell.openExternal(uri);
    }
  });

  ipcMain.handle('cg:toggle-widget', (_, show) => {
    handleToggleWidget(show);
    return getFullState();
  });

  ipcMain.handle('cg:toggle-widget-id', (_, { widgetId, show }) => {
    handleToggleWidgetById(widgetId, show);
    return getFullState();
  });

  ipcMain.handle('cg:pin-widget-id', (_, { widgetId, pinned }) => {
    handlePinWidgetById(widgetId, pinned);
    return getFullState();
  });

  ipcMain.handle('cg:open-main', (_, tab) => {
    createMainWindow();
    if (tab && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cg:switch-tab', tab);
    }
  });

  ipcMain.handle('cg:window-action', (_, action) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (action === 'minimize') mainWindow.minimize();
    else if (action === 'close') mainWindow.close();
  });

  ipcMain.handle('cg:open-external', (_, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
  });

  ipcMain.handle('cg:check-updates', () => triggerUpdateCheck());

  ipcMain.handle('cg:install-update', () => {
    if (autoUpdater && updateState.status === 'downloaded') {
      isQuitting = true;
      autoUpdater.quitAndInstall();
    }
  });
}

app.on('second-instance', () => {
  createMainWindow();
});

app.whenReady().then(async () => {
  app.setAppUserModelId('com.chargeguard.app');
  store = new SettingsStore();
  historyStore = new HistoryStore();
  networkTracker = new NetworkTracker();
  setupAutoUpdater();
  registerIpc();
  createTray();
  createMainWindow();

  if (store.get('showWidget')) {
    const active = store.get('activeWidgets');
    const list = Array.isArray(active) && active.length ? active : ['smart'];
    list.forEach((id) => createWidgetWindow(id));
  }

  // Initial scans
  currentCompatibility = await scanCompatibility();
  await pollBattery();

  pollTimer = setInterval(pollBattery, Math.max(8000, store.get('pollIntervalMs') || 10000));
});

app.on('before-quit', () => {
  isQuitting = true;
  if (pollTimer) clearInterval(pollTimer);
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    app.quit();
  }
});
