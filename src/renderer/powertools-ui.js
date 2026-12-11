// ChargeGuard PowerTools & Command Palette UI Controller
(function () {
  const byId = (id) => document.getElementById(id);
  let installedAppsCache = [];
  let caffeineOn = false;
  let gameModeOn = false;

  const COMMANDS = [
    { key: 'game', label: '🎮 وضع الألعاب والأداء الأقصى (Game Mode)', run: () => byId('btnGameMode').click() },
    { key: 'caffeine', label: '☕ منع السكون (Toggle Caffeine)', run: () => byId('btnCaffeine').click() },
    { key: 'turbo', label: '🔥 تشغيل المروحة تيربو (Turbo Fan)', run: () => window.chargeGuard.setFanMode('turbo').then(() => showToast('Fan Turbo Active!')) },
    { key: 'clean', label: '🧹 تنظيف ملفات الـ Temp الآن (Clean Temp)', run: () => window.chargeGuard.cleanJunk(['user_temp', 'win_temp', 'recycle_bin']).then((r) => showToast(`Freed ${r.freedMB || 0} MB`)) },
    { key: 'ram', label: '🚀 تحرير الرامات الآن (Boost RAM)', run: () => window.chargeGuard.runSpeedup('clear_ram').then(() => showToast('RAM Boosted!')) },
    { key: 'gpu', label: '🖥️ إعادة تشغيل كارت الشاشة (GPU Driver Reset)', run: () => window.chargeGuard.fixHardware('gpu_reset').then(() => showToast('GPU Driver Reset!')) },
    { key: 'report', label: '📄 تصدير تقرير حالة الجهاز (HTML Report)', run: () => window.chargeGuard.exportHealthReport().then(() => showToast('Health Report saved to Desktop!')) },
    { key: 'tab-dashboard', label: '🔋 الشحن والبطارية (Battery & Charge)', run: () => openTab('dashboard') },
    { key: 'tab-history', label: '📊 سجل البطارية (Battery History)', run: () => openTab('history') },
    { key: 'tab-health', label: '🩺 الفحص الشامل (1-Click Health)', run: () => openTab('health') },
    { key: 'tab-cleaner', label: '🚀 التنظيف والرامات (Cleaner & RAM)', run: () => openTab('cleaner') },
    { key: 'tab-duplicates', label: '🗂️ الملفات المكررة (Duplicate Finder)', run: () => openTab('duplicates') },
    { key: 'tab-network', label: '🌐 استهلاك الإنترنت (Data Usage)', run: () => openTab('network') },
    { key: 'tab-disks', label: '💿 الهاردات وإسطوانة الإصلاح (Disks & Rescue)', run: () => openTab('disks') },
    { key: 'tab-control', label: '⚡ التحكم السريع (Control Center)', run: () => openTab('control') },
    { key: 'tab-diagnostics', label: '🔍 التشخيص والأمان (BSOD & Defender)', run: () => openTab('diagnostics') },
    { key: 'tab-widgets', label: '✨ معرض الويدجيت (10 Liquid Glass Widgets)', run: () => openTab('widgets') }
  ];

  function openTab(tab) {
    const btn = document.querySelector(`.nav-item[data-tab="${tab}"]`);
    if (btn) btn.click();
  }

  function renderCmdList(query = '') {
    const q = query.trim().toLowerCase();
    const list = byId('cmdList');
    const items = COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q) || c.key.includes(q));
    list.innerHTML = items.map((c, i) => `<button class="cmd-item" data-cidx="${i}"><span>${c.label}</span></button>`).join('');
    list.querySelectorAll('.cmd-item').forEach((b) => {
      b.addEventListener('click', () => {
        closeCmdPalette();
        items[Number(b.dataset.cidx)].run();
      });
    });
  }

  function openCmdPalette() {
    const ov = byId('cmdOverlay');
    ov.classList.add('open');
    const inp = byId('cmdInput');
    inp.value = '';
    renderCmdList('');
    setTimeout(() => inp.focus(), 20);
  }

  function closeCmdPalette() {
    byId('cmdOverlay').classList.remove('open');
  }

  window.cgSyncPowerTools = (state) => {
    caffeineOn = Boolean(state.caffeineActive);
    const cafBtn = byId('btnCaffeine');
    if (cafBtn) cafBtn.classList.toggle('active', caffeineOn);

    gameModeOn = Boolean(state.settings && state.settings.gameMode);
    const gmBtn = byId('btnGameMode');
    if (gmBtn) {
      gmBtn.classList.toggle('active', gameModeOn);
      gmBtn.textContent = gameModeOn ? t('btnGameModeOn') : t('btnGameMode');
    }

    const statusEl = byId('powerTimerStatus');
    const cancelBtn = byId('btnTimerCancel');
    if (state.powerTimer && state.powerTimer.targetIso) {
      const minsLeft = Math.max(1, Math.ceil((new Date(state.powerTimer.targetIso).getTime() - Date.now()) / 60000));
      if (statusEl) statusEl.textContent = `${state.powerTimer.action} in ~${minsLeft}m`;
      if (cancelBtn) cancelBtn.style.display = 'inline-block';
    } else {
      if (statusEl) statusEl.textContent = '';
      if (cancelBtn) cancelBtn.style.display = 'none';
    }
  };

  async function loadStartup() {
    const list = byId('startupList');
    const items = await window.chargeGuard.getStartupApps();
    if (!items.length) {
      list.innerHTML = `<div style="padding:12px;color:var(--text-muted);font-size:12px;">No startup entries found.</div>`;
      return;
    }
    list.innerHTML = items.map((it, i) => `
      <div class="tl-item">
        <div style="min-width:0;">
          <div class="tl-title">${it.name}</div>
          <div class="tl-meta">${it.scope}</div>
        </div>
        <label class="switch">
          <input type="checkbox" class="startup-chk" data-idx="${i}" ${it.enabled ? 'checked' : ''} />
          <span class="slider-toggle"></span>
        </label>
      </div>
    `).join('');
    list.querySelectorAll('.startup-chk').forEach((chk) => {
      chk.addEventListener('change', async () => {
        const it = items[Number(chk.dataset.idx)];
        const r = await window.chargeGuard.toggleStartupApp({ name: it.name, scope: it.scope, enable: chk.checked });
        showToast(r && r.ok ? `${it.name}: ${chk.checked ? 'Enabled' : 'Disabled'}` : (r && r.error) || 'Failed', !(r && r.ok));
      });
    });
  }

  async function loadServices() {
    const list = byId('servicesList');
    const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
    const items = await window.chargeGuard.getSmartServices();
    list.innerHTML = items.map((s) => {
      const running = s.status === 'Running';
      return `
        <div class="tl-item ${running ? 'good' : ''}">
          <div style="min-width:0;">
            <div class="tl-title">${s.name} <span style="font-size:10.5px;color:var(--text-muted);">(${s.status})</span></div>
            <div class="tl-meta">${isAr ? s.ar : s.en}</div>
          </div>
          <button class="${running ? 'danger-btn' : 'fix-one-btn'} svc-btn" data-name="${s.name}" data-start="${running ? '0' : '1'}">${running ? 'Stop' : 'Start'}</button>
        </div>
      `;
    }).join('');
    list.querySelectorAll('.svc-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        const r = await window.chargeGuard.toggleService(b.dataset.name, b.dataset.start === '1');
        showToast(r && r.ok ? `${b.dataset.name} updated!` : (r && r.error) || 'Failed', !(r && r.ok));
        loadServices();
      });
    });
  }

  async function loadBsod() {
    const list = byId('bsodList');
    const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
    list.innerHTML = `<div style="padding:10px;color:var(--text-muted);font-size:12px;">Analyzing Windows Minidumps & Kernel-Power events...</div>`;
    const res = await window.chargeGuard.analyzeCrashes();
    if (!res.events || !res.events.length) {
      list.innerHTML = `<div class="tl-item good"><div class="tl-left"><div class="tl-icon">✅</div><div class="tl-title">No BSOD or unexpected crashes in the last 30 days!</div></div></div>`;
      return;
    }
    list.innerHTML = res.events.map((e) => `
      <div class="tl-item danger">
        <div class="tl-left">
          <div class="tl-icon">🚨</div>
          <div>
            <div class="tl-title">${e.code} — ${e.name}</div>
            <div class="tl-meta">${isAr ? e.ar : e.en}</div>
          </div>
        </div>
        <div class="tl-right"><div class="tl-time">${e.time}</div></div>
      </div>
    `).join('');
  }

  function renderUninstList(filter = '') {
    const q = filter.trim().toLowerCase();
    const list = byId('uninstList');
    const filtered = installedAppsCache.filter((a) => !q || a.name.toLowerCase().includes(q));
    list.innerHTML = filtered.slice(0, 50).map((a, idx) => `
      <div class="tl-item">
        <div style="min-width:0;">
          <div class="tl-title">${a.name}</div>
          <div class="tl-meta">${a.publisher || ''} ${a.version ? '• v' + a.version : ''}</div>
        </div>
        <button class="danger-btn uninst-btn" data-idx="${idx}">Uninstall</button>
      </div>
    `).join('') || `<div style="padding:10px;color:var(--text-muted);font-size:12px;">No apps matched.</div>`;

    list.querySelectorAll('.uninst-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        const app = filtered[Number(b.dataset.idx)];
        if (!app) return;
        const r = await window.chargeGuard.uninstallApp(app.uninstallString);
        showToast(r && r.ok ? `Launched uninstaller for ${app.name}` : (r && r.error) || 'Failed', !(r && r.ok));
      });
    });
  }

  function bindPowerTools() {
    // Ctrl+K Command Palette
    byId('btnCmdPalette').addEventListener('click', openCmdPalette);
    byId('cmdOverlay').addEventListener('click', (e) => {
      if (e.target === byId('cmdOverlay')) closeCmdPalette();
    });
    byId('cmdInput').addEventListener('input', (e) => renderCmdList(e.target.value));
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCmdPalette();
      } else if (e.key === 'Escape') {
        closeCmdPalette();
      }
    });

    // Control Center
    byId('btnGameMode').addEventListener('click', async () => {
      const b = byId('btnGameMode');
      b.disabled = true;
      const r = await window.chargeGuard.activateGameMode(!gameModeOn);
      b.disabled = false;
      const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
      if (r && r.ok) {
        showToast(r.gameMode
          ? (isAr ? '🎮 تم تفعيل وضع الألعاب (أداء عالي + مروحة تيربو + رامات)!' : '🎮 Game Mode ON!')
          : (isAr ? '⚖️ تم إيقاف وضع الألعاب والعودة للوضع المتوازن!' : '⚖️ Game Mode OFF — Restored Balanced!'));
      } else {
        showToast('Failed', true);
      }
    });
    byId('btnCaffeine').addEventListener('click', async () => {
      await window.chargeGuard.toggleCaffeine(!caffeineOn);
      showToast(!caffeineOn ? '☕ Caffeine ON — PC will stay awake' : 'Caffeine OFF');
    });
    byId('btnNightLight').addEventListener('click', () => {
      window.chargeGuard.openWindowsSettings('ms-settings:nightlight');
    });
    byId('btnExportReport').addEventListener('click', async () => {
      const r = await window.chargeGuard.exportHealthReport();
      showToast(r && r.ok ? 'Health Report exported to Desktop!' : 'Export failed', !(r && r.ok));
    });

    byId('brightnessSlider').addEventListener('input', (e) => {
      byId('brightnessVal').textContent = `${e.target.value}%`;
    });
    byId('brightnessSlider').addEventListener('change', (e) => {
      window.chargeGuard.setBrightness(Number(e.target.value));
    });

    byId('btnTimerSleep').addEventListener('click', async () => {
      const mins = Number(byId('timerMins').value) || 30;
      await window.chargeGuard.setPowerTimer('sleep', mins);
      showToast(`Sleep timer set for ${mins} minutes.`);
    });
    byId('btnTimerShutdown').addEventListener('click', async () => {
      const mins = Number(byId('timerMins').value) || 30;
      await window.chargeGuard.setPowerTimer('shutdown', mins);
      showToast(`Shutdown timer set for ${mins} minutes.`);
    });
    byId('btnTimerCancel').addEventListener('click', async () => {
      await window.chargeGuard.cancelPowerTimer();
      showToast('Timer cancelled.');
    });

    byId('btnPingTest').addEventListener('click', async () => {
      const b = byId('btnPingTest');
      b.disabled = true;
      byId('pingResultBox').textContent = 'Testing Ping & Download Speed...';
      const r = await window.chargeGuard.runPingTest();
      b.disabled = false;
      if (r && r.ok) {
        byId('pingResultBox').textContent = `Cloudflare (1.1.1.1): ${r.cloudflareMs ?? '--'} ms • Google (8.8.8.8): ${r.googleMs ?? '--'} ms • Speed: ${r.downloadMbps ?? '--'} Mbps`;
      } else {
        byId('pingResultBox').textContent = (r && r.error) || 'Test failed';
      }
    });

    document.querySelectorAll('.dns-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        const r = await window.chargeGuard.setDnsPreset(b.dataset.dns);
        b.disabled = false;
        showToast(r && r.ok ? `DNS switched to ${b.dataset.dns}` : (r && r.error) || 'Failed', !(r && r.ok));
      });
    });

    byId('btnInspectDrain').addEventListener('click', async () => {
      const r = await window.chargeGuard.inspectBatteryDrain();
      byId('drainConsole').textContent = (r && r.output) || 'Done.';
    });

    byId('btnLoadStartup').addEventListener('click', loadStartup);
    byId('btnLoadServices').addEventListener('click', loadServices);

    // Diagnostics & Security
    document.querySelectorAll('.hwfix-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        const r = await window.chargeGuard.fixHardware(b.dataset.hw);
        b.disabled = false;
        showToast(r && r.ok ? (r.output || 'Done!') : (r && r.error) || 'Failed', !(r && r.ok));
      });
    });

    byId('btnAnalyzeBsod').addEventListener('click', loadBsod);
    byId('btnDefUpdate').addEventListener('click', async () => {
      const b = byId('btnDefUpdate');
      b.disabled = true;
      byId('defenderConsole').textContent = 'Updating Windows Defender definitions...';
      const r = await window.chargeGuard.runDefender('update');
      b.disabled = false;
      byId('defenderConsole').textContent = (r && r.output) || (r && r.error) || 'Done.';
      showToast(r && r.ok ? 'Defender definitions updated!' : 'Failed', !(r && r.ok));
    });
    byId('btnDefScan').addEventListener('click', async () => {
      const b = byId('btnDefScan');
      b.disabled = true;
      byId('defenderConsole').textContent = 'Running Windows Defender Quick Scan in background...';
      const r = await window.chargeGuard.runDefender('quick_scan');
      b.disabled = false;
      byId('defenderConsole').textContent = (r && r.output) || (r && r.error) || 'Done.';
      showToast(r && r.ok ? 'Quick Scan finished!' : 'Scan failed', !(r && r.ok));
    });

    byId('btnLoadApps').addEventListener('click', async () => {
      installedAppsCache = await window.chargeGuard.listInstalledApps();
      renderUninstList(byId('uninstSearch').value);
    });
    byId('uninstSearch').addEventListener('input', (e) => renderUninstList(e.target.value));

    // Backup & Restore
    byId('btnBackupSettings').addEventListener('click', async () => {
      const r = await window.chargeGuard.backupSettings();
      if (r && r.ok) showToast('Settings exported successfully!');
    });
    byId('btnRestoreSettings').addEventListener('click', async () => {
      const r = await window.chargeGuard.restoreSettings();
      if (r && r.ok) showToast('Settings restored successfully!');
    });

    // Auto-load lightweight data when switching to new tabs
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        if (tab === 'control') {
          window.chargeGuard.getBrightness().then((v) => {
            if (v != null) {
              byId('brightnessSlider').value = v;
              byId('brightnessVal').textContent = `${v}%`;
            }
          });
          if (!byId('startupList').children.length) loadStartup();
          if (!byId('servicesList').children.length) loadServices();
        } else if (tab === 'diagnostics') {
          if (!byId('bsodList').children.length) loadBsod();
        }
      });
    });
  }

  bindPowerTools();
})();
