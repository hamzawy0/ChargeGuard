// ChargeGuard PC Maintenance & Care UI controller
(function () {
  const byId = (id) => document.getElementById(id);

  let lastHealthData = null;
  let activeBgTasks = 0;
  let taskSeq = 0;
  const bgTasksList = []; // { id, label, status: 'running'|'done', startedAt }

  function renderTasksDropdown() {
    const pill = byId('bgTaskPill');
    const list = byId('tasksDropdownList');
    const running = bgTasksList.filter((x) => x.status === 'running');
    activeBgTasks = running.length;

    if (pill) {
      if (bgTasksList.length > 0) {
        const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
        pill.style.display = 'inline-block';
        pill.textContent = running.length > 0
          ? (isAr ? `⏳ ${running.length} عملية شغالة ▾` : `⏳ ${running.length} Running ▾`)
          : (isAr ? `✅ سجل العمليات (${bgTasksList.length}) ▾` : `✅ Tasks (${bgTasksList.length}) ▾`);
      } else {
        pill.style.display = 'none';
      }
    }

    if (list) {
      if (!bgTasksList.length) {
        list.innerHTML = `<div style="padding:12px;text-align:center;color:var(--text-muted);font-size:12px;">${t('tasksDropdownEmpty')}</div>`;
      } else {
        list.innerHTML = bgTasksList.slice(0, 15).map((tk) => {
          const sec = Math.max(1, Math.round(((tk.endedAt || Date.now()) - tk.startedAt) / 1000));
          return `
            <div class="tl-item ${tk.status === 'running' ? 'warn' : 'good'}" style="padding:8px 10px;">
              <div class="tl-left">
                <div class="tl-icon">${tk.status === 'running' ? '⏳' : '✅'}</div>
                <div>
                  <div class="tl-title" style="font-size:12px;">${tk.label}</div>
                  <div class="tl-meta">${tk.status === 'running' ? `Running (${sec}s)` : `Done (${sec}s)`}</div>
                </div>
              </div>
            </div>
          `;
        }).join('');
      }
    }
  }

  function setBgTask(delta, label = '') {
    if (delta > 0) {
      bgTasksList.unshift({
        id: ++taskSeq,
        label: label || 'Background Task',
        status: 'running',
        startedAt: Date.now(),
        endedAt: null
      });
      if (bgTasksList.length > 20) bgTasksList.length = 20;
    } else {
      const target = bgTasksList.find((x) => x.status === 'running');
      if (target) {
        target.status = 'done';
        target.endedAt = Date.now();
      }
    }
    renderTasksDropdown();
  }

  setInterval(() => {
    if (activeBgTasks > 0 && byId('tasksDropdown') && byId('tasksDropdown').classList.contains('open')) {
      renderTasksDropdown();
    }
  }, 1000);

  // 10 LIQUID GLASS WIDGETS CATALOG
  const WIDGET_CATALOG = [
    { id: 'smart', icon: '🔋', ar: 'الويدجيت الشاملة الذكية', en: 'All-in-One Smart Hub', descAr: 'البطارية + أداء عالي/متزن + CPU/RAM/حرارة + ميعاد الصلاة', descEn: 'Battery + High/Balanced Perf + CPU/RAM/Temp + Next Prayer' },
    { id: 'battery', icon: '⚡', ar: 'ويدجيت الشحن والبطارية', en: 'Battery Limiter Mini', descAr: 'مؤشر البطارية + أزرار 80% و 100% + تشغيل/إيقاف', descEn: 'Battery ring + 80%/100% presets + ON/OFF switch' },
    { id: 'prayer', icon: '🕌', ar: 'ويدجيت مواقيت الصلاة', en: 'Prayer Times & Bar', descAr: 'عداد تنازلي وبار متحرك للصلاة القادمة + صلوات اليوم', descEn: 'Live countdown bar + full daily 5-prayer schedule' },
    { id: 'perf', icon: '🚀', ar: 'ويدجيت الأداء والرامات', en: 'Performance & RAM', descAr: 'CPU/RAM + أزرار أداء عالي / متزن + تحرير الرامات', descEn: 'CPU/RAM bars + High/Balanced Power + Boost RAM' },
    { id: 'fan', icon: '❄️', ar: 'ويدجيت المروحة والتبريد', en: 'Fan & Thermal Turbo', descAr: 'درجة الحرارة + 4 أوضاع (تيربو / تبريد / تلقائي / هادئ)', descEn: 'Live Temp + Turbo / Cool / Auto / Quiet modes' },
    { id: 'network', icon: '🌐', ar: 'ويدجيت سرعة واستهلاك النت', en: 'Network & Data Usage', descAr: 'السرعة الحية + استهلاك اليوم والإجمالي + Flush DNS', descEn: 'Live speed + Today/Total data + Flush DNS' },
    { id: 'cleaner', icon: '🧹', ar: 'ويدجيت التنظيف السريع', en: '1-Click Quick Cleaner', descAr: 'تنظيف الـ Temp بضغطة زر + تحرير الرامات + المكررات', descEn: 'Clean Temp + Boost RAM + Duplicates shortcut' },
    { id: 'clock', icon: '🕒', ar: 'ويدجيت الساعة والنظام', en: 'Liquid Glass Clock', descAr: 'ساعة رقمية أنيقة بالتاريخ + البطارية والحرارة', descEn: 'Digital clock & date + Battery, CPU & Temp' },
    { id: 'health', icon: '🩺', ar: 'ويدجيت الصحة والإصلاح', en: 'Health & Rescue Mini', descAr: 'اختصارات الفحص الشامل و Explorer وإسطوانة الإصلاح', descEn: 'Health scan + Restart Explorer + Rescue CD' },
    { id: 'disks', icon: '💿', ar: 'ويدجيت الهاردات والمساحة', en: 'Drives & Storage', descAr: 'مساحة البارتشنات الحية (C:, D:, USB) + إدارة الأقراص', descEn: 'Live C:/D:/USB free space bars + Disk Manager' }
  ];

  function renderWidgetsHub(settings) {
    const grid = byId('widgetsGalleryGrid');
    if (!grid) return;
    const activeSet = new Set((settings && settings.activeWidgets) || []);
    const isAr = !settings || settings.language === 'ar';

    grid.innerHTML = WIDGET_CATALOG.map((w) => {
      const isOn = activeSet.has(w.id);
      return `
        <div class="widget-tile ${isOn ? 'active' : ''}">
          <div style="display:flex;align-items:center;gap:11px;min-width:0;">
            <div style="font-size:22px;flex-shrink:0;">${w.icon}</div>
            <div style="min-width:0;">
              <div style="font-size:13px;font-weight:800;">${isAr ? w.ar : w.en}</div>
              <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${isAr ? w.descAr : w.descEn}</div>
            </div>
          </div>
          <label class="switch">
            <input type="checkbox" class="hub-widget-chk" data-wid="${w.id}" ${isOn ? 'checked' : ''} />
            <span class="slider-toggle"></span>
          </label>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.hub-widget-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        window.chargeGuard.toggleWidgetById(chk.dataset.wid, chk.checked);
      });
    });
  }
  window.cgRenderWidgetsHub = renderWidgetsHub;

  function showUpdateLog(text) {
    const box = byId('updatesConsole');
    if (!box) return;
    box.style.display = 'block';
    box.textContent = text;
  }

  function fmtMB(bytes) {
    return `${(Number(bytes || 0) / 1048576).toFixed(1)} MB`;
  }

  function formatLogTime(iso) {
    try {
      const lang = (appState && appState.settings && appState.settings.language) || 'ar';
      return new Date(iso).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return iso || '';
    }
  }

  async function loadFixLog() {
    try {
      const logs = await window.chargeGuard.getFixLog();
      renderFixLog(logs);
    } catch (_) {}
  }

  function renderFixLog(logs) {
    const list = byId('fixLogList');
    if (!list) return;
    if (!logs || !logs.length) {
      list.innerHTML = `<div style="text-align:center;padding:16px;color:var(--text-muted);font-size:12px;">${t('fixLogEmpty')}</div>`;
      return;
    }
    const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
    list.innerHTML = logs.slice(0, 60).map((item) => `
      <div class="tl-item ${item.ok ? 'good' : 'danger'}">
        <div class="tl-left">
          <div class="tl-icon">${item.ok ? '✅' : '❌'}</div>
          <div>
            <div class="tl-title">${isAr ? item.titleAr : item.titleEn}</div>
            ${(isAr ? item.detailAr : item.detailEn) ? `<div class="tl-meta">${isAr ? item.detailAr : item.detailEn}</div>` : ''}
          </div>
        </div>
        <div class="tl-right">
          <div class="tl-time">${formatLogTime(item.time)}</div>
        </div>
      </div>
    `).join('');
  }

  function showIssueInfo(issue) {
    const panel = byId('issueInfoPanel');
    const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
    byId('issueInfoTitle').textContent = `${t('iss_' + issue.id) || issue.id} (${issue.metric || ''})`;
    byId('issueInfoBody').textContent = (isAr ? issue.infoAr : issue.infoEn) || issue.metric || '';
    panel.style.display = 'block';
  }

  // 1. FULL HEALTH CHECK
  async function loadHealthScan() {
    const btn = byId('btnHealthScan');
    btn.disabled = true;
    btn.textContent = t('btnHealthScanning');
    try {
      const [data] = await Promise.all([
        window.chargeGuard.runHealthScan(),
        loadFixLog()
      ]);
      renderHealthResult(data);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = t('btnHealthScan');
    }
  }

  function renderHealthResult(data) {
    if (!data) return;
    lastHealthData = data;
    byId('healthScoreNum').textContent = `${data.score}%`;
    const badge = byId('healthScoreBadge');
    badge.style.borderColor = data.score >= 80 ? '#10b981' : data.score >= 55 ? '#f59e0b' : '#ef4444';

    byId('healthHeadline').textContent = data.issues.length === 0 ? t('healthGood') : t('healthWarn');
    byId('healthSummary').textContent = `RAM ${data.sys.ramPercent}% • Disk C: ${data.sys.diskFreeGB} GB free • Temp ${data.junk.totalMB} MB`;

    byId('hCpuVal').textContent = `${data.sys.cpuPercent}%`;
    byId('hCpuBar').style.width = `${Math.min(100, data.sys.cpuPercent)}%`;
    byId('hCpuBar').classList.toggle('warn', data.sys.cpuPercent >= 80);

    byId('hRamVal').textContent = `${data.sys.ramPercent}% (${(data.sys.ramUsedMB / 1024).toFixed(1)}/${(data.sys.ramTotalMB / 1024).toFixed(1)} GB)`;
    byId('hRamBar').style.width = `${Math.min(100, data.sys.ramPercent)}%`;
    byId('hRamBar').classList.toggle('warn', data.sys.ramPercent >= 80);

    byId('hDiskVal').textContent = `${data.sys.diskUsedPct}% (${data.sys.diskFreeGB} GB free)`;
    byId('hDiskBar').style.width = `${Math.min(100, data.sys.diskUsedPct)}%`;
    byId('hDiskBar').classList.toggle('warn', data.sys.diskUsedPct >= 85);

    const list = byId('healthIssuesList');
    if (!data.issues.length) {
      byId('issueInfoPanel').style.display = 'none';
      list.innerHTML = `<div class="tl-item good"><div class="tl-left"><div class="tl-icon">✅</div><div class="tl-title">${t('healthNoIssues')}</div></div></div>`;
      return;
    }

    list.innerHTML = data.issues.map((iss, idx) => {
      const cls = iss.severity === 'high' ? 'danger' : 'warn';
      const icon = iss.severity === 'high' ? '🚨' : '⚠️';
      const actionBtn = iss.autoFixable
        ? `<button class="fix-one-btn" data-fix-id="${iss.id}">${t('btnFixOne')}</button>`
        : (iss.actionTab ? `<button class="pill-btn" data-goto-tab="${iss.actionTab}">${t('btnOpenRepairTab')}</button>` : '');
      return `
        <div class="tl-item ${cls}">
          <div class="tl-left">
            <div class="tl-icon">${icon}</div>
            <div>
              <div class="tl-title">${t('iss_' + iss.id) || iss.id}</div>
              <div class="tl-meta">${iss.metric || ''}</div>
            </div>
          </div>
          <div class="issue-actions">
            <button class="pill-btn btn-issue-info" data-issue-idx="${idx}">${t('btnIssueInfo')}</button>
            ${actionBtn}
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.btn-issue-info').forEach((b) => {
      b.addEventListener('click', () => {
        const iss = data.issues[Number(b.dataset.issueIdx)];
        if (iss) showIssueInfo(iss);
      });
    });

    list.querySelectorAll('.fix-one-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        const issueId = b.dataset.fixId;
        b.disabled = true;
        b.textContent = t('btnFixingOne');
        try {
          const res = await window.chargeGuard.fixSingleIssue(issueId);
          if (res && res.afterScan) renderHealthResult(res.afterScan);
          if (res && res.fixLog) renderFixLog(res.fixLog);
          const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
          const msg = res && res.fixedItem
            ? `${isAr ? res.fixedItem.titleAr : res.fixedItem.titleEn}: ${isAr ? res.fixedItem.detailAr : res.fixedItem.detailEn}`
            : 'Fixed!';
          showToast(msg, !(res && res.ok));
        } catch (err) {
          showToast(err.message, true);
          b.disabled = false;
          b.textContent = t('btnFixOne');
        }
      });
    });

    list.querySelectorAll('[data-goto-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        const target = document.querySelector(`.nav-item[data-tab="${b.dataset.gotoTab}"]`);
        if (target) target.click();
      });
    });
  }

  async function handleFixAll() {
    const btn = byId('btnFixAll');
    btn.disabled = true;
    btn.textContent = t('btnFixingAll');
    try {
      const res = await window.chargeGuard.runFixAll();
      if (res && res.afterScan) renderHealthResult(res.afterScan);
      if (res && res.fixLog) renderFixLog(res.fixLog);
      const count = (res && res.fixedItems && res.fixedItems.filter((x) => x.ok).length) || 0;
      const isAr = !appState || !appState.settings || appState.settings.language === 'ar';
      showToast(isAr ? `تم حل ${count} مشاكل وتحديث السجل!` : `Fixed ${count} items and updated the log!`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = t('btnFixAll');
    }
  }

  // 2. JUNK CLEANER & RAM PROCESSES
  async function loadJunkScan() {
    const btn = byId('btnScanJunk');
    btn.disabled = true;
    try {
      const res = await window.chargeGuard.scanJunk();
      byId('junkTotalBadge').textContent = `${res.totalMB || 0} MB`;
      const list = byId('junkList');
      list.innerHTML = (res.categories || []).map((c) => {
        const checked = c.id === 'user_temp' || c.id === 'win_temp' || c.id === 'recycle_bin' ? 'checked' : '';
        return `
          <div class="junk-row">
            <label class="junk-left">
              <input type="checkbox" class="junk-chk" value="${c.id}" ${checked} />
              <div>
                <div class="tl-title">${t('junk_' + c.id) || c.id}</div>
                <div class="tl-meta">${c.files || 0} files</div>
              </div>
            </label>
            <div style="font-weight:800;color:#fcd34d;font-size:13px;">${fmtMB(c.bytes)}</div>
          </div>
        `;
      }).join('');
    } finally {
      btn.disabled = false;
    }
  }

  async function handleCleanJunk() {
    const selected = Array.from(document.querySelectorAll('.junk-chk:checked')).map((el) => el.value);
    if (!selected.length) return;
    const btn = byId('btnCleanJunk');
    btn.disabled = true;
    try {
      const res = await window.chargeGuard.cleanJunk(selected);
      showToast(`Freed ${res.freedMB || 0} MB!`);
      await loadJunkScan();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  async function loadRamProcesses() {
    const btn = byId('btnRefreshRam');
    btn.disabled = true;
    try {
      const sys = await window.chargeGuard.getSystemStats();
      byId('ramHeaderMeta').textContent = `RAM: ${(sys.ramUsedMB / 1024).toFixed(1)} GB / ${(sys.ramTotalMB / 1024).toFixed(1)} GB (${sys.ramPercent}%) • CPU: ${sys.cpuPercent}%`;
      const list = byId('procList');
      list.innerHTML = (sys.processes || []).map((p) => `
        <div class="proc-row">
          <div style="min-width:0;">
            <div class="tl-title">${p.name} <span style="color:var(--text-muted);font-weight:500;font-size:11px;">(PID ${p.pid})</span></div>
            ${p.title ? `<div class="tl-meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:360px;">${p.title}</div>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
            <span style="font-weight:800;font-size:13px;color:#6ee7b7;">${p.ramMB} MB</span>
            ${p.canKill
              ? `<button class="danger-btn btn-kill-proc" data-pid="${p.pid}" data-name="${p.name}">${t('btnEndTask')}</button>`
              : `<span class="mode-pill" style="opacity:0.65;">${t('protectedProc')}</span>`
            }
          </div>
        </div>
      `).join('');

      list.querySelectorAll('.btn-kill-proc').forEach((kb) => {
        kb.addEventListener('click', async () => {
          kb.disabled = true;
          const res = await window.chargeGuard.killProcess(kb.dataset.pid, kb.dataset.name);
          if (res && res.ok) {
            showToast(`Closed ${kb.dataset.name}`);
            loadRamProcesses();
          } else {
            showToast((res && res.error) || 'Failed to close process', true);
            kb.disabled = false;
          }
        });
      });
    } finally {
      btn.disabled = false;
    }
  }

  // 3. WINDOWS REPAIR
  async function handleRepairAction(action, btn) {
    const consoleBox = byId('repairConsole');
    btn.disabled = true;
    setBgTask(1, `Windows Repair: ${action}`);
    consoleBox.textContent = `Running [${action}]... You can switch tabs freely.`;
    try {
      const res = await window.chargeGuard.runRepair(action);
      consoleBox.textContent = (res && res.output) || (res && res.error) || 'Done.';
      showToast(res && res.ok ? `Completed: ${action}` : `Error: ${res && res.error}`, !(res && res.ok));
    } catch (err) {
      consoleBox.textContent = err.message;
      showToast(err.message, true);
    } finally {
      setBgTask(-1);
      btn.disabled = false;
    }
  }

  // 4. APPS & DRIVERS UPDATES
  async function loadAppUpdates() {
    const btn = byId('btnScanApps');
    const list = byId('appsUpdList');
    btn.disabled = true;
    list.innerHTML = `<div style="font-size:12.5px;color:var(--text-muted);padding:10px 0;">Scanning via winget...</div>`;
    try {
      const res = await window.chargeGuard.scanAppUpdates();
      if (!res.available) {
        list.innerHTML = `<div style="color:#fca5a5;font-size:12.5px;">${res.error || 'winget unavailable'}</div>`;
        byId('btnUpgradeAll').style.display = 'none';
        return;
      }
      if (!res.apps || !res.apps.length) {
        list.innerHTML = `<div class="tl-item good"><div class="tl-left"><div class="tl-icon">✅</div><div class="tl-title">${t('appsUpToDate')}</div></div></div>`;
        byId('btnUpgradeAll').style.display = 'none';
        return;
      }
      byId('btnUpgradeAll').style.display = 'inline-block';
      list.innerHTML = res.apps.map((a) => `
        <div class="upd-row">
          <div style="min-width:0;">
            <div class="tl-title">${a.name}</div>
            <div class="tl-meta">${a.id} • ${a.current} → <strong style="color:#6ee7b7;">${a.available}</strong></div>
          </div>
          <button class="secondary-btn btn-upd-one" data-appid="${a.id}" style="padding:7px 13px;font-size:12px;">${t('btnUpdateOne')}</button>
        </div>
      `).join('');

      list.querySelectorAll('.btn-upd-one').forEach((ub) => {
        ub.addEventListener('click', async () => {
          const id = ub.dataset.appid;
          ub.disabled = true;
          ub.textContent = '...';
          setBgTask(1, id);
          showUpdateLog(`Updating ${id} via winget... You can switch tabs freely while this finishes.`);
          try {
            const r = await window.chargeGuard.upgradeApp(id);
            showUpdateLog((r && r.output) || (r && r.error) || 'Done.');
            showToast(r && r.ok ? `Updated ${id}` : (r && r.error) || 'Update failed', !(r && r.ok));
            loadAppUpdates();
          } finally {
            setBgTask(-1);
          }
        });
      });
    } finally {
      btn.disabled = false;
    }
  }

  async function loadDriverUpdates() {
    const btn = byId('btnScanDrivers');
    const allBtn = byId('btnInstallAllDrivers');
    const pendingBox = byId('driversPendingBox');
    const instList = byId('driversInstalledList');
    btn.disabled = true;
    pendingBox.innerHTML = `<div style="font-size:12.5px;color:var(--text-muted);">Scanning Windows Update Drivers & Device Drivers...</div>`;
    try {
      const res = await window.chargeGuard.scanDrivers();
      if (res.pendingDrivers && res.pendingDrivers.length) {
        allBtn.style.display = 'inline-block';
        pendingBox.innerHTML = `
          <div style="font-size:12.5px;font-weight:700;color:#fcd34d;margin-bottom:8px;">${t('pendingDriversTitle')} (${res.pendingDrivers.length})</div>
          ${res.pendingDrivers.map((d, idx) => `
            <div class="tl-item warn" style="margin-bottom:6px;">
              <div class="tl-left">
                <div class="tl-icon">⬇️</div>
                <div>
                  <div class="tl-title">${d.title}</div>
                  <div class="tl-meta">${d.driverClass || ''} • ${d.driverVerDate || ''}</div>
                </div>
              </div>
              <button class="fix-one-btn btn-inst-driver" data-drv-idx="${idx}">${t('btnInstallDriver')}</button>
            </div>
          `).join('')}
        `;

        pendingBox.querySelectorAll('.btn-inst-driver').forEach((ib) => {
          ib.addEventListener('click', async () => {
            const drv = res.pendingDrivers[Number(ib.dataset.drvIdx)];
            if (!drv) return;
            ib.disabled = true;
            ib.textContent = t('btnInstallingDriver');
            setBgTask(1, 'Driver Update');
            showUpdateLog(`Downloading & installing driver: ${drv.title}...\nYou can switch tabs freely while it installs.`);
            try {
              const r = await window.chargeGuard.installDrivers(drv.title);
              showUpdateLog((r && r.output) || 'Done.');
              if (r && r.fallbackTriggered) {
                window.chargeGuard.openWindowsSettings('ms-settings:windowsupdate-optionalupdates');
              }
              showToast(r && r.ok ? `Driver update started/installed: ${drv.title}` : (r && r.output) || 'Install failed', !(r && r.ok));
              await loadDriverUpdates();
            } finally {
              setBgTask(-1);
              ib.disabled = false;
            }
          });
        });
      } else {
        allBtn.style.display = 'none';
        pendingBox.innerHTML = `<div class="tl-item good"><div class="tl-left"><div class="tl-icon">✅</div><div class="tl-title">${t('driversNonePending')}</div></div></div>`;
      }

      instList.innerHTML = (res.installedDrivers || []).map((d) => `
        <div class="upd-row">
          <div style="min-width:0;">
            <div class="tl-title">${d.device}</div>
            <div class="tl-meta">${d.category} • ${d.provider || ''}</div>
          </div>
          <div class="tl-right">
            <div style="font-size:12px;font-weight:700;color:#cbd5e1;">v${d.version}</div>
            <div class="tl-time">${d.date || ''}</div>
          </div>
        </div>
      `).join('');
    } finally {
      btn.disabled = false;
    }
  }

  // 5. SMART DUPLICATE FINDER
  let lastDupResult = null;

  function fmtSize(bytes) {
    const b = Number(bytes || 0);
    if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
    if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${b} B`;
  }

  async function loadDriveChips() {
    const drives = await window.chargeGuard.getDrives().catch(() => []);
    const renderChips = (containerId, inputId) => {
      const el = byId(containerId);
      if (!el) return;
      el.innerHTML = drives.map((d) => `<button class="drive-chip" data-drive="${d}">${d}</button>`).join('');
      el.querySelectorAll('.drive-chip').forEach((cb) => {
        cb.addEventListener('click', () => {
          byId(inputId).value = cb.dataset.drive;
        });
      });
    };
    renderChips('driveChipsA', 'dupPathA');
    renderChips('driveChipsB', 'dupPathB');
  }

  function renderDuplicates(res) {
    lastDupResult = res;
    const summary = byId('dupStatsSummary');
    const actionBar = byId('dupActionBar');
    const resultsWrap = byId('dupResultsWrap');

    if (res.error) {
      showToast(res.error, true);
      summary.textContent = '';
      return;
    }
    if (res.cancelled) {
      summary.textContent = 'Cancelled.';
      return;
    }

    summary.textContent = `Files: ${res.totalFilesScanned} • Folders: ${res.duplicateFolderGroups} • Standalone Files: ${res.duplicateFileGroups} • Wasted: ${fmtSize(res.totalWastedBytes)}`;
    resultsWrap.style.display = 'block';
    const hasAny = (res.duplicateFolders && res.duplicateFolders.length) || (res.duplicateFiles && res.duplicateFiles.length);
    actionBar.style.display = hasAny ? 'block' : 'none';

    byId('dupFoldersCount').textContent = `(${res.duplicateFolderGroups || 0})`;
    byId('dupFilesCount').textContent = `(${res.duplicateFileGroups || 0})`;

    const fList = byId('dupFoldersList');
    if (!res.duplicateFolders || !res.duplicateFolders.length) {
      fList.innerHTML = `<div style="padding:12px;color:var(--text-muted);font-size:12px;text-align:center;">${t('dupNoResults')}</div>`;
    } else {
      fList.innerHTML = res.duplicateFolders.map((grp, gIdx) => `
        <div class="dup-group" data-dup-group="folder-${gIdx}">
          <div class="dup-group-head">
            <div class="tl-title">📁 ${grp.name} <span style="color:var(--text-muted);font-size:11.5px;">(${grp.fileCount} files)</span></div>
            <div style="font-weight:800;color:#fcd34d;font-size:12.5px;">${fmtSize(grp.size)} each</div>
          </div>
          ${grp.items.map((item, iIdx) => `
            <div class="dup-copy-row">
              <label class="junk-left" style="flex:1;min-width:0;">
                <input type="checkbox" class="dup-chk" data-group="folder-${gIdx}" data-idx="${iIdx}" data-path="${item.path.replace(/"/g, '&quot;')}" />
                <span class="dup-copy-path">${item.path}</span>
              </label>
              <button class="pill-btn btn-reveal-path" data-path="${item.path.replace(/"/g, '&quot;')}" style="padding:3px 9px;font-size:11px;">${t('dupOpenLoc')}</button>
            </div>
          `).join('')}
        </div>
      `).join('');
    }

    const fileList = byId('dupFilesList');
    if (!res.duplicateFiles || !res.duplicateFiles.length) {
      fileList.innerHTML = `<div style="padding:12px;color:var(--text-muted);font-size:12px;text-align:center;">${t('dupNoResults')}</div>`;
    } else {
      fileList.innerHTML = res.duplicateFiles.map((grp, gIdx) => `
        <div class="dup-group" data-dup-group="file-${gIdx}">
          <div class="dup-group-head">
            <div class="tl-title">📄 ${grp.name}</div>
            <div style="font-weight:800;color:#6ee7b7;font-size:12.5px;">${fmtSize(grp.size)}</div>
          </div>
          ${grp.items.map((item, iIdx) => `
            <div class="dup-copy-row">
              <label class="junk-left" style="flex:1;min-width:0;">
                <input type="checkbox" class="dup-chk" data-group="file-${gIdx}" data-idx="${iIdx}" data-path="${item.path.replace(/"/g, '&quot;')}" />
                <span class="dup-copy-path">${item.path}</span>
              </label>
              <button class="pill-btn btn-reveal-path" data-path="${item.path.replace(/"/g, '&quot;')}" style="padding:3px 9px;font-size:11px;">${t('dupOpenLoc')}</button>
            </div>
          `).join('')}
        </div>
      `).join('');
    }

    document.querySelectorAll('.btn-reveal-path').forEach((rb) => {
      rb.addEventListener('click', () => window.chargeGuard.revealInExplorer(rb.dataset.path));
    });
  }

  async function startDuplicateScan() {
    const pathA = (byId('dupPathA').value || '').trim();
    const pathB = (byId('dupPathB').value || '').trim() || pathA;
    if (!pathA) {
      showToast('Please select Path 1 first.', true);
      return;
    }
    const btn = byId('btnDupScan');
    const cancelBtn = byId('btnDupCancel');
    btn.disabled = true;
    btn.textContent = t('btnDupScanning');
    cancelBtn.style.display = 'inline-block';
    byId('dupStatsSummary').textContent = '...';
    setBgTask(1, 'Duplicate Scan');
    try {
      const res = await window.chargeGuard.scanDuplicates(pathA, pathB);
      renderDuplicates(res);
    } finally {
      setBgTask(-1);
      btn.disabled = false;
      btn.textContent = t('btnDupScan');
      cancelBtn.style.display = 'none';
    }
  }

  // 6. NETWORK DATA USAGE
  function fmtSpeed(bps) {
    const b = Number(bps || 0);
    if (b >= 1048576) return `${(b / 1048576).toFixed(2)} MB/s`;
    if (b >= 1024) return `${(b / 1024).toFixed(1)} KB/s`;
    return `${b} B/s`;
  }

  function renderNetwork(net) {
    if (!net || !byId('netActiveSource')) return;
    byId('netActiveSource').textContent = (net.live && net.live.activeSource) || 'Offline';
    byId('netLiveSpeed').textContent = `↓ ${fmtSpeed(net.live && net.live.downBps)} • ↑ ${fmtSpeed(net.live && net.live.upBps)}`;
    byId('netTodayVal').textContent = fmtSize(net.todayTotal || 0);
    byId('netAllTimeVal').textContent = fmtSize(net.allTimeTotal || 0);

    const list = byId('netSourcesList');
    const sources = net.sources || [];
    if (!sources.length) {
      list.innerHTML = `<div style="padding:16px;text-align:center;color:var(--text-muted);font-size:12.5px;">Tracking network traffic automatically...</div>`;
      return;
    }
    list.innerHTML = sources.map((s) => {
      const icon = s.type === 'hotspot' ? '📱' : (s.type === 'wifi' ? '📶' : '🔌');
      return `
        <div class="tl-item good">
          <div class="tl-left">
            <div class="tl-icon">${icon}</div>
            <div>
              <div class="tl-title">${s.name}</div>
              <div class="tl-meta">Today: ${fmtSize(s.todayBytes)} (↓ ${fmtSize(s.todayRx)} / ↑ ${fmtSize(s.todayTx)})</div>
            </div>
          </div>
          <div class="tl-right">
            <div class="tl-pct">${fmtSize(s.totalBytes)}</div>
            <div class="tl-time">All-Time</div>
          </div>
        </div>
      `;
    }).join('');
  }
  window.cgRenderNetwork = renderNetwork;

  // 7. DISKS, PARTITIONS, USB & WINDOWS RESCUE CD
  async function loadDisks() {
    const btn = byId('btnDisksRefresh');
    if (btn) btn.disabled = true;
    try {
      const data = await window.chargeGuard.getDisks();
      const pdList = byId('physicalDisksList');
      pdList.innerHTML = (data.disks || []).map((d) => `
        <div class="tl-item ${d.health === 'Healthy' ? 'good' : 'danger'}">
          <div class="tl-left">
            <div class="tl-icon">${d.isUsb ? '🔌' : '💾'}</div>
            <div>
              <div class="tl-title">Disk ${d.number}: ${d.name} (${d.sizeGB} GB)</div>
              <div class="tl-meta">${d.busType} • ${d.partitionStyle} • Health: ${d.health} • Free/Unallocated: ${d.unallocatedGB} GB</div>
            </div>
          </div>
          <div class="issue-actions">
            ${d.unallocatedGB >= 0.5
              ? `<button class="fix-one-btn btn-create-part" data-disk="${d.number}">+ New Partition</button>`
              : ''}
          </div>
        </div>
      `).join('') || '<div style="color:var(--text-muted);font-size:12px;">No disks found.</div>';

      pdList.querySelectorAll('.btn-create-part').forEach((cb) => {
        cb.addEventListener('click', async () => {
          cb.disabled = true;
          setBgTask(1, 'Create Partition');
          const res = await window.chargeGuard.createPartition(Number(cb.dataset.disk), 'New Volume', 'NTFS');
          setBgTask(-1);
          byId('rescueConsole').textContent = (res && res.output) || (res && res.error) || 'Done.';
          showToast(res && res.ok ? 'New partition created!' : (res && res.error) || 'Failed', !(res && res.ok));
          loadDisks();
        });
      });

      const volList = byId('volumesList');
      volList.innerHTML = (data.volumes || []).map((v) => `
        <div class="tl-item ${v.usedPct >= 88 ? 'warn' : ''}">
          <div class="tl-left" style="flex:1;">
            <div class="tl-icon">${v.driveType === 'Removable' ? '🔌' : '💽'}</div>
            <div style="flex:1;min-width:0;">
              <div class="tl-title">${v.letter || '(System)'} ${v.label || ''} <span style="color:var(--text-muted);font-size:11px;">(${v.fileSystem || '--'} • ${v.driveType})</span></div>
              <div class="tl-meta">Free: ${v.freeGB} GB / ${v.sizeGB} GB (${v.usedPct}% used) • Health: ${v.health}</div>
            </div>
          </div>
          <div class="issue-actions">
            ${v.rawLetter ? `<button class="pill-btn btn-repair-vol" data-letter="${v.rawLetter}">Repair (CHKDSK)</button>` : ''}
            ${v.rawLetter && v.freeGB >= 2 ? `<button class="pill-btn btn-shrink-vol" data-letter="${v.rawLetter}">Shrink 2 GB</button>` : ''}
          </div>
        </div>
      `).join('');

      volList.querySelectorAll('.btn-repair-vol').forEach((rb) => {
        rb.addEventListener('click', async () => {
          const letter = rb.dataset.letter;
          rb.disabled = true;
          setBgTask(1, `CHKDSK ${letter}:`);
          byId('rescueConsole').textContent = `Checking & repairing drive ${letter}: ...`;
          try {
            const r = await window.chargeGuard.repairDrive(letter, letter !== 'C');
            byId('rescueConsole').textContent = (r && r.output) || (r && r.error) || 'Done.';
            showToast(r && r.ok ? `Drive ${letter}: repaired!` : (r && r.error) || 'Failed', !(r && r.ok));
          } finally {
            setBgTask(-1);
            rb.disabled = false;
          }
        });
      });

      volList.querySelectorAll('.btn-shrink-vol').forEach((sb) => {
        sb.addEventListener('click', async () => {
          const letter = sb.dataset.letter;
          sb.disabled = true;
          setBgTask(1, `Shrink ${letter}:`);
          try {
            const r = await window.chargeGuard.shrinkVolume(letter, 2048);
            byId('rescueConsole').textContent = (r && r.output) || (r && r.error) || 'Done.';
            showToast(r && r.ok ? `Shrunk ${letter}: by 2 GB!` : (r && r.error) || 'Shrink failed', !(r && r.ok));
            loadDisks();
          } finally {
            setBgTask(-1);
            sb.disabled = false;
          }
        });
      });
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function bindMaintenanceEvents() {
    byId('btnHealthScan').addEventListener('click', loadHealthScan);
    byId('btnFixAll').addEventListener('click', handleFixAll);
    byId('btnCloseIssueInfo').addEventListener('click', () => {
      byId('issueInfoPanel').style.display = 'none';
    });
    byId('btnClearFixLog').addEventListener('click', async () => {
      const logs = await window.chargeGuard.clearFixLog();
      renderFixLog(logs);
    });
    byId('btnScanJunk').addEventListener('click', loadJunkScan);
    byId('btnCleanJunk').addEventListener('click', handleCleanJunk);
    byId('btnRefreshRam').addEventListener('click', loadRamProcesses);

    document.querySelectorAll('[data-speedup]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const res = await window.chargeGuard.runSpeedup(btn.dataset.speedup);
          showToast(res && res.ok ? (res.output || 'Done!') : (res && res.error) || 'Failed', !(res && res.ok));
          if (btn.dataset.speedup === 'clear_ram') loadRamProcesses();
        } finally {
          btn.disabled = false;
        }
      });
    });

    document.querySelectorAll('[data-repair]').forEach((btn) => {
      btn.addEventListener('click', () => handleRepairAction(btn.dataset.repair, btn));
    });

    byId('btnScanApps').addEventListener('click', loadAppUpdates);
    byId('btnUpgradeAll').addEventListener('click', async () => {
      const btn = byId('btnUpgradeAll');
      btn.disabled = true;
      showToast('Updating all apps via winget...');
      try {
        const res = await window.chargeGuard.upgradeAllApps();
        showToast(res && res.ok ? 'All apps updated!' : (res && res.error) || 'Failed', !(res && res.ok));
        await loadAppUpdates();
      } finally {
        btn.disabled = false;
      }
    });

    byId('btnScanDrivers').addEventListener('click', loadDriverUpdates);
    byId('btnInstallAllDrivers').addEventListener('click', async () => {
      const btn = byId('btnInstallAllDrivers');
      btn.disabled = true;
      btn.textContent = t('btnInstallingDriver');
      try {
        const r = await window.chargeGuard.installDrivers('');
        showToast(r && r.ok ? 'All available drivers installed!' : (r && r.output) || 'Install failed', !(r && r.ok));
        await loadDriverUpdates();
      } finally {
        btn.disabled = false;
        btn.textContent = t('btnInstallAllDrivers');
      }
    });
    byId('btnOpenWinDrivers').addEventListener('click', () => {
      window.chargeGuard.openWindowsSettings('ms-settings:windowsupdate-optionalupdates');
    });

    // Duplicates events
    byId('btnPickA').addEventListener('click', async () => {
      const p = await window.chargeGuard.pickFolder();
      if (p) byId('dupPathA').value = p;
    });
    byId('btnPickB').addEventListener('click', async () => {
      const p = await window.chargeGuard.pickFolder();
      if (p) byId('dupPathB').value = p;
    });
    byId('btnDupScan').addEventListener('click', startDuplicateScan);
    byId('btnDupCancel').addEventListener('click', () => window.chargeGuard.cancelDuplicates());
    byId('btnDupAutoSelect').addEventListener('click', () => {
      // Keep index 0 (original copy) unchecked in every group, check all extra copies!
      document.querySelectorAll('.dup-chk').forEach((chk) => {
        chk.checked = Number(chk.dataset.idx) > 0;
      });
    });
    byId('btnDupDelete').addEventListener('click', async () => {
      const checked = Array.from(document.querySelectorAll('.dup-chk:checked'));
      if (!checked.length) {
        showToast('Select at least one duplicate copy first.', true);
        return;
      }
      // Safety check: prevent deleting ALL copies of any group
      const byGroup = new Map();
      document.querySelectorAll('.dup-chk').forEach((c) => {
        const g = c.dataset.group;
        if (!byGroup.has(g)) byGroup.set(g, { total: 0, checked: 0 });
        byGroup.get(g).total++;
        if (c.checked) byGroup.get(g).checked++;
      });
      for (const [, stat] of byGroup) {
        if (stat.checked >= stat.total) {
          showToast('Safety guard: keep at least 1 original copy unchecked in each group!', true);
          return;
        }
      }
      const paths = checked.map((c) => c.dataset.path);
      const btn = byId('btnDupDelete');
      btn.disabled = true;
      try {
        const res = await window.chargeGuard.deleteDuplicates(paths);
        showToast(`Moved ${res.deletedCount} duplicate(s) to Recycle Bin!`);
        await startDuplicateScan();
      } finally {
        btn.disabled = false;
      }
    });

    // Running tasks dropdown toggle
    byId('bgTaskPill').addEventListener('click', () => {
      byId('tasksDropdown').classList.toggle('open');
      renderTasksDropdown();
    });
    byId('btnCloseTasksMenu').addEventListener('click', () => {
      byId('tasksDropdown').classList.remove('open');
    });

    // Widgets Hub Opacity & Hide All
    byId('hubOpacitySlider').addEventListener('input', (e) => {
      const val = Number(e.target.value);
      byId('hubOpacityVal').textContent = `${val}%`;
      window.chargeGuard.updateSettings({ widgetOpacity: val / 100 });
    });
    byId('btnHideAllWidgets').addEventListener('click', () => {
      window.chargeGuard.toggleWidget(false);
    });

    // Global tactile Liquid Glass button flash on click
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn || btn.classList.contains('win-btn') || btn.classList.contains('nav-item')) return;
      btn.classList.add('btn-glass-flash');
      setTimeout(() => btn.classList.remove('btn-glass-flash'), 260);
    });

    // Fan Thermal Turbo buttons
    document.querySelectorAll('.fan-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.dataset.fan;
        btn.disabled = true;
        try {
          const r = await window.chargeGuard.setFanMode(mode);
          showToast(r && r.ok ? `Fan/Thermal mode: ${mode}` : (r && r.output) || 'Failed', !(r && r.ok));
        } finally {
          btn.disabled = false;
        }
      });
    });

    // Network reset
    byId('btnNetReset').addEventListener('click', async () => {
      const net = await window.chargeGuard.resetNetworkUsage();
      renderNetwork(net);
      showToast('Network usage counters reset.');
    });

    // Disks & Windows Rescue CD
    byId('btnDisksRefresh').addEventListener('click', loadDisks);
    byId('btnOpenDiskMgmt').addEventListener('click', () => window.chargeGuard.openDiskMgmt());
    document.querySelectorAll('.rescue-btn').forEach((rb) => {
      rb.addEventListener('click', async () => {
        const toolId = rb.dataset.rescue;
        if (toolId === 'winre_reboot') {
          if (!confirm('Restart PC now into Windows Recovery Environment (WinRE)?')) return;
        }
        rb.disabled = true;
        setBgTask(1, toolId);
        byId('rescueConsole').textContent = `Running Windows Rescue Tool [${toolId}]... You can switch tabs freely.`;
        try {
          const r = await window.chargeGuard.runRescueTool(toolId);
          byId('rescueConsole').textContent = (r && r.output) || (r && r.error) || 'Done.';
          showToast(r && r.ok ? `Completed: ${toolId}` : (r && r.error) || 'Failed', !(r && r.ok));
        } finally {
          setBgTask(-1);
          rb.disabled = false;
        }
      });
    });

    // Auto-load lightweight scans when switching tabs
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        if (tab === 'health') {
          loadFixLog();
          if (byId('healthScoreNum').textContent === '--') loadHealthScan();
        } else if (tab === 'cleaner') {
          loadRamProcesses();
          if (!byId('junkList').children.length) loadJunkScan();
        } else if (tab === 'updates') {
          if (!byId('driversInstalledList').children.length) loadDriverUpdates();
        } else if (tab === 'duplicates') {
          if (!byId('driveChipsA').children.length) loadDriveChips();
        } else if (tab === 'network') {
          window.chargeGuard.getNetworkUsage().then(renderNetwork);
        } else if (tab === 'disks') {
          if (!byId('physicalDisksList').children.length) loadDisks();
        }
      });
    });
  }

  bindMaintenanceEvents();
})();
