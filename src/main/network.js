const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { app } = require('electron');

function runPS(script, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        resolve((stdout || '').trim());
      }
    );
  });
}

class NetworkTracker {
  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'chargeguard-network.json');
    this.data = this._load();
    this.lastAdapterCounters = new Map(); // adapterName -> { rx, tx, ts }
    this.liveSpeed = { downBps: 0, upBps: 0, activeSource: 'Disconnected', activeType: 'none' };
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          sources: parsed.sources || {},
          daily: parsed.daily || {}
        };
      }
    } catch (_) {}
    return { sources: {}, daily: {} };
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (_) {}
  }

  _todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  async sample() {
    const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$ssid = ''
$wlan = netsh wlan show interfaces 2>$null
if ($wlan) {
  $m = ($wlan | Select-String '^\\s*SSID\\s*:\\s*(.+)$' | Select-Object -First 1)
  if ($m) { $ssid = $m.Matches[0].Groups[1].Value.Trim() }
}
$adapters = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.Virtual -eq $false } | ForEach-Object {
  $st = Get-NetAdapterStatistics -Name $_.Name -ErrorAction SilentlyContinue
  if ($st) {
    $isWifi = ($_.Name -match 'Wi-Fi|WiFi|Wireless') -or ($_.InterfaceDescription -match 'Wi-Fi|Wireless|802\\.11')
    $isHotspot = ($_.InterfaceDescription -match 'Remote NDIS|USB|Mobile|Cellular|iPhone|Android|Hotspot') -or ($ssid -match 'iPhone|Android|Hotspot|Galaxy|Xiaomi|Oppo|Redmi')
    [PSCustomObject]@{
      name = [string]$_.Name
      desc = [string]$_.InterfaceDescription
      isWifi = [bool]$isWifi
      isHotspot = [bool]$isHotspot
      ssid = if ($isWifi -and $ssid) { $ssid } else { '' }
      rx = [int64]$st.ReceivedBytes
      tx = [int64]$st.SentBytes
    }
  }
})
[ordered]@{ ssid = $ssid; adapters = $adapters } | ConvertTo-Json -Depth 4 -Compress
`;
    try {
      const out = await runPS(ps, 10000);
      if (!out) return this.getSummary();
      const parsed = JSON.parse(out);
      const adapters = Array.isArray(parsed.adapters) ? parsed.adapters : (parsed.adapters ? [parsed.adapters] : []);
      const now = Date.now();
      const today = this._todayKey();
      if (!this.data.daily[today]) this.data.daily[today] = {};

      let totalDownBps = 0;
      let totalUpBps = 0;
      let primarySource = 'Offline';
      let primaryType = 'none';
      let dirty = false;

      for (const ad of adapters) {
        const sourceKey = ad.ssid
          ? `${ad.isHotspot ? 'Hotspot' : 'Wi-Fi'}: ${ad.ssid}`
          : (ad.isHotspot ? `Hotspot/USB: ${ad.name}` : `Ethernet: ${ad.name}`);
        const sourceType = ad.isHotspot ? 'hotspot' : (ad.isWifi ? 'wifi' : 'ethernet');

        if (primarySource === 'Offline') {
          primarySource = sourceKey;
          primaryType = sourceType;
        }

        const prev = this.lastAdapterCounters.get(ad.name);
        if (prev) {
          const dtSec = Math.max(0.5, (now - prev.ts) / 1000);
          const dRx = ad.rx >= prev.rx ? ad.rx - prev.rx : 0;
          const dTx = ad.tx >= prev.tx ? ad.tx - prev.tx : 0;

          totalDownBps += dRx / dtSec;
          totalUpBps += dTx / dtSec;

          if (dRx > 0 || dTx > 0) {
            if (!this.data.sources[sourceKey]) {
              this.data.sources[sourceKey] = { type: sourceType, rx: 0, tx: 0, lastSeen: new Date().toISOString() };
            }
            this.data.sources[sourceKey].rx += dRx;
            this.data.sources[sourceKey].tx += dTx;
            this.data.sources[sourceKey].lastSeen = new Date().toISOString();

            if (!this.data.daily[today][sourceKey]) {
              this.data.daily[today][sourceKey] = { type: sourceType, rx: 0, tx: 0 };
            }
            this.data.daily[today][sourceKey].rx += dRx;
            this.data.daily[today][sourceKey].tx += dTx;
            dirty = true;
          }
        } else {
          // Ensure current source is visible immediately even before traffic delta
          if (!this.data.sources[sourceKey]) {
            this.data.sources[sourceKey] = { type: sourceType, rx: 0, tx: 0, lastSeen: new Date().toISOString() };
            dirty = true;
          }
        }

        this.lastAdapterCounters.set(ad.name, { rx: ad.rx, tx: ad.tx, ts: now });
      }

      this.liveSpeed = {
        downBps: Math.round(totalDownBps),
        upBps: Math.round(totalUpBps),
        activeSource: primarySource,
        activeType: primaryType
      };

      if (dirty) this._save();
      return this.getSummary();
    } catch (_) {
      return this.getSummary();
    }
  }

  getSummary() {
    const today = this._todayKey();
    const todayMap = this.data.daily[today] || {};
    const sourcesList = Object.entries(this.data.sources)
      .map(([name, s]) => {
        const t = todayMap[name] || { rx: 0, tx: 0 };
        return {
          name,
          type: s.type || 'wifi',
          totalRx: s.rx || 0,
          totalTx: s.tx || 0,
          totalBytes: (s.rx || 0) + (s.tx || 0),
          todayRx: t.rx || 0,
          todayTx: t.tx || 0,
          todayBytes: (t.rx || 0) + (t.tx || 0),
          lastSeen: s.lastSeen || ''
        };
      })
      .sort((a, b) => b.totalBytes - a.totalBytes);

    const todayTotal = sourcesList.reduce((acc, s) => acc + s.todayBytes, 0);
    const allTimeTotal = sourcesList.reduce((acc, s) => acc + s.totalBytes, 0);

    return {
      live: this.liveSpeed,
      todayTotal,
      allTimeTotal,
      sources: sourcesList
    };
  }

  reset() {
    this.data = { sources: {}, daily: {} };
    this._save();
    return this.getSummary();
  }
}

module.exports = { NetworkTracker };
