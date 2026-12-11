let appState = null;
let draftMin = 50;
let draftMax = 80;
let userEditingSliders = false;
let toastTimer = null;
let historyCache = { points: [], appEvents: [], windowsEvents: [] };
let historyFilter = 'all';

const $ = (id) => document.getElementById(id);

function t(key) {
  const lang = (appState && appState.settings && appState.settings.language) || 'ar';
  return (window.CG_I18N[lang] && window.CG_I18N[lang][key]) || window.CG_I18N.en[key] || key;
}

function showToast(msg, isError = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}

function applyTranslations() {
  const lang = (appState && appState.settings && appState.settings.language) || 'ar';
  const dict = window.CG_I18N[lang] || window.CG_I18N.ar;
  document.documentElement.lang = lang;
  document.documentElement.dir = dict.dir;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) el.textContent = dict[key];
  });
}

function getConstraints() {
  const comp = appState && appState.compatibility;
  if (comp && comp.canHardwareControl && comp.constraints) {
    return comp.constraints;
  }
  return { minStart: 15, maxStart: 95, minStop: 25, maxStop: 100, minGap: 5 };
}

function clampDraftLimits(changed) {
  const c = getConstraints();
  draftMin = Math.max(c.minStart, Math.min(c.maxStart, draftMin));
  draftMax = Math.max(c.minStop, Math.min(c.maxStop, draftMax));

  if (draftMax - draftMin < c.minGap) {
    if (changed === 'min') {
      draftMax = Math.min(c.maxStop, draftMin + c.minGap);
      if (draftMax - draftMin < c.minGap) draftMin = draftMax - c.minGap;
    } else {
      draftMin = Math.max(c.minStart, draftMax - c.minGap);
      if (draftMax - draftMin < c.minGap) draftMax = draftMin + c.minGap;
    }
  }

  $('minSlider').min = c.minStart;
  $('minSlider').max = c.maxStart;
  $('maxSlider').min = c.minStop;
  $('maxSlider').max = c.maxStop;

  $('minSlider').value = draftMin;
  $('maxSlider').value = draftMax;
  $('minVal').textContent = `${draftMin}%`;
  $('maxVal').textContent = `${draftMax}%`;
  $('rangeSummary').textContent = `${draftMin}% — ${draftMax}%`;

  const fill = $('rangeFill');
  fill.style.left = `${draftMin}%`;
  fill.style.width = `${Math.max(2, draftMax - draftMin)}%`;
}

function renderState(state) {
  appState = state;
  const { settings, battery, compatibility, appVersion, updateState } = state;

  applyTranslations();

  if (!userEditingSliders) {
    draftMin = settings.minPercent;
    draftMax = settings.maxPercent;
  }
  clampDraftLimits();

  // Header & Sidebar
  const hwActive = compatibility && compatibility.canHardwareControl;
  const pill = $('headerModePill');
  pill.textContent = hwActive ? t('modeHardware') : t('modeAlert');
  pill.classList.toggle('alert', !hwActive);

  $('btnToggleWidget').classList.toggle('active', Boolean(settings.showWidget));
  $('sidebarVersion').textContent = `v${appVersion || '1.0.0'}`;
  $('sidebarDevice').textContent = compatibility
    ? `${compatibility.manufacturer} ${compatibility.model}`.trim()
    : '...';

  // Gauge
  const pct = battery && battery.hasBattery ? Math.max(0, Math.min(100, battery.percent)) : 0;
  const circumference = 2 * Math.PI * 84; // 527.79
  const offset = circumference * (1 - pct / 100);
  $('gaugeRing').style.strokeDashoffset = offset.toFixed(2);
  $('gaugePct').textContent = battery && battery.hasBattery ? `${pct}%` : '--%';

  let statusText = t('statusNoBattery');
  let icon = '🔋';
  if (battery && battery.hasBattery) {
    if (battery.isCharging) {
      statusText = t('statusCharging');
      icon = '⚡';
    } else if (battery.isPluggedIn) {
      statusText = pct >= 99 ? t('statusFull') : t('statusBypass');
      icon = '🛡️';
    } else {
      statusText = t('statusDischarging');
      icon = '🔋';
    }
  }
  $('gaugeIcon').textContent = icon;
  $('gaugeSub').textContent = statusText;

  $('statHealth').textContent =
    battery && battery.healthPercent != null ? `${battery.healthPercent}%` : '--';
  $('statRate').textContent =
    battery && battery.rateMw != null ? `${(battery.rateMw / 1000).toFixed(1)} W` : '--';
  $('statVoltage').textContent =
    battery && battery.voltageMv != null ? `${(battery.voltageMv / 1000).toFixed(2)} V` : '--';
  $('statMode').textContent = hwActive ? 'BIOS' : 'Alert';

  // Master Card
  $('masterToggle').checked = Boolean(settings.enabled);
  $('masterCard').classList.toggle('paused', !settings.enabled);
  $('masterSub').textContent = settings.enabled ? t('masterActive') : t('masterPaused');

  // Dell constraint note & Dashboard hardware driver banner
  $('dellNote').style.display =
    compatibility && compatibility.brand === 'dell' ? 'block' : 'none';
  $('dashDriverBanner').style.display =
    compatibility && compatibility.brand === 'dell' && compatibility.status === 'needs_driver'
      ? 'block'
      : 'none';

  // Compatibility Tab
  if (compatibility) {
    const banner = $('verdictBanner');
    banner.className = `verdict-banner ${compatibility.status}`;

    if (compatibility.status === 'full') {
      $('verdictTitle').textContent = `✅ ${t('verdictFullTitle')}`;
      $('verdictDesc').textContent = t('verdictFullDesc');
      $('verdictActionWrap').style.display = 'none';
    } else if (compatibility.status === 'needs_driver') {
      $('verdictTitle').textContent = `⚠️ ${t('verdictNeedsTitle')}`;
      $('verdictDesc').textContent =
        compatibility.brand === 'dell'
          ? t('verdictNeedsDescDell')
          : t('verdictNeedsDescOther');
      $('verdictActionWrap').style.display = compatibility.setupUrl ? 'flex' : 'none';
      $('btnAutoInstallDriver').style.display = compatibility.brand === 'dell' ? 'inline-block' : 'none';
    } else {
      $('verdictTitle').textContent = `ℹ️ ${t('verdictAlertTitle')}`;
      $('verdictDesc').textContent = t('verdictAlertDesc');
      $('verdictActionWrap').style.display = 'none';
    }

    $('specMfg').textContent = compatibility.manufacturer || '--';
    $('specModel').textContent = compatibility.model || '--';
    $('specBios').textContent = compatibility.biosVersion || '--';
    $('specBattery').textContent =
      battery && battery.hasBattery
        ? `${t('yes')} (${battery.healthPercent != null ? battery.healthPercent + '% Health' : battery.percent + '%'})`
        : t('no');
    $('specBackend').textContent = compatibility.backend || 'alert-only';
    $('specBiosCfg').textContent =
      compatibility.currentBiosChargeCfg || t('notDetected');
  }

  // Settings Tab
  $('setShowWidget').checked = Boolean(settings.showWidget);
  $('setAlwaysOnTop').checked = Boolean(settings.widgetAlwaysOnTop);
  $('setOpacity').value = Math.round((settings.widgetOpacity || 0.95) * 100);
  if ($('setPrayerCity')) $('setPrayerCity').value = settings.prayerCity || 'cairo';
  $('setStartup').checked = Boolean(settings.launchAtStartup);
  $('setTray').checked = Boolean(settings.minimizeToTray);
  $('setNotif').checked = Boolean(settings.notificationsEnabled);
  if ($('setTheme')) $('setTheme').value = settings.theme || 'emerald';
  if ($('setPrayerAlert')) $('setPrayerAlert').checked = Boolean(settings.prayerAlertEnabled);
  if ($('setTempAlert')) $('setTempAlert').checked = Boolean(settings.highTempAlertEnabled);

  document.body.classList.remove('theme-blue', 'theme-amber', 'theme-purple');
  if (settings.theme && settings.theme !== 'emerald') {
    document.body.classList.add(`theme-${settings.theme}`);
  }
  if (typeof window.cgSyncPowerTools === 'function') {
    window.cgSyncPowerTools(state);
  }

  // Sync temperature & network live views if present
  if (state.telemetry && $('cleanerTempBadge')) {
    $('cleanerTempBadge').textContent = state.telemetry.tempC != null ? `🌡️ ${state.telemetry.tempC}°C` : '🌡️ --°C';
  }
  if (typeof window.cgRenderNetwork === 'function' && state.network) {
    window.cgRenderNetwork(state.network);
  }
  // Sync opacity slider in Widgets Hub & gallery state
  if ($('hubOpacitySlider')) {
    const opPct = Math.round((settings.widgetOpacity || 0.94) * 100);
    $('hubOpacitySlider').value = opPct;
    $('hubOpacityVal').textContent = `${opPct}%`;
  }
  if (typeof window.cgRenderWidgetsHub === 'function') {
    window.cgRenderWidgetsHub(settings);
  }
  if (settings.fanMode) {
    document.querySelectorAll('.fan-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.fan === settings.fanMode);
    });
  }

  // Updates
  $('updateCurVer').textContent = `v${appVersion || '1.0.0'}`;
  const up = updateState || { status: 'idle' };
  let upText = t('updateIdle');
  if (up.status === 'checking') upText = t('updateChecking');
  else if (up.status === 'available') upText = `${t('updateAvailable')} (v${up.availableVersion || ''})`;
  else if (up.status === 'not-available') upText = t('updateNotAvailable');
  else if (up.status === 'downloading') upText = `${t('updateDownloading')}${up.progress || 0}%`;
  else if (up.status === 'downloaded') upText = t('updateDownloaded');
  else if (up.status === 'dev') upText = t('updateDev');
  else if (up.status === 'error') upText = `${t('updateError')}${up.message || ''}`;

  $('updateStatusText').textContent = upText;
  $('btnInstallUpdate').style.display = up.status === 'downloaded' ? 'inline-block' : 'none';
}

function bindEvents() {
  // Tabs
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.getAttribute('data-tab');
      $(`tab-${tab}`).classList.add('active');
      if (tab === 'history') {
        loadHistory();
      }
    });
  });

  // History actions
  $('btnRefreshHistory').addEventListener('click', () => loadHistory());
  $('btnClearHistory').addEventListener('click', async () => {
    await window.chargeGuard.clearHistory();
    await loadHistory();
  });
  document.querySelectorAll('[data-hfilter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-hfilter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      historyFilter = btn.getAttribute('data-hfilter');
      renderHistory();
    });
  });

  // Titlebar
  $('btnMin').addEventListener('click', () => window.chargeGuard.windowAction('minimize'));
  $('btnClose').addEventListener('click', () => window.chargeGuard.windowAction('close'));
  $('btnToggleLang').addEventListener('click', async () => {
    const next = appState.settings.language === 'ar' ? 'en' : 'ar';
    await window.chargeGuard.updateSettings({ language: next });
  });
  $('btnToggleWidget').addEventListener('click', async () => {
    await window.chargeGuard.toggleWidget(!appState.settings.showWidget);
  });

  // Master toggle
  $('masterToggle').addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    const { result } = await window.chargeGuard.toggleEnabled(enabled);
    if (result && !result.ok) {
      showToast(`${t('appliedError')}${result.error || ''}`, true);
    } else {
      showToast(result && result.mode === 'hardware' ? t('appliedSuccessHw') : t('appliedSuccessAlert'));
    }
  });

  // Sliders & Steppers
  $('minSlider').addEventListener('input', (e) => {
    userEditingSliders = true;
    draftMin = Number(e.target.value);
    clampDraftLimits('min');
  });
  $('maxSlider').addEventListener('input', (e) => {
    userEditingSliders = true;
    draftMax = Number(e.target.value);
    clampDraftLimits('max');
  });
  $('minDec').addEventListener('click', () => {
    userEditingSliders = true;
    draftMin -= 5;
    clampDraftLimits('min');
  });
  $('minInc').addEventListener('click', () => {
    userEditingSliders = true;
    draftMin += 5;
    clampDraftLimits('min');
  });
  $('maxDec').addEventListener('click', () => {
    userEditingSliders = true;
    draftMax -= 5;
    clampDraftLimits('max');
  });
  $('maxInc').addEventListener('click', () => {
    userEditingSliders = true;
    draftMax += 5;
    clampDraftLimits('max');
  });

  // Presets
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.getAttribute('data-full') === 'true') {
        userEditingSliders = false;
        const { result } = await window.chargeGuard.toggleEnabled(false);
        if (result && !result.ok) showToast(`${t('appliedError')}${result.error || ''}`, true);
        else showToast(t('masterPaused'));
        return;
      }
      userEditingSliders = true;
      draftMin = Number(btn.getAttribute('data-min'));
      draftMax = Number(btn.getAttribute('data-max'));
      clampDraftLimits();
    });
  });

  // Apply button
  $('btnApplyLimits').addEventListener('click', async () => {
    const btn = $('btnApplyLimits');
    btn.disabled = true;
    btn.textContent = t('applyingBtn');
    try {
      const { result } = await window.chargeGuard.applyLimits({
        enabled: true,
        minPercent: draftMin,
        maxPercent: draftMax
      });
      userEditingSliders = false;
      if (result && !result.ok) {
        showToast(`${t('appliedError')}${result.error || ''}`, true);
      } else {
        showToast(result && result.mode === 'hardware' ? t('appliedSuccessHw') : t('appliedSuccessAlert'));
      }
    } finally {
      btn.disabled = false;
      btn.textContent = t('applyBtn');
    }
  });

  // Compatibility actions
  $('btnRescan').addEventListener('click', async () => {
    const btn = $('btnRescan');
    btn.disabled = true;
    btn.textContent = t('scanningBtn');
    try {
      await window.chargeGuard.rescanCompatibility();
    } finally {
      btn.disabled = false;
      btn.textContent = t('rescanBtn');
    }
  });

  $('btnDownloadDriver').addEventListener('click', () => {
    if (appState && appState.compatibility && appState.compatibility.setupUrl) {
      window.chargeGuard.openExternal(appState.compatibility.setupUrl);
    }
  });

  const handleAutoInstallDell = async () => {
    const b1 = $('btnDashAutoInstall');
    const b2 = $('btnAutoInstallDriver');
    [b1, b2].forEach((b) => {
      if (b) {
        b.disabled = true;
        b.textContent = t('installingDriverBtn');
      }
    });
    try {
      const { result } = await window.chargeGuard.installDellDriver();
      if (result && result.ok) {
        showToast(t('driverInstalledOk'));
      } else {
        showToast(`${t('driverInstallFail')}${(result && result.error) || ''}`, true);
      }
    } finally {
      [b1, b2].forEach((b) => {
        if (b) {
          b.disabled = false;
          b.textContent = t('autoInstallDriverBtn');
        }
      });
    }
  };

  $('btnDashAutoInstall').addEventListener('click', handleAutoInstallDell);
  $('btnAutoInstallDriver').addEventListener('click', handleAutoInstallDell);

  // Settings
  $('setShowWidget').addEventListener('change', (e) =>
    window.chargeGuard.toggleWidget(e.target.checked)
  );
  $('setAlwaysOnTop').addEventListener('change', (e) =>
    window.chargeGuard.updateSettings({ widgetAlwaysOnTop: e.target.checked })
  );
  $('setOpacity').addEventListener('input', (e) =>
    window.chargeGuard.updateSettings({ widgetOpacity: Number(e.target.value) / 100 })
  );
  if ($('setPrayerCity')) {
    $('setPrayerCity').addEventListener('change', (e) =>
      window.chargeGuard.updateSettings({ prayerCity: e.target.value })
    );
  }
  $('setStartup').addEventListener('change', (e) =>
    window.chargeGuard.updateSettings({ launchAtStartup: e.target.checked })
  );
  $('setTray').addEventListener('change', (e) =>
    window.chargeGuard.updateSettings({ minimizeToTray: e.target.checked })
  );
  $('setNotif').addEventListener('change', (e) =>
    window.chargeGuard.updateSettings({ notificationsEnabled: e.target.checked })
  );
  if ($('setTheme')) {
    $('setTheme').addEventListener('change', (e) =>
      window.chargeGuard.updateSettings({ theme: e.target.value })
    );
  }
  if ($('setPrayerAlert')) {
    $('setPrayerAlert').addEventListener('change', (e) =>
      window.chargeGuard.updateSettings({ prayerAlertEnabled: e.target.checked })
    );
  }
  if ($('setTempAlert')) {
    $('setTempAlert').addEventListener('change', (e) =>
      window.chargeGuard.updateSettings({ highTempAlertEnabled: e.target.checked })
    );
  }

  // Updates
  $('btnCheckUpdates').addEventListener('click', () => window.chargeGuard.checkForUpdates());
  $('btnInstallUpdate').addEventListener('click', () => window.chargeGuard.installUpdate());
}

async function loadHistory() {
  try {
    historyCache = await window.chargeGuard.getHistory(48);
    renderHistory();
  } catch (err) {
    console.error('Failed to load history:', err);
  }
}

function renderHistoryChart(points) {
  const box = $('historyChartBox');
  if (!points || points.length < 2) {
    box.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">${t('historyChartEmpty')}</span>`;
    return;
  }

  const W = 620;
  const H = 140;
  const padX = 14;
  const padY = 16;
  const minT = points[0].t;
  const maxT = Math.max(points[points.length - 1].t, minT + 1000);

  const coords = points.map((pt) => {
    const x = padX + ((pt.t - minT) / (maxT - minT)) * (W - padX * 2);
    const y = H - padY - (Math.max(0, Math.min(100, pt.p)) / 100) * (H - padY * 2);
    return [x, y];
  });

  const linePath = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1][0].toFixed(1)},${H - padY} L${coords[0][0].toFixed(1)},${H - padY} Z`;

  box.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="histArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.38" />
          <stop offset="100%" stop-color="#06b6d4" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <line x1="${padX}" y1="${padY}" x2="${W - padX}" y2="${padY}" stroke="rgba(255,255,255,0.06)" />
      <line x1="${padX}" y1="${H / 2}" x2="${W - padX}" y2="${H / 2}" stroke="rgba(255,255,255,0.06)" />
      <line x1="${padX}" y1="${H - padY}" x2="${W - padX}" y2="${H - padY}" stroke="rgba(255,255,255,0.06)" />
      <path d="${areaPath}" fill="url(#histArea)" />
      <path d="${linePath}" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  `;
}

function getEventMeta(ev) {
  const map = {
    win_ac_connected: { icon: '🔌', cls: 'good' },
    win_ac_disconnected: { icon: '🔋', cls: 'warn' },
    win_unexpected_shutdown: { icon: '🚨', cls: 'danger' },
    win_sleep: { icon: '🌙', cls: '' },
    win_wake: { icon: '☀️', cls: '' },
    win_shutdown: { icon: '⏻', cls: '' },
    ac_connected: { icon: '🔌', cls: 'good' },
    ac_disconnected: { icon: '🔋', cls: 'warn' },
    charging_started: { icon: '⚡', cls: 'good' },
    charging_paused: { icon: '🛡️', cls: 'good' },
    sudden_drop: { icon: '📉', cls: 'danger' },
    limit_applied: { icon: '⚙️', cls: '' },
    limit_enabled: { icon: '🛡️', cls: 'good' },
    limit_disabled: { icon: '⏸️', cls: '' },
    monitor_started: { icon: '👁️', cls: '' }
  };
  return map[ev.type] || { icon: '•', cls: '' };
}

function formatEventTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString(appState && appState.settings.language === 'ar' ? 'ar-EG' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch (_) {
    return iso || '';
  }
}

function renderHistory() {
  renderHistoryChart(historyCache.points || []);

  let merged = [];
  if (historyFilter === 'all' || historyFilter === 'windows') {
    merged = merged.concat(historyCache.windowsEvents || []);
  }
  if (historyFilter === 'all' || historyFilter === 'app') {
    merged = merged.concat(historyCache.appEvents || []);
  }

  merged.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());

  const list = $('timelineList');
  if (!merged.length) {
    list.innerHTML = `<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:12.5px;">${t('historyEmpty')}</div>`;
    return;
  }

  list.innerHTML = merged.slice(0, 100).map((ev) => {
    const { icon, cls } = getEventMeta(ev);
    const title = t(`ev_${ev.type}`) || ev.type;
    let sub = ev.detail || '';
    if (ev.type === 'sudden_drop' && ev.fromPercent != null) {
      sub = `${ev.fromPercent}% → ${ev.percent}% (-${ev.drop}%)`;
    } else if ((ev.type === 'limit_applied' || ev.type === 'limit_enabled') && ev.minPercent != null) {
      sub = `${ev.minPercent}% — ${ev.maxPercent}% (${ev.mode || ''})`;
    }
    const pctStr = ev.percent != null ? `${ev.percent}%` : '';
    return `
      <div class="tl-item ${cls}">
        <div class="tl-left">
          <div class="tl-icon">${icon}</div>
          <div>
            <div class="tl-title">${title}</div>
            ${sub ? `<div class="tl-meta">${sub}</div>` : ''}
          </div>
        </div>
        <div class="tl-right">
          ${pctStr ? `<div class="tl-pct">${pctStr}</div>` : ''}
          <div class="tl-time">${formatEventTime(ev.time)}</div>
        </div>
      </div>
    `;
  }).join('');
}

async function init() {
  bindEvents();
  window.chargeGuard.onStateUpdate(renderState);
  if (window.chargeGuard.onSwitchTab) {
    window.chargeGuard.onSwitchTab((tab) => {
      const btn = document.querySelector(`.nav-item[data-tab="${tab}"]`);
      if (btn) btn.click();
    });
  }
  const initial = await window.chargeGuard.getState();
  renderState(initial);
}

init();
