const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const WIDGET_TYPE = params.get('type') || 'smart';

let lastState = null;
let widgetPinned = false;
let cachedDisks = null;

function fmtSize(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
  if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

function fmtSpeed(bps) {
  const b = Number(bps || 0);
  if (b >= 1048576) return `${(b / 1048576).toFixed(2)} MB/s`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB/s`;
  return `${b} B/s`;
}

function getCountdownStr(prayer) {
  if (!prayer || !prayer.nextTimeIso) return '--:--:--';
  const rem = Math.max(0, new Date(prayer.nextTimeIso).getTime() - Date.now());
  const sec = Math.floor(rem / 1000);
  const h = String(Math.floor(sec / 3600)).padStart(2, '0');
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function batteryRingHtml(pct) {
  const circ = 2 * Math.PI * 32;
  const off = (circ * (1 - Math.max(0, Math.min(100, pct)) / 100)).toFixed(2);
  return `
    <div class="w-ring-wrap">
      <svg class="w-ring-svg" viewBox="0 0 80 80">
        <defs>
          <linearGradient id="wGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#34d399" />
            <stop offset="55%" stop-color="#22d3ee" />
            <stop offset="100%" stop-color="#a7f3d0" />
          </linearGradient>
        </defs>
        <circle class="w-track" cx="40" cy="40" r="32" />
        <circle class="w-progress" cx="40" cy="40" r="32" stroke-dasharray="201.06" stroke-dashoffset="${off}" />
      </svg>
      <div class="w-ring-text"><span>${pct}%</span></div>
    </div>
  `;
}

function renderWidget(state) {
  lastState = state;
  const { settings, battery, telemetry, prayer, network } = state;
  const lang = settings.language || 'ar';
  const isAr = lang === 'ar';
  const dict = window.CG_I18N[lang] || window.CG_I18N.ar;

  document.documentElement.lang = lang;
  document.documentElement.dir = dict.dir;

  const pinnedMap = settings.widgetPinnedMap || {};
  widgetPinned = pinnedMap[WIDGET_TYPE] !== undefined ? Boolean(pinnedMap[WIDGET_TYPE]) : Boolean(settings.widgetAlwaysOnTop);
  $('wPin').classList.toggle('pinned', widgetPinned);

  const pct = battery && battery.hasBattery ? battery.percent : 0;
  const cpu = (telemetry && telemetry.cpuPercent) || 0;
  const ram = (telemetry && telemetry.ramPercent) || 0;
  const temp = telemetry && telemetry.tempC != null ? `${telemetry.tempC}°C` : '--°C';
  const powerMode = settings.powerMode || 'balanced';
  const fanMode = settings.fanMode || 'balanced';

  const titles = {
    smart: 'ChargeGuard',
    battery: isAr ? 'الشحن والبطارية' : 'Battery Guard',
    prayer: isAr ? 'مواقيت الصلاة' : 'Prayer Times',
    perf: isAr ? 'الأداء والرامات' : 'Performance',
    fan: isAr ? 'المروحة والتبريد' : 'Fan & Thermal',
    network: isAr ? 'سرعة واستهلاك النت' : 'Network Usage',
    cleaner: isAr ? 'التنظيف السريع' : 'Quick Cleaner',
    clock: isAr ? 'الساعة والنظام' : 'Clock & Status',
    health: isAr ? 'صحة وإصلاح الجهاز' : 'Health & Rescue',
    disks: isAr ? 'الهاردات والمساحة' : 'Disks & Storage'
  };
  $('wTitle').textContent = titles[WIDGET_TYPE] || 'ChargeGuard';

  const topPill = $('wTopPill');
  if (WIDGET_TYPE === 'smart' || WIDGET_TYPE === 'perf' || WIDGET_TYPE === 'fan' || WIDGET_TYPE === 'clock') {
    topPill.style.display = 'inline-block';
    topPill.textContent = `🌡️ ${temp}`;
    topPill.classList.toggle('hot', telemetry && telemetry.tempC >= 78);
  } else {
    topPill.style.display = 'none';
  }

  let statusText = dict.widgetBattery;
  if (battery && battery.hasBattery) {
    if (battery.isCharging) statusText = `⚡ ${dict.widgetCharging}`;
    else if (battery.isPluggedIn) statusText = `🛡️ ${dict.widgetProtected}`;
  }

  const root = $('widgetContent');

  if (WIDGET_TYPE === 'smart') {
    const pName = prayer ? (isAr ? prayer.nextNameAr : prayer.nextNameEn) : '...';
    root.innerHTML = `
      <div class="widget-body">
        ${batteryRingHtml(pct)}
        <div class="w-info">
          <div class="w-status">${statusText}</div>
          <div class="w-range">${settings.minPercent}% — ${settings.maxPercent}%</div>
          <div class="w-toggle-row">
            <span class="w-toggle-label">${settings.enabled ? dict.widgetProtected : dict.widgetPaused}</span>
            <label class="w-switch"><input id="wBatToggle" type="checkbox" ${settings.enabled ? 'checked' : ''} /><span class="w-slider"></span></label>
          </div>
        </div>
      </div>
      <div class="w-btn-row">
        <button class="w-glass-btn ${powerMode === 'high' ? 'active' : ''}" data-act="power_high">⚡ ${isAr ? 'أداء عالي' : 'High Perf'}</button>
        <button class="w-glass-btn ${powerMode === 'balanced' ? 'active' : ''}" data-act="power_balanced">⚖️ ${isAr ? 'أداء متزن' : 'Balanced'}</button>
      </div>
      <div class="w-metrics">
        <div class="w-metric">
          <div class="w-m-head"><span>CPU</span><span>${cpu}%</span></div>
          <div class="w-m-bar"><div class="w-m-fill ${cpu >= 80 ? 'hot' : ''}" style="width:${cpu}%"></div></div>
        </div>
        <div class="w-metric">
          <div class="w-m-head"><span>RAM</span><span>${ram}%</span></div>
          <div class="w-m-bar"><div class="w-m-fill ${ram >= 80 ? 'hot' : ''}" style="width:${ram}%"></div></div>
        </div>
      </div>
      <div class="w-prayer-box">
        <div class="w-prayer-head">
          <span class="w-prayer-name">🕌 ${pName} • ${prayer ? prayer.nextTimeFormatted : ''}</span>
          <span id="wLiveCountdown" class="w-prayer-time">${getCountdownStr(prayer)}</span>
        </div>
        <div class="w-prayer-track"><div class="w-prayer-fill" style="width:${prayer ? prayer.progressPct : 0}%"></div></div>
      </div>
    `;
  } else if (WIDGET_TYPE === 'battery') {
    root.innerHTML = `
      <div class="widget-body">
        ${batteryRingHtml(pct)}
        <div class="w-info">
          <div class="w-status">${statusText}</div>
          <div class="w-range">${settings.minPercent}% — ${settings.maxPercent}%</div>
          <div class="w-toggle-row">
            <span class="w-toggle-label">${settings.enabled ? dict.widgetProtected : dict.widgetPaused}</span>
            <label class="w-switch"><input id="wBatToggle" type="checkbox" ${settings.enabled ? 'checked' : ''} /><span class="w-slider"></span></label>
          </div>
        </div>
      </div>
      <div class="w-btn-row">
        <button class="w-glass-btn ${settings.enabled && settings.maxPercent === 80 ? 'active' : ''}" data-act="preset_80">🛡️ 50–80%</button>
        <button class="w-glass-btn ${!settings.enabled ? 'active' : ''}" data-act="preset_100">⚡ 100%</button>
      </div>
    `;
  } else if (WIDGET_TYPE === 'prayer') {
    const pName = prayer ? (isAr ? prayer.nextNameAr : prayer.nextNameEn) : '...';
    const sched = (prayer && prayer.todaySchedule) || [];
    root.innerHTML = `
      <div class="w-prayer-box" style="padding:9px 11px;">
        <div class="w-prayer-head">
          <span class="w-prayer-name" style="font-size:12.5px;">🕌 ${pName} (${prayer ? prayer.nextTimeFormatted : ''})</span>
          <span id="wLiveCountdown" class="w-prayer-time" style="font-size:13px;">${getCountdownStr(prayer)}</span>
        </div>
        <div class="w-prayer-track" style="height:8px;"><div class="w-prayer-fill" style="width:${prayer ? prayer.progressPct : 0}%"></div></div>
      </div>
      <div class="w-prayer-grid">
        ${sched.map((p) => `
          <div class="w-p-cell ${prayer && p.key === prayer.nextKey ? 'next' : ''}">
            <div style="font-weight:800;">${isAr ? p.nameAr : p.nameEn}</div>
            <div style="opacity:0.85;margin-top:2px;font-size:9px;direction:ltr;">${p.timeFormatted.replace(' AM', '').replace(' PM', '')}</div>
          </div>
        `).join('')}
      </div>
      <div style="font-size:10px;text-align:center;color:rgba(226,232,240,0.78);">📍 ${prayer ? (isAr ? prayer.cityNameAr : prayer.cityNameEn) : ''}</div>
    `;
  } else if (WIDGET_TYPE === 'perf') {
    root.innerHTML = `
      <div class="w-metrics">
        <div class="w-metric">
          <div class="w-m-head"><span>CPU</span><span>${cpu}%</span></div>
          <div class="w-m-bar"><div class="w-m-fill ${cpu >= 80 ? 'hot' : ''}" style="width:${cpu}%"></div></div>
        </div>
        <div class="w-metric">
          <div class="w-m-head"><span>RAM</span><span>${ram}%</span></div>
          <div class="w-m-bar"><div class="w-m-fill ${ram >= 80 ? 'hot' : ''}" style="width:${ram}%"></div></div>
        </div>
      </div>
      <div class="w-btn-grid-2">
        <button class="w-glass-btn ${powerMode === 'high' ? 'active' : ''}" data-act="power_high">⚡ ${isAr ? 'أداء عالي' : 'High Perf'}</button>
        <button class="w-glass-btn ${powerMode === 'balanced' ? 'active' : ''}" data-act="power_balanced">⚖️ ${isAr ? 'أداء متزن' : 'Balanced'}</button>
      </div>
      <button class="w-glass-btn" data-act="clear_ram">🧹 ${isAr ? 'تحرير الرامات الآن' : 'Boost RAM Now'}</button>
    `;
  } else if (WIDGET_TYPE === 'fan') {
    root.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:2px 4px;">
        <span style="font-size:12px;font-weight:700;">${isAr ? 'حرارة المعالج' : 'CPU Temp'}</span>
        <span style="font-size:18px;font-weight:800;color:#fde68a;">${temp}</span>
      </div>
      <div class="w-btn-grid-2">
        <button class="w-glass-btn ${fanMode === 'turbo' ? 'active' : ''}" data-act="fan_turbo">🔥 ${isAr ? 'تيربو' : 'Turbo'}</button>
        <button class="w-glass-btn ${fanMode === 'cool' ? 'active' : ''}" data-act="fan_cool">❄️ ${isAr ? 'تبريد سريع' : 'Cool'}</button>
        <button class="w-glass-btn ${fanMode === 'balanced' ? 'active' : ''}" data-act="fan_balanced">⚖️ ${isAr ? 'تلقائي' : 'Auto'}</button>
        <button class="w-glass-btn ${fanMode === 'quiet' ? 'active' : ''}" data-act="fan_quiet">🤫 ${isAr ? 'هادئ' : 'Quiet'}</button>
      </div>
    `;
  } else if (WIDGET_TYPE === 'network') {
    const src = (network && network.live && network.live.activeSource) || 'Offline';
    root.innerHTML = `
      <div class="w-status">📡 ${src}</div>
      <div style="font-size:12px;font-weight:800;color:#67e8f9;direction:ltr;text-align:center;">
        ↓ ${fmtSpeed(network && network.live && network.live.downBps)} &nbsp;•&nbsp; ↑ ${fmtSpeed(network && network.live && network.live.upBps)}
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11px;color:#cbd5e1;">
        <span>${isAr ? 'اليوم:' : 'Today:'} <strong>${fmtSize(network && network.todayTotal)}</strong></span>
        <span>${isAr ? 'الإجمالي:' : 'Total:'} <strong>${fmtSize(network && network.allTimeTotal)}</strong></span>
      </div>
      <div class="w-btn-row">
        <button class="w-glass-btn" data-act="flush_dns">🌐 Flush DNS</button>
        <button class="w-glass-btn" data-act="open_network">📊 ${isAr ? 'التفاصيل' : 'Details'}</button>
      </div>
    `;
  } else if (WIDGET_TYPE === 'cleaner') {
    root.innerHTML = `
      <div style="font-size:11.5px;color:#cbd5e1;text-align:center;">
        ${isAr ? 'تنظيف سريع للملفات المؤقتة والرامات بضغطة واحدة' : '1-Click Temp Junk & RAM Boost'}
      </div>
      <button class="w-glass-btn" data-act="quick_clean">🧹 ${isAr ? 'تنظيف الـ Temp الآن' : 'Clean Temp Now'}</button>
      <div class="w-btn-row">
        <button class="w-glass-btn" data-act="clear_ram">🚀 ${isAr ? 'تحرير الرامات' : 'Boost RAM'}</button>
        <button class="w-glass-btn" data-act="open_duplicates">🗂️ ${isAr ? 'المكررات' : 'Duplicates'}</button>
      </div>
    `;
  } else if (WIDGET_TYPE === 'clock') {
    const now = new Date();
    root.innerHTML = `
      <div id="wBigClock" class="w-big-clock">${now.toLocaleTimeString('en-US', { hour12: true })}</div>
      <div id="wSubDate" class="w-sub-date">${now.toLocaleDateString(isAr ? 'ar-EG' : 'en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</div>
      <div style="display:flex;justify-content:center;gap:8px;font-size:10.5px;color:#6ee7b7;font-weight:700;">
        <span>🔋 ${pct}%</span>
        <span>•</span>
        <span>CPU ${cpu}%</span>
        <span>•</span>
        <span>RAM ${ram}%</span>
      </div>
    `;
  } else if (WIDGET_TYPE === 'health') {
    root.innerHTML = `
      <div style="font-size:11.5px;color:#cbd5e1;text-align:center;">
        ${isAr ? 'أدوات الصيانة السريعة وإسطوانة الإصلاح' : 'Quick Health & Windows Rescue'}
      </div>
      <div class="w-btn-grid-2">
        <button class="w-glass-btn" data-act="open_health">🩺 ${isAr ? 'فحص شامل' : 'Health Scan'}</button>
        <button class="w-glass-btn" data-act="restart_explorer">🔄 Explorer</button>
      </div>
      <button class="w-glass-btn" data-act="open_disks">💿 ${isAr ? 'إسطوانة الإصلاح والهاردات' : 'Disks & Rescue CD'}</button>
    `;
  } else if (WIDGET_TYPE === 'disks') {
    const vols = (cachedDisks && cachedDisks.volumes) ? cachedDisks.volumes.filter((v) => v.rawLetter).slice(0, 3) : [];
    root.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:5px;">
        ${vols.length
          ? vols.map((v) => `
            <div class="w-metric">
              <div class="w-m-head"><span>${v.letter} ${v.label || ''}</span><span>${v.freeGB} GB free</span></div>
              <div class="w-m-bar"><div class="w-m-fill ${v.usedPct >= 85 ? 'hot' : ''}" style="width:${v.usedPct}%"></div></div>
            </div>
          `).join('')
          : `<div style="font-size:11px;text-align:center;color:#cbd5e1;">Loading drives...</div>`}
      </div>
      <button class="w-glass-btn" data-act="open_disks">💿 ${isAr ? 'إدارة الهاردات والـ USB' : 'Manage Disks & USB'}</button>
    `;
  }

  // Bind dynamic widget controls
  const batTgl = $('wBatToggle');
  if (batTgl) {
    batTgl.addEventListener('change', (e) => window.chargeGuard.toggleEnabled(e.target.checked));
  }

  root.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      btn.classList.add('active');
      if (act === 'power_high' || act === 'power_balanced' || act === 'clear_ram' || act === 'flush_dns') {
        await window.chargeGuard.runSpeedup(act);
      } else if (act === 'preset_80') {
        await window.chargeGuard.applyLimits({ enabled: true, minPercent: 50, maxPercent: 80 });
      } else if (act === 'preset_100') {
        await window.chargeGuard.toggleEnabled(false);
      } else if (act.startsWith('fan_')) {
        await window.chargeGuard.setFanMode(act.replace('fan_', ''));
      } else if (act === 'quick_clean') {
        await window.chargeGuard.cleanJunk(['user_temp', 'win_temp', 'recycle_bin']);
      } else if (act === 'restart_explorer') {
        await window.chargeGuard.runRescueTool('restart_explorer');
      } else if (act.startsWith('open_')) {
        window.chargeGuard.openMainWindow(act.replace('open_', ''));
      }
      setTimeout(() => {
        if (!act.startsWith('power_') && !act.startsWith('fan_') && !act.startsWith('preset_')) {
          btn.classList.remove('active');
        }
      }, 650);
    });
  });
}

setInterval(() => {
  if (lastState && lastState.prayer && $('wLiveCountdown')) {
    $('wLiveCountdown').textContent = getCountdownStr(lastState.prayer);
  }
  if (WIDGET_TYPE === 'clock' && $('wBigClock')) {
    $('wBigClock').textContent = new Date().toLocaleTimeString('en-US', { hour12: true });
  }
}, 1000);

if (WIDGET_TYPE === 'disks') {
  const refreshDisks = () => {
    window.chargeGuard.getDisks().then((d) => {
      cachedDisks = d;
      if (lastState) renderWidget(lastState);
    }).catch(() => {});
  };
  refreshDisks();
  setInterval(refreshDisks, 30000);
}

$('wPin').addEventListener('click', () => {
  window.chargeGuard.pinWidgetById(WIDGET_TYPE, !widgetPinned);
});

$('wOpen').addEventListener('click', () => {
  window.chargeGuard.openMainWindow();
});

$('wHide').addEventListener('click', () => {
  window.chargeGuard.toggleWidgetById(WIDGET_TYPE, false);
});

window.chargeGuard.onStateUpdate(renderWidget);
window.chargeGuard.getState().then(renderWidget);
