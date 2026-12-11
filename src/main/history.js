const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const MAX_POINTS = 1440; // ~24h at 1 point/min
const MAX_EVENTS = 400;

class HistoryStore {
  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'chargeguard-history.json');
    this.data = this._load();
    this.lastPointAt = 0;
    this.lastState = null;
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          points: Array.isArray(parsed.points) ? parsed.points : [],
          events: Array.isArray(parsed.events) ? parsed.events : [],
          fixLog: Array.isArray(parsed.fixLog) ? parsed.fixLog : []
        };
      }
    } catch (err) {
      console.error('Failed to load history:', err);
    }
    return { points: [], events: [], fixLog: [] };
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data), 'utf8');
    } catch (err) {
      console.error('Failed to save history:', err);
    }
  }

  addEvent(type, details = {}) {
    const entry = {
      time: new Date().toISOString(),
      source: 'app',
      type,
      ...details
    };
    this.data.events.unshift(entry);
    if (this.data.events.length > MAX_EVENTS) {
      this.data.events.length = MAX_EVENTS;
    }
    this._save();
  }

  recordSample(battery) {
    if (!battery || !battery.hasBattery) return;
    const now = Date.now();
    const pct = battery.percent;
    const plugged = Boolean(battery.isPluggedIn);
    const charging = Boolean(battery.isCharging);

    let changed = false;

    if (this.lastState) {
      if (plugged !== this.lastState.plugged) {
        this.addEvent(plugged ? 'ac_connected' : 'ac_disconnected', {
          percent: pct,
          rateMw: battery.rateMw || null
        });
        changed = true;
      } else if (charging !== this.lastState.charging && plugged) {
        this.addEvent(charging ? 'charging_started' : 'charging_paused', {
          percent: pct,
          rateMw: battery.rateMw || null
        });
        changed = true;
      }

      const drop = this.lastState.pct - pct;
      if (drop >= 5) {
        this.addEvent('sudden_drop', {
          fromPercent: this.lastState.pct,
          percent: pct,
          drop
        });
        changed = true;
      }
    } else {
      this.addEvent('monitor_started', {
        percent: pct,
        plugged,
        charging
      });
      changed = true;
    }

    // Record chart point every 60s or whenever % or state changes
    if (changed || !this.lastState || pct !== this.lastState.pct || now - this.lastPointAt >= 60000) {
      this.data.points.push({
        t: now,
        p: pct,
        ac: plugged ? 1 : 0,
        ch: charging ? 1 : 0,
        w: battery.rateMw ? Math.round(battery.rateMw / 100) / 10 : null
      });
      if (this.data.points.length > MAX_POINTS) {
        this.data.points = this.data.points.slice(-MAX_POINTS);
      }
      this.lastPointAt = now;
      this._save();
    }

    this.lastState = { pct, plugged, charging };
  }

  addFixLog({ issueId, titleAr, titleEn, detailAr, detailEn, ok = true }) {
    if (!Array.isArray(this.data.fixLog)) this.data.fixLog = [];
    const entry = {
      time: new Date().toISOString(),
      issueId: issueId || 'general',
      titleAr: titleAr || titleEn || 'إصلاح مشكلة',
      titleEn: titleEn || titleAr || 'Issue fixed',
      detailAr: detailAr || '',
      detailEn: detailEn || '',
      ok: Boolean(ok)
    };
    this.data.fixLog.unshift(entry);
    if (this.data.fixLog.length > 200) {
      this.data.fixLog.length = 200;
    }
    this._save();
    return entry;
  }

  getFixLog() {
    return Array.isArray(this.data.fixLog) ? this.data.fixLog : [];
  }

  clearFixLog() {
    this.data.fixLog = [];
    this._save();
    return [];
  }

  getAll() {
    return {
      points: this.data.points,
      events: this.data.events,
      fixLog: this.getFixLog()
    };
  }

  clear() {
    this.data = { points: [], events: [], fixLog: this.getFixLog() };
    this.lastState = null;
    this.lastPointAt = 0;
    this._save();
    return this.getAll();
  }
}

module.exports = { HistoryStore };
