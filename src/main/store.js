const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULT_SETTINGS = {
  enabled: true,
  minPercent: 50,
  maxPercent: 80,
  language: 'ar',
  showWidget: true,
  activeWidgets: ['smart'],
  widgetPositions: {},
  widgetPinnedMap: {},
  widgetAlwaysOnTop: false,
  widgetOpacity: 0.94,
  powerMode: 'balanced',
  widgetPosition: null, // { x, y }
  launchAtStartup: false,
  minimizeToTray: true,
  notificationsEnabled: true,
  soundEnabled: false,
  pollIntervalMs: 5000,
  prayerCity: 'cairo',
  fanMode: 'balanced',
  gameMode: false,
  theme: 'emerald',
  prayerAlertEnabled: true,
  highTempAlertEnabled: true,
  lastHardwareApply: null
};

class SettingsStore {
  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'chargeguard-settings.json');
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
    return { ...DEFAULT_SETTINGS };
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to save settings:', err);
    }
  }

  getAll() {
    return { ...this.data };
  }

  get(key) {
    return this.data[key];
  }

  set(partial) {
    this.data = { ...this.data, ...partial };
    this._save();
    return this.getAll();
  }
}

module.exports = { SettingsStore, DEFAULT_SETTINGS };
