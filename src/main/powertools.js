const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function runPS(script, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error((stderr || stdout || err.message || 'PowerShell error').trim().slice(0, 260)));
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

// 1. STARTUP MANAGER
async function getStartupApps() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$items = New-Object System.Collections.ArrayList
$paths = @(
  @{ scope='HKCU'; path='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; disabled='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunDisabled_CG' },
  @{ scope='HKLM'; path='HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; disabled='HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunDisabled_CG' }
)
foreach ($p in $paths) {
  $reg = Get-ItemProperty -Path $p.path -ErrorAction SilentlyContinue
  if ($reg) {
    $reg.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object {
      [void]$items.Add([PSCustomObject]@{ name=[string]$_.Name; command=[string]$_.Value; scope=$p.scope; enabled=$true })
    }
  }
  $dis = Get-ItemProperty -Path $p.disabled -ErrorAction SilentlyContinue
  if ($dis) {
    $dis.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object {
      [void]$items.Add([PSCustomObject]@{ name=[string]$_.Name; command=[string]$_.Value; scope=$p.scope; enabled=$false })
    }
  }
}
@($items) | ConvertTo-Json -Depth 3 -Compress
`;
  try {
    const out = await runPS(ps, 10000);
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (_) {
    return [];
  }
}

async function toggleStartupApp({ name, scope, enable }) {
  const safeName = String(name || '').replace(/'/g, "''");
  const root = scope === 'HKLM' ? 'HKLM:' : 'HKCU:';
  const activeKey = `${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\Run`;
  const disabledKey = `${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\RunDisabled_CG`;
  const src = enable ? disabledKey : activeKey;
  const dst = enable ? activeKey : disabledKey;

  const ps = `
$ErrorActionPreference = 'Stop'
if (-not (Test-Path '${dst}')) { New-Item -Path '${dst}' -Force | Out-Null }
$val = (Get-ItemProperty -Path '${src}' -Name '${safeName}' -ErrorAction Stop).'${safeName}'
Set-ItemProperty -Path '${dst}' -Name '${safeName}' -Value $val
Remove-ItemProperty -Path '${src}' -Name '${safeName}' -ErrorAction SilentlyContinue
Write-Output 'OK'
`;
  try {
    await runPS(ps, 10000);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 2. BSOD CRASH ANALYZER
const BUGCHECK_MAP = {
  '0x10E': { name: 'VIDEO_MEMORY_MANAGEMENT_INTERNAL', ar: 'مشكلة في ذاكرة كارت الشاشة — يُنصح بتحديث تعريف كارت الشاشة (Intel/NVIDIA).', en: 'GPU video memory error — update your Display/GPU driver.' },
  '0x116': { name: 'VIDEO_TDR_FAILURE', ar: 'توقّف تعريف كارت الشاشة عن الاستجابة — أعد تثبيت أو حدّث تعريف كارت الشاشة.', en: 'Display driver failed to reset — update/reinstall GPU driver.' },
  '0x133': { name: 'DPC_WATCHDOG_VIOLATION', ar: 'تأخير في تعريف هاردوير (SSD أو Wi-Fi أو GPU) — حدّث الدرايفرات.', en: 'Driver timeout (SSD/Wi-Fi/GPU) — update hardware drivers.' },
  '0x1A': { name: 'MEMORY_MANAGEMENT', ar: 'خطأ في الرامات أو ملفات النظام — شغّل فحص SFC واختبر الرامات.', en: 'RAM / memory management error — run SFC and check RAM.' },
  '0x3B': { name: 'SYSTEM_SERVICE_EXCEPTION', ar: 'عطل في خدمة نظام أو تعريف — شغّل DISM + SFC وحدّث الدرايفرات.', en: 'System service/driver crash — run DISM + SFC and update drivers.' },
  '0x9F': { name: 'DRIVER_POWER_STATE_FAILURE', ar: 'تعريف هاردوير علّق أثناء الدخول أو الخروج من وضع Sleep.', en: 'A driver hung during Sleep/Wake power transition.' },
  '0xD1': { name: 'DRIVER_IRQL_NOT_LESS_OR_EQUAL', ar: 'تعريف شبكة أو هاردوير حاول الوصول لذاكرة غير صالحة.', en: 'Network or hardware driver accessed invalid memory.' },
  '0x7E': { name: 'SYSTEM_THREAD_EXCEPTION_NOT_HANDLED', ar: 'استثناء غير معالج في أحد تعريفات النظام.', en: 'Unhandled exception in a system driver thread.' }
};

async function analyzeCrashes() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$dumps = @(Get-ChildItem 'C:\\Windows\\Minidump\\*.dmp' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 10 | ForEach-Object {
  [PSCustomObject]@{ file=$_.Name; sizeKB=[math]::Round($_.Length/1KB); time=$_.LastWriteTime.ToString('yyyy-MM-dd HH:mm') }
})
$ev41 = @(Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='Microsoft-Windows-Kernel-Power'; Id=41; StartTime=(Get-Date).AddDays(-30)} -MaxEvents 12 -ErrorAction SilentlyContinue | ForEach-Object {
  $bug = if ($_.Properties.Count -ge 1) { [int]$_.Properties[0].Value } else { 0 }
  [PSCustomObject]@{
    time = $_.TimeCreated.ToString('yyyy-MM-dd HH:mm')
    code = if ($bug -gt 0) { "0x$($bug.ToString('X'))" } else { 'POWER_LOSS' }
  }
})
[ordered]@{ dumps=$dumps; events=$ev41 } | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = await runPS(ps, 12000);
    const parsed = JSON.parse(out);
    const events = (parsed.events || []).map((e) => {
      const info = BUGCHECK_MAP[e.code] || {
        name: e.code === 'POWER_LOSS' ? 'Sudden Power Loss / Hard Reboot' : `Bugcheck ${e.code}`,
        ar: 'انقطاع طاقة مفاجئ أو إعادة تشغيل غير متوقعة — افحص البطارية وشغّل فحص ملفات النظام.',
        en: 'Unexpected power loss or reboot — check battery and run SFC /scannow.'
      };
      return { ...e, ...info };
    });
    return { dumps: parsed.dumps || [], events };
  } catch (err) {
    return { dumps: [], events: [], error: err.message };
  }
}

// 3. HARDWARE TROUBLESHOOTER + GPU DRIVER RESET
async function fixHardwareComponent(comp) {
  const map = {
    audio: `Restart-Service -Name Audiosrv, AudioEndpointBuilder -Force -ErrorAction SilentlyContinue; Write-Output 'Windows Audio services restarted.'`,
    bluetooth: `Restart-Service -Name bthserv -Force -ErrorAction SilentlyContinue; Write-Output 'Bluetooth Support Service restarted.'`,
    printer: `Stop-Service -Name Spooler -Force -ErrorAction SilentlyContinue; Remove-Item 'C:\\Windows\\System32\\spool\\PRINTERS\\*' -Force -ErrorAction SilentlyContinue; Start-Service -Name Spooler; Write-Output 'Print Spooler cleared & restarted.'`,
    wifi: `Get-NetAdapter | Where-Object { $_.Name -match 'Wi-Fi|Wireless' } | Restart-NetAdapter -Confirm:$false -ErrorAction SilentlyContinue; ipconfig /flushdns; Write-Output 'Wi-Fi adapter restarted & DNS flushed.'`,
    usb: `pnputil /scan-devices; Write-Output 'Rescanned all USB & Plug-and-Play hardware devices.'`,
    gpu_reset: `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class KeySim {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void ResetGpu() {
    byte LWIN=0x5B, CTRL=0x11, SHIFT=0x10, B=0x42;
    keybd_event(LWIN,0,0,UIntPtr.Zero); keybd_event(CTRL,0,0,UIntPtr.Zero); keybd_event(SHIFT,0,0,UIntPtr.Zero); keybd_event(B,0,0,UIntPtr.Zero);
    keybd_event(B,0,2,UIntPtr.Zero); keybd_event(SHIFT,0,2,UIntPtr.Zero); keybd_event(CTRL,0,2,UIntPtr.Zero); keybd_event(LWIN,0,2,UIntPtr.Zero);
  }
}
"@
[KeySim]::ResetGpu()
Write-Output 'GPU Display Driver reset signal (Win+Ctrl+Shift+B) sent!'
`
  };
  if (!map[comp]) return { ok: false, error: 'Unknown hardware troubleshooter' };
  try {
    const out = await runPS(map[comp], 25000);
    return { ok: true, output: out || 'Completed.' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 4. WINDOWS DEFENDER SCANNER
async function runDefenderAction(action) {
  try {
    if (action === 'status') {
      const out = await runPS(`Get-MpComputerStatus | Select-Object AntivirusEnabled, RealTimeProtectionEnabled, AntivirusSignatureVersion, QuickScanEndTime | ConvertTo-Json -Compress`, 10000);
      return { ok: true, status: JSON.parse(out) };
    }
    if (action === 'update') {
      const out = await runPS(`Update-MpSignature; Write-Output 'Windows Defender virus definitions updated!'`, 60000);
      return { ok: true, output: out || 'Updated.' };
    }
    if (action === 'quick_scan') {
      const out = await runPS(`Start-MpScan -ScanType QuickScan; $th = @(Get-MpThreatDetection -ErrorAction SilentlyContinue | Select-Object -First 5); Write-Output "Quick Scan finished! Recent detections: $($th.Count)"`, 240000);
      return { ok: true, output: out || 'Quick Scan completed.' };
    }
    return { ok: false, error: 'Unknown Defender action' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 5. DEEP UNINSTALLER
async function listInstalledApps() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$paths = @(
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
$apps = Get-ItemProperty $paths -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -and $_.UninstallString -and -not $_.SystemComponent } |
  Sort-Object DisplayName -Unique |
  Select-Object -First 80 | ForEach-Object {
    [PSCustomObject]@{
      name = [string]$_.DisplayName
      publisher = [string]$_.Publisher
      version = [string]$_.DisplayVersion
      uninstallString = [string]$_.UninstallString
    }
  }
@($apps) | ConvertTo-Json -Depth 3 -Compress
`;
  try {
    const out = await runPS(ps, 12000);
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (_) {
    return [];
  }
}

async function uninstallApp(uninstallString) {
  if (!uninstallString || typeof uninstallString !== 'string') {
    return { ok: false, error: 'Invalid uninstall command' };
  }
  try {
    const escaped = uninstallString.replace(/'/g, "''");
    await runPS(`Start-Process cmd.exe -ArgumentList '/c ${escaped}'`, 15000);
    return { ok: true, output: 'Uninstaller launched.' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 6. BATTERY DRAIN INSPECTOR
async function inspectBatteryDrain() {
  try {
    const out = await runPS(`powercfg /requests`, 10000);
    return { ok: true, output: out || 'No active wake-locks detected.' };
  } catch (err) {
    return { ok: false, output: err.message };
  }
}

// 7. SCREEN BRIGHTNESS
async function getBrightness() {
  try {
    const out = await runPS(`(Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness`, 6000);
    const val = parseInt(out, 10);
    return Number.isFinite(val) ? val : null;
  } catch (_) {
    return null;
  }
}

async function setBrightness(level) {
  const pct = Math.max(5, Math.min(100, Math.round(Number(level) || 50)));
  try {
    await runPS(`(Get-WmiObject -Namespace root\\wmi -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, ${pct})`, 8000);
    return { ok: true, brightness: pct };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 8. SMART SERVICES OPTIMIZER
const SMART_SERVICES = [
  { name: 'SysMain', ar: 'تحسين تحميل البرامج (SysMain) — يمكن إيقافه لتخفيف ضغط الهارد والرامات', en: 'SysMain (Superfetch) — safe to stop to reduce disk/RAM load' },
  { name: 'DiagTrack', ar: 'تتبع وإرسال بيانات التشخيص لمايكروسوفت (Telemetry)', en: 'Connected User Experiences & Telemetry' },
  { name: 'Spooler', ar: 'خدمة الطباعة (Print Spooler) — يمكن إيقافها لو لا تستخدم طابعة', en: 'Print Spooler — safe to stop if no printer is used' },
  { name: 'WSearch', ar: 'فهرسة البحث في الويندوز (Windows Search)', en: 'Windows Search Indexing' },
  { name: 'MapsBroker', ar: 'مدير الخرائط المحفوظة في الخلفية', en: 'Downloaded Maps Manager' },
  { name: 'Fax', ar: 'خدمة الفاكس القديمة', en: 'Legacy Windows Fax Service' }
];

async function getSmartServices() {
  const names = SMART_SERVICES.map((s) => `'${s.name}'`).join(',');
  try {
    const out = await runPS(`@(Get-Service -Name ${names} -ErrorAction SilentlyContinue | ForEach-Object { [PSCustomObject]@{ name=$_.Name; status=[string]$_.Status; startType=[string]$_.StartType } }) | ConvertTo-Json -Compress`, 10000);
    const list = out ? (Array.isArray(JSON.parse(out)) ? JSON.parse(out) : [JSON.parse(out)]) : [];
    const byName = new Map(list.map((s) => [s.name.toLowerCase(), s]));
    return SMART_SERVICES.map((meta) => {
      const live = byName.get(meta.name.toLowerCase());
      return {
        ...meta,
        status: live ? live.status : 'NotFound',
        startType: live ? live.startType : ''
      };
    });
  } catch (_) {
    return [];
  }
}

async function toggleService(name, start) {
  if (!SMART_SERVICES.some((s) => s.name === name)) {
    return { ok: false, error: 'Service not in safe optimizer list.' };
  }
  const ps = start
    ? `Set-Service -Name '${name}' -StartupType Manual; Start-Service -Name '${name}'`
    : `Stop-Service -Name '${name}' -Force -ErrorAction SilentlyContinue; Set-Service -Name '${name}' -StartupType Disabled`;
  try {
    await runPS(ps, 15000);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 9. PING / SPEED TEST & DNS SWITCHER
async function runPingTest() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$cf = (Test-Connection -ComputerName 1.1.1.1 -Count 2 -ErrorAction SilentlyContinue | Measure-Object -Property ResponseTime -Average).Average
$gg = (Test-Connection -ComputerName 8.8.8.8 -Count 2 -ErrorAction SilentlyContinue | Measure-Object -Property ResponseTime -Average).Average
$dlMbps = $null
try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $wc = New-Object System.Net.WebClient
  $bytes = $wc.DownloadData('https://speed.cloudflare.com/__down?bytes=2000000')
  $sw.Stop()
  if ($bytes.Length -gt 0 -and $sw.Elapsed.TotalSeconds -gt 0) {
    $dlMbps = [math]::Round((($bytes.Length * 8) / $sw.Elapsed.TotalSeconds) / 1000000, 2)
  }
} catch {}
[ordered]@{
  cloudflareMs = if ($cf) { [math]::Round($cf) } else { $null }
  googleMs = if ($gg) { [math]::Round($gg) } else { $null }
  downloadMbps = $dlMbps
} | ConvertTo-Json -Compress
`;
  try {
    const out = await runPS(ps, 25000);
    return { ok: true, ...JSON.parse(out) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function setDnsPreset(preset) {
  let cmd;
  if (preset === 'cloudflare') {
    cmd = `Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.Virtual -eq $false } | ForEach-Object { Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses ('1.1.1.1','1.0.0.1') }`;
  } else if (preset === 'google') {
    cmd = `Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.Virtual -eq $false } | ForEach-Object { Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses ('8.8.8.8','8.8.4.4') }`;
  } else {
    cmd = `Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.Virtual -eq $false } | ForEach-Object { Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ResetServerAddresses }`;
  }
  try {
    await runPS(`${cmd}; ipconfig /flushdns`, 15000);
    return { ok: true, preset };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 10. EXPORT FULL HTML HEALTH REPORT
async function exportHealthReport(stateSnapshot) {
  const reportPath = path.join(os.homedir(), 'Desktop', `ChargeGuard-Health-Report-${Date.now()}.html`);
  const { battery, compatibility, telemetry, network } = stateSnapshot || {};
  const crashes = await analyzeCrashes();
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>ChargeGuard System Health Report</title>
<style>
  body { font-family: Segoe UI, sans-serif; background: #090e1a; color: #f1f5f9; padding: 32px; max-width: 860px; margin: auto; }
  h1 { color: #34d399; margin-bottom: 4px; }
  .card { background: #111b30; border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; padding: 16px 20px; margin: 14px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  td, th { text-align: left; padding: 8px; border-bottom: 1px solid rgba(255,255,255,0.08); font-size: 13px; }
  th { color: #94a3b8; }
</style></head>
<body>
  <h1>⚡ ChargeGuard — PC Health Report</h1>
  <p style="color:#94a3b8;">Generated: ${new Date().toLocaleString()}</p>
  <div class="card">
    <h3>Device & Battery</h3>
    <table>
      <tr><th>Device</th><td>${compatibility ? `${compatibility.manufacturer} ${compatibility.model} (BIOS ${compatibility.biosVersion})` : '--'}</td></tr>
      <tr><th>Battery Level</th><td>${battery ? `${battery.percent}% (Plugged: ${battery.isPluggedIn}, Charging: ${battery.isCharging})` : '--'}</td></tr>
      <tr><th>CPU / RAM / Temp</th><td>CPU ${telemetry ? telemetry.cpuPercent : '--'}% • RAM ${telemetry ? telemetry.ramPercent : '--'}% • Temp ${telemetry && telemetry.tempC != null ? telemetry.tempC + '°C' : '--'}</td></tr>
      <tr><th>Network Today</th><td>${network ? (network.todayTotal / 1048576).toFixed(1) + ' MB' : '0 MB'}</td></tr>
    </table>
  </div>
  <div class="card">
    <h3>Recent Crash / BSOD Events (Last 30 Days)</h3>
    ${crashes.events.length
      ? `<table><tr><th>Time</th><th>Code</th><th>Analysis</th></tr>${crashes.events.map((c) => `<tr><td>${c.time}</td><td>${c.code}</td><td>${c.name} — ${c.en}</td></tr>`).join('')}</table>`
      : '<p style="color:#34d399;">No crashes or BSOD events detected in the last 30 days.</p>'}
  </div>
</body></html>`;
  fs.writeFileSync(reportPath, html, 'utf8');
  return { ok: true, reportPath };
}

module.exports = {
  getStartupApps,
  toggleStartupApp,
  analyzeCrashes,
  fixHardwareComponent,
  runDefenderAction,
  listInstalledApps,
  uninstallApp,
  inspectBatteryDrain,
  getBrightness,
  setBrightness,
  getSmartServices,
  toggleService,
  runPingTest,
  setDnsPreset,
  exportHealthReport
};
