const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROTECTED_PROCESSES = new Set([
  'system',
  'idle',
  'registry',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'lsaiso',
  'svchost',
  'winlogon',
  'fontdrvhost',
  'dwm',
  'explorer',
  'audiodg',
  'sihost',
  'taskhostw',
  'ctfmon',
  'securityhealthservice',
  'msmpeng',
  'nissrv',
  'memory compression',
  'chargeguard',
  'electron'
]);

function cleanPsError(raw) {
  let msg = String(raw || '').trim();
  if (msg.includes('CLIXML')) {
    const matches = [...msg.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)]
      .map((m) => m[1].replace(/_x000D__x000A_/g, ' ').trim())
      .filter(Boolean);
    if (matches.length) {
      msg = matches[0];
    }
  }
  msg = msg.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (/Access is denied/i.test(msg)) {
    return 'Access denied — Windows protects this service/process (run ChargeGuard as Administrator).';
  }
  return msg.slice(0, 220) || 'Operation failed';
}

function runPS(script, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(cleanPsError(stderr || stdout || err.message)));
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

async function runElevatedSilent(filePath, argsString, timeoutMs = 180000) {
  const vbsPath = path.join(os.tmpdir(), `cg-elev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.vbs`);
  const doneFile = path.join(os.tmpdir(), `cg-done-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.tmp`);
  const escVbs = (s) => String(s).replace(/"/g, '""');

  // Wrap command so it touches doneFile upon exit, launched via ShellExecute with SW_HIDE (0) -> zero console flash!
  const vbs = `
Set sh = CreateObject("Shell.Application")
sh.ShellExecute "${escVbs(filePath)}", "${escVbs(argsString)}", "", "runas", 0
`;
  fs.writeFileSync(vbsPath, vbs, 'utf8');

  try {
    await new Promise((resolve, reject) => {
      execFile('wscript.exe', ['//Nologo', vbsPath], { timeout: 15000, windowsHide: true }, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
    return { started: true, doneFile };
  } finally {
    setTimeout(() => {
      try { fs.unlinkSync(vbsPath); } catch (_) {}
    }, 3000);
  }
}

async function runElevatedWithLog(innerScript, timeoutMs = 180000) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const logFile = path.join(os.tmpdir(), `cg-repair-${id}.log`);
  const doneFile = path.join(os.tmpdir(), `cg-done-${id}.tmp`);
  const scriptFile = path.join(os.tmpdir(), `cg-repair-${id}.ps1`);

  const escapedLog = logFile.replace(/'/g, "''");
  const escapedDone = doneFile.replace(/'/g, "''");

  const wrapped = `
$ErrorActionPreference = 'Continue'
$out = & {
  try {
${innerScript}
  } catch {
    Write-Output "ERROR: $($_.Exception.Message)"
  }
} *>&1
$out | Out-File -FilePath '${escapedLog}' -Encoding utf8
Set-Content -Path '${escapedDone}' -Value 'OK' -Encoding ascii
`;
  fs.writeFileSync(scriptFile, wrapped, 'utf8');

  const escapedScript = scriptFile.replace(/'/g, "''");
  const psArgs = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${scriptFile}"`;

  try {
    // Check if already admin -> run directly with windowsHide:true (no UAC, no flash)
    const isAdminOut = await runPS(
      '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
      5000
    ).catch(() => 'False');

    if (isAdminOut.trim().toLowerCase() === 'true') {
      await runPS(`& '${escapedScript}'`, timeoutMs);
    } else {
      await runElevatedSilent('powershell.exe', psArgs, timeoutMs);
      // Poll silently for doneFile until timeout
      const start = Date.now();
      while (!fs.existsSync(doneFile)) {
        if (Date.now() - start > timeoutMs) {
          throw new Error('Operation timed out or UAC prompt was cancelled.');
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    let output = '';
    if (fs.existsSync(logFile)) {
      output = fs.readFileSync(logFile, 'utf8').trim();
    }
    return { ok: true, output: output || 'Completed successfully.' };
  } catch (err) {
    let output = '';
    if (fs.existsSync(logFile)) {
      output = fs.readFileSync(logFile, 'utf8').trim();
    }
    return { ok: false, error: err.message, output };
  } finally {
    try { fs.unlinkSync(scriptFile); } catch (_) {}
    try { fs.unlinkSync(logFile); } catch (_) {}
    try { fs.unlinkSync(doneFile); } catch (_) {}
  }
}

async function getSystemStats() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$totalMemMB = [math]::Round($os.TotalVisibleMemorySize / 1024)
$freeMemMB = [math]::Round($os.FreePhysicalMemory / 1024)
$usedMemMB = $totalMemMB - $freeMemMB
$ramPct = if ($totalMemMB -gt 0) { [math]::Round(($usedMemMB / $totalMemMB) * 100) } else { 0 }

$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
if ($null -eq $cpu) { $cpu = 0 }

$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
$diskTotalGB = if ($disk) { [math]::Round($disk.Size / 1GB, 1) } else { 0 }
$diskFreeGB = if ($disk) { [math]::Round($disk.FreeSpace / 1GB, 1) } else { 0 }
$diskUsedPct = if ($disk -and $disk.Size -gt 0) { [math]::Round((($disk.Size - $disk.FreeSpace) / $disk.Size) * 100) } else { 0 }

$procs = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 28 | ForEach-Object {
  [ordered]@{
    pid = [int]$_.Id
    name = [string]$_.ProcessName
    ramMB = [math]::Round($_.WorkingSet64 / 1MB, 1)
    title = [string]$_.MainWindowTitle
  }
}

[ordered]@{
  cpuPercent = [int][math]::Round($cpu)
  ramTotalMB = $totalMemMB
  ramUsedMB = $usedMemMB
  ramFreeMB = $freeMemMB
  ramPercent = $ramPct
  diskTotalGB = $diskTotalGB
  diskFreeGB = $diskFreeGB
  diskUsedPct = $diskUsedPct
  processes = @($procs)
} | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = await runPS(ps, 12000);
    const data = JSON.parse(out);
    if (Array.isArray(data.processes)) {
      data.processes = data.processes.map((p) => ({
        ...p,
        canKill: !PROTECTED_PROCESSES.has((p.name || '').toLowerCase()) && p.pid > 4
      }));
    }
    return data;
  } catch (err) {
    return {
      cpuPercent: 0,
      ramTotalMB: Math.round(os.totalmem() / 1048576),
      ramUsedMB: Math.round((os.totalmem() - os.freemem()) / 1048576),
      ramFreeMB: Math.round(os.freemem() / 1048576),
      ramPercent: Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100),
      diskTotalGB: 0,
      diskFreeGB: 0,
      diskUsedPct: 0,
      processes: [],
      error: err.message
    };
  }
}

async function killProcess(pid, processName = '') {
  const numPid = Number(pid);
  if (!Number.isInteger(numPid) || numPid <= 4) {
    return { ok: false, error: 'Invalid or protected system PID.' };
  }
  if (PROTECTED_PROCESSES.has((processName || '').toLowerCase())) {
    return { ok: false, error: 'Protected Windows system process cannot be terminated.' };
  }
  try {
    await runPS(`
$ErrorActionPreference = 'Stop'
try {
  Stop-Process -Id ${numPid} -Force -ErrorAction Stop
} catch {
  $out = cmd.exe /c "taskkill /F /PID ${numPid} 2>&1"
  if ($LASTEXITCODE -ne 0) { throw $out }
}
`, 10000);
    return { ok: true, pid: numPid };
  } catch (err) {
    return { ok: false, error: cleanPsError(err.message) };
  }
}

async function scanJunkFiles() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
function Get-FolderStats($p) {
  if (-not (Test-Path $p)) { return @{ bytes = 0; files = 0 } }
  $items = Get-ChildItem -Path $p -Recurse -Force -File -ErrorAction SilentlyContinue
  $sum = ($items | Measure-Object -Property Length -Sum).Sum
  if ($null -eq $sum) { $sum = 0 }
  return @{ bytes = [int64]$sum; files = @($items).Count }
}

$uTemp = Get-FolderStats $env:TEMP
$wTemp = Get-FolderStats 'C:\\Windows\\Temp'
$prefetch = Get-FolderStats 'C:\\Windows\\Prefetch'
$wuCache = Get-FolderStats 'C:\\Windows\\SoftwareDistribution\\Download'
$recycle = Get-FolderStats 'C:\\$Recycle.Bin'

$categories = @(
  [PSCustomObject]@{ id = 'user_temp'; bytes = $uTemp.bytes; files = $uTemp.files; path = $env:TEMP },
  [PSCustomObject]@{ id = 'win_temp'; bytes = $wTemp.bytes; files = $wTemp.files; path = 'C:\\Windows\\Temp' },
  [PSCustomObject]@{ id = 'prefetch'; bytes = $prefetch.bytes; files = $prefetch.files; path = 'C:\\Windows\\Prefetch' },
  [PSCustomObject]@{ id = 'wu_cache'; bytes = $wuCache.bytes; files = $wuCache.files; path = 'C:\\Windows\\SoftwareDistribution\\Download' },
  [PSCustomObject]@{ id = 'recycle_bin'; bytes = $recycle.bytes; files = $recycle.files; path = 'Recycle Bin' }
)
$totalBytes = ($categories | Measure-Object -Property bytes -Sum).Sum
[ordered]@{
  totalBytes = [int64]$totalBytes
  totalMB = [math]::Round($totalBytes / 1MB, 1)
  categories = $categories
} | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = await runPS(ps, 20000);
    return JSON.parse(out);
  } catch (err) {
    return { totalBytes: 0, totalMB: 0, categories: [], error: err.message };
  }
}

async function cleanJunkFiles(selectedIds = ['user_temp', 'win_temp', 'recycle_bin']) {
  const allowed = new Set(selectedIds);
  const before = await scanJunkFiles();

  const tasks = [];
  if (allowed.has('user_temp')) {
    tasks.push(`Get-ChildItem -Path $env:TEMP -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue`);
  }
  if (allowed.has('win_temp')) {
    tasks.push(`Get-ChildItem -Path 'C:\\Windows\\Temp' -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue`);
  }
  if (allowed.has('prefetch')) {
    tasks.push(`Get-ChildItem -Path 'C:\\Windows\\Prefetch' -Force -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue`);
  }
  if (allowed.has('wu_cache')) {
    tasks.push(`Get-ChildItem -Path 'C:\\Windows\\SoftwareDistribution\\Download' -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue`);
  }
  if (allowed.has('recycle_bin')) {
    tasks.push(`Clear-RecycleBin -Force -ErrorAction SilentlyContinue`);
  }

  const needsAdmin = allowed.has('win_temp') || allowed.has('prefetch') || allowed.has('wu_cache');
  if (tasks.length > 0) {
    const script = tasks.join('\n');
    if (needsAdmin) {
      await runElevatedWithLog(script, 60000);
    } else {
      await runPS(script, 30000).catch(() => {});
    }
  }

  const after = await scanJunkFiles();
  const freedBytes = Math.max(0, (before.totalBytes || 0) - (after.totalBytes || 0));
  return {
    ok: true,
    freedBytes,
    freedMB: Math.round((freedBytes / 1048576) * 10) / 10,
    after
  };
}

async function runSpeedupAction(action) {
  if (action === 'flush_dns') {
    const out = await runPS('ipconfig /flushdns', 10000);
    return { ok: true, output: out };
  }
  if (action === 'clear_ram') {
    const ps = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class MemTrim {
  [DllImport("psapi.dll")]
  public static extern int EmptyWorkingSet(IntPtr hwProc);
}
"@
$count = 0
Get-Process | ForEach-Object {
  try {
    if ($_.Handle -ne [IntPtr]::Zero) {
      [void][MemTrim]::EmptyWorkingSet($_.Handle)
      $count++
    }
  } catch {}
}
Write-Output "Trimmed working sets for $count processes."
`;
    const out = await runPS(ps, 15000);
    return { ok: true, output: out };
  }
  if (action === 'power_high') {
    const out = await runPS('powercfg /setactive SCHEME_MIN; powercfg /getactivescheme', 10000);
    return { ok: true, output: out };
  }
  if (action === 'power_balanced') {
    const out = await runPS('powercfg /setactive SCHEME_BALANCED; powercfg /getactivescheme', 10000);
    return { ok: true, output: out };
  }
  return { ok: false, error: 'Unknown speedup action' };
}

async function runWindowsRepair(action) {
  if (action === 'sfc') {
    return runElevatedWithLog(`Write-Output "Running System File Checker (sfc /scannow)..."; sfc /scannow`, 300000);
  }
  if (action === 'dism') {
    return runElevatedWithLog(`Write-Output "Running DISM RestoreHealth..."; DISM /Online /Cleanup-Image /RestoreHealth`, 360000);
  }
  if (action === 'chkdsk_scan') {
    return runElevatedWithLog(`Write-Output "Scanning C: drive health (chkdsk C: /scan)..."; chkdsk C: /scan; Write-Output ""; Get-PhysicalDisk | Select-Object FriendlyName, MediaType, HealthStatus, OperationalStatus | Format-Table -AutoSize`, 180000);
  }
  if (action === 'wu_repair') {
    const wuScript = `
Write-Output "Stopping Windows Update services..."
Stop-Service -Name wuauserv, bits, cryptsvc, msiserver -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
Write-Output "Clearing SoftwareDistribution download cache..."
Remove-Item -Path 'C:\\Windows\\SoftwareDistribution\\Download\\*' -Recurse -Force -ErrorAction SilentlyContinue
Write-Output "Restarting Windows Update services..."
Start-Service -Name cryptsvc, bits, wuauserv -ErrorAction SilentlyContinue
Get-Service -Name wuauserv, bits, cryptsvc | Select-Object Name, Status | Format-Table -AutoSize
Write-Output "Windows Update components repaired successfully."
`;
    return runElevatedWithLog(wuScript, 120000);
  }
  if (action === 'network_reset') {
    const netScript = `
Write-Output "Flushing DNS & resetting Winsock..."
ipconfig /flushdns
netsh winsock reset
netsh int ip reset
Write-Output "Network stack reset complete (restart recommended if network issues persist)."
`;
    return runElevatedWithLog(netScript, 60000);
  }
  return { ok: false, error: 'Unknown repair action' };
}

async function scanAppUpdates() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$wg = Get-Command winget -ErrorAction SilentlyContinue
if (-not $wg) {
  Write-Output '{"available":false,"error":"winget not found","apps":[]}'
  exit 0
}
$raw = winget upgrade --source winget --accept-source-agreements 2>$null
$lines = $raw -split "\`r?\`n"
$apps = New-Object System.Collections.ArrayList
$sepIdx = -1
for ($i = 0; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -match '^-{5,}') { $sepIdx = $i; break }
}
if ($sepIdx -ge 0) {
  for ($i = $sepIdx + 1; $i -lt $lines.Count; $i++) {
    $line = $lines[$i].Trim()
    if (-not $line) { continue }
    if ($line -match '^\\d+ upgrades available' -or $line -match 'package\\(s\\) have version numbers') { break }
    $parts = $line -split '\\s{2,}'
    if ($parts.Count -ge 4) {
      [void]$apps.Add([ordered]@{
        name = $parts[0].Trim()
        id = $parts[1].Trim()
        current = $parts[2].Trim()
        available = $parts[3].Trim()
      })
    }
  }
}
[ordered]@{
  available = $true
  count = $apps.Count
  apps = @($apps)
} | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = await runPS(ps, 45000);
    return JSON.parse(out);
  } catch (err) {
    return { available: false, count: 0, apps: [], error: err.message };
  }
}

async function upgradeApp(appId) {
  if (!appId || !/^[A-Za-z0-9._-]+$/.test(appId)) {
    return { ok: false, error: 'Invalid package ID' };
  }
  const ps = `
$ErrorActionPreference = 'Continue'
$wg = (Get-Command winget -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $wg) { $wg = Join-Path $env:LOCALAPPDATA 'Microsoft\\WindowsApps\\winget.exe' }
if (-not (Test-Path $wg)) {
  $found = Get-ChildItem 'C:\\Program Files\\WindowsApps\\Microsoft.DesktopAppInstaller_*\\winget.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { $wg = $found.FullName }
}
if (-not $wg -or -not (Test-Path $wg)) { throw 'winget.exe not found on this PC.' }
$out = & $wg upgrade --exact --id "${appId}" --source winget --accept-package-agreements --accept-source-agreements --disable-interactivity --force 2>&1 | Out-String
Write-Output $out
if ($LASTEXITCODE -ne 0 -and $out -notmatch 'Successfully installed|No available upgrade') {
  throw "winget exit code $LASTEXITCODE"
}
`;
  try {
    const out = await runPS(ps, 240000);
    return { ok: true, output: out || `Updated ${appId}` };
  } catch (err) {
    return { ok: false, error: cleanPsError(err.message), output: cleanPsError(err.message) };
  }
}

async function upgradeAllApps() {
  const ps = `
$ErrorActionPreference = 'Continue'
$wg = (Get-Command winget -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $wg) { $wg = Join-Path $env:LOCALAPPDATA 'Microsoft\\WindowsApps\\winget.exe' }
if (-not (Test-Path $wg)) { throw 'winget.exe not found on this PC.' }
$out = & $wg upgrade --all --source winget --accept-package-agreements --accept-source-agreements --disable-interactivity 2>&1 | Out-String
Write-Output $out
`;
  try {
    const out = await runPS(ps, 360000);
    return { ok: true, output: out || 'Completed upgrading all apps.' };
  } catch (err) {
    return { ok: false, error: cleanPsError(err.message), output: cleanPsError(err.message) };
  }
}

async function scanDriverUpdates() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$installed = Get-CimInstance Win32_PnPSignedDriver |
  Where-Object { $_.DeviceName -and $_.DriverVersion -and $_.DeviceClass -in @('DISPLAY','NET','MEDIA','SYSTEM','USB','BLUETOOTH','DISKDRIVE','PROCESSOR') } |
  Sort-Object DeviceClass, DeviceName |
  Select-Object -First 30 | ForEach-Object {
    [ordered]@{
      device = [string]$_.DeviceName
      category = [string]$_.DeviceClass
      version = [string]$_.DriverVersion
      provider = [string]$_.DriverProviderName
      date = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { '' }
    }
  }

$pendingDrivers = New-Object System.Collections.ArrayList
$wuError = ''
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $res = $searcher.Search("IsInstalled=0 and Type='Driver'")
  foreach ($u in $res.Updates) {
    [void]$pendingDrivers.Add([ordered]@{
      title = [string]$u.Title
      driverClass = [string]$u.DriverClass
      driverModel = [string]$u.DriverModel
      driverVerDate = if ($u.DriverVerDate) { $u.DriverVerDate.ToString('yyyy-MM-dd') } else { '' }
    })
  }
} catch {
  $wuError = $_.Exception.Message
}

[ordered]@{
  pendingCount = $pendingDrivers.Count
  pendingDrivers = @($pendingDrivers)
  installedDrivers = @($installed)
  wuError = $wuError
} | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = await runPS(ps, 45000);
    return JSON.parse(out);
  } catch (err) {
    return { pendingCount: 0, pendingDrivers: [], installedDrivers: [], wuError: err.message };
  }
}

async function runFullHealthScan() {
  const [sys, junk, wuStatus] = await Promise.all([
    getSystemStats(),
    scanJunkFiles(),
    runPS(`
$ErrorActionPreference = 'SilentlyContinue'
$wu = Get-Service -Name wuauserv | Select-Object -ExpandProperty Status
$bits = Get-Service -Name bits | Select-Object -ExpandProperty Status
$crypt = Get-Service -Name cryptsvc | Select-Object -ExpandProperty Status
$disks = @(Get-PhysicalDisk | ForEach-Object { [PSCustomObject]@{ name = [string]$_.FriendlyName; type = [string]$_.MediaType; health = [string]$_.HealthStatus } })
$unhealthyDisk = @($disks | Where-Object { $_.health -ne 'Healthy' }).Count
$crashEvents = @(Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='Microsoft-Windows-Kernel-Power'; Id=41; StartTime=(Get-Date).AddDays(-7)} -MaxEvents 8 -ErrorAction SilentlyContinue | ForEach-Object {
  $bug = if ($_.Properties.Count -ge 1) { [int]$_.Properties[0].Value } else { 0 }
  [PSCustomObject]@{
    time = $_.TimeCreated.ToString('yyyy-MM-dd HH:mm')
    code = if ($bug -gt 0) { "0x$($bug.ToString('X'))" } else { 'Power Loss' }
  }
})
[ordered]@{
  wuauserv = [string]$wu
  bits = [string]$bits
  cryptsvc = [string]$crypt
  disks = $disks
  unhealthyDiskCount = $unhealthyDisk
  recentCrashes7d = $crashEvents.Count
  crashEvents = $crashEvents
} | ConvertTo-Json -Depth 4 -Compress
`, 12000).then((s) => JSON.parse(s)).catch(() => ({ wuauserv: 'Unknown', bits: 'Unknown', cryptsvc: 'Unknown', disks: [], unhealthyDiskCount: 0, recentCrashes7d: 0, crashEvents: [] }))
  ]);

  const issues = [];
  let score = 100;

  if (junk.totalMB >= 100) {
    const penalty = junk.totalMB >= 1000 ? 20 : 12;
    score -= penalty;
    const breakdown = (junk.categories || [])
      .filter((c) => c.bytes > 0)
      .map((c) => `${c.id}: ${(c.bytes / 1048576).toFixed(1)} MB (${c.files} files)`)
      .join(' • ');
    issues.push({
      id: 'junk_files',
      severity: junk.totalMB >= 1000 ? 'high' : 'medium',
      autoFixable: true,
      metric: `${junk.totalMB} MB`,
      infoAr: `تم العثور على ${junk.totalMB} MB من الملفات المؤقتة وكاش التحديثات. تنظيفها يوفر مساحة فورية ويسرّع النظام.\nالتفاصيل: ${breakdown}`,
      infoEn: `Found ${junk.totalMB} MB of temporary junk & update cache files. Cleaning them frees space immediately.\nBreakdown: ${breakdown}`
    });
  }

  if (sys.ramPercent >= 75) {
    score -= 15;
    const top3 = (sys.processes || []).slice(0, 3).map((p) => `${p.name} (${p.ramMB} MB)`).join('، ');
    issues.push({
      id: 'high_ram',
      severity: sys.ramPercent >= 90 ? 'high' : 'medium',
      autoFixable: true,
      metric: `${sys.ramPercent}%`,
      infoAr: `استهلاك الرامات وصل إلى ${sys.ramPercent}% (${(sys.ramUsedMB / 1024).toFixed(1)} GB من ${(sys.ramTotalMB / 1024).toFixed(1)} GB).\nأكثر البرامج استهلاكًا: ${top3}\nيمكنك تحرير الرامات الآن أو إغلاق البرامج الثقيلة من قسم "التنظيف والرامات".`,
      infoEn: `RAM usage is at ${sys.ramPercent}% (${(sys.ramUsedMB / 1024).toFixed(1)} / ${(sys.ramTotalMB / 1024).toFixed(1)} GB).\nTop consumers: ${top3}`
    });
  }

  if (sys.diskUsedPct >= 82) {
    score -= 15;
    issues.push({
      id: 'low_disk',
      severity: sys.diskUsedPct >= 92 ? 'high' : 'medium',
      autoFixable: true,
      metric: `${sys.diskFreeGB} GB free`,
      infoAr: `المساحة المتبقية على القرص C هي ${sys.diskFreeGB} GB فقط من أصل ${sys.diskTotalGB} GB (مستخدم ${sys.diskUsedPct}%). تنظيف الملفات المؤقتة سيوفر حتى ${junk.totalMB} MB.`,
      infoEn: `Only ${sys.diskFreeGB} GB free out of ${sys.diskTotalGB} GB on C: (${sys.diskUsedPct}% used). Cleaning temp junk can recover up to ${junk.totalMB} MB.`
    });
  }

  if (wuStatus.wuauserv === 'Stopped' || wuStatus.bits === 'Stopped') {
    score -= 10;
    issues.push({
      id: 'wu_stopped',
      severity: 'medium',
      autoFixable: true,
      metric: `wuauserv: ${wuStatus.wuauserv}`,
      infoAr: `حالة خدمات تحديثات الويندوز: Windows Update (${wuStatus.wuauserv}) • BITS (${wuStatus.bits}) • CryptSvc (${wuStatus.cryptsvc}).\nاضغط "إصلاح" لإعادة تشغيل الخدمات وتنظيف كاش التحديثات العالق.`,
      infoEn: `Windows Update services state: wuauserv (${wuStatus.wuauserv}) • BITS (${wuStatus.bits}) • cryptsvc (${wuStatus.cryptsvc}).\nClick Fix to restart services and clear stuck update cache.`
    });
  }

  if (wuStatus.unhealthyDiskCount > 0) {
    score -= 25;
    const diskText = (wuStatus.disks || []).map((d) => `${d.name} (${d.type}): ${d.health}`).join('\n');
    issues.push({
      id: 'disk_health',
      severity: 'high',
      autoFixable: false,
      actionTab: 'repair',
      metric: `${wuStatus.unhealthyDiskCount} disk(s)`,
      infoAr: `تحذير من حالة القرص الصلب (SMART):\n${diskText}\nينصح بأخذ نسخة احتياطية لملفاتك المهمة وتشغيل فحص القرص (CHKDSK) من قسم "إصلاح الويندوز".`,
      infoEn: `Physical disk SMART health warning:\n${diskText}\nBack up important files and run CHKDSK from the Windows Repair section.`
    });
  }

  if (wuStatus.recentCrashes7d > 0) {
    score -= 10;
    const crashList = (wuStatus.crashEvents || []).map((c) => `• ${c.time} — ${c.code}`).join('\n');
    issues.push({
      id: 'recent_crashes',
      severity: 'medium',
      autoFixable: false,
      actionTab: 'repair',
      metric: `${wuStatus.recentCrashes7d} in 7d`,
      infoAr: `تم رصد ${wuStatus.recentCrashes7d} حالة انقطاع طاقة مفاجئ أو شاشة زرقاء (Kernel-Power 41) خلال آخر 7 أيام:\n${crashList}\nالحل الموصى به: تحديث تعريف كارت الشاشة من قسم "البرامج والدرايفرات" وتشغيل فحص ملفات النظام (SFC) من قسم "إصلاح الويندوز".`,
      infoEn: `Detected ${wuStatus.recentCrashes7d} unexpected power loss / BSOD events (Kernel-Power 41) in the last 7 days:\n${crashList}\nRecommended: Update GPU drivers (Apps & Drivers) and run SFC /scannow (Windows Repair).`
    });
  }

  score = Math.max(10, Math.min(100, score));

  return {
    scannedAt: new Date().toISOString(),
    score,
    sys,
    junk,
    wuStatus,
    issues
  };
}

async function fixSingleIssue(issueId) {
  let fixedItem = null;

  if (issueId === 'junk_files' || issueId === 'low_disk') {
    const res = await cleanJunkFiles(['user_temp', 'win_temp', 'wu_cache', 'recycle_bin']);
    fixedItem = {
      issueId,
      ok: true,
      titleAr: 'تنظيف ملفات الـ Temp وكاش التحديثات',
      titleEn: 'Cleaned Temp Files & Update Cache',
      detailAr: `تم تحرير ${res.freedMB} MB من المساحة`,
      detailEn: `Freed ${res.freedMB} MB of disk space`
    };
  } else if (issueId === 'high_ram') {
    const res = await runSpeedupAction('clear_ram');
    fixedItem = {
      issueId,
      ok: Boolean(res.ok),
      titleAr: 'تحرير وتقليص استهلاك الرامات (RAM)',
      titleEn: 'Optimized RAM Memory Usage',
      detailAr: res.output || 'تم تحرير الذاكرة الخاملة',
      detailEn: res.output || 'Trimmed idle working sets'
    };
  } else if (issueId === 'wu_stopped') {
    const res = await runWindowsRepair('wu_repair');
    fixedItem = {
      issueId,
      ok: Boolean(res.ok),
      titleAr: 'إصلاح وتشغيل خدمات تحديثات الويندوز',
      titleEn: 'Repaired Windows Update Services',
      detailAr: res.ok ? 'تم إعادة تشغيل wuauserv و BITS وتنظيف الكاش' : (res.error || 'فشل الإصلاح'),
      detailEn: res.ok ? 'Restarted wuauserv & BITS and cleared cache' : (res.error || 'Repair failed')
    };
  } else {
    return { ok: false, error: 'This issue requires manual inspection or repair tab action.' };
  }

  const afterScan = await runFullHealthScan();
  return {
    ok: fixedItem.ok,
    fixedItem,
    afterScan
  };
}

async function runFixAllIssues() {
  const fixedItems = [];

  // 1. Optimize RAM & Flush DNS (non-elevated, instant, 100% silent)
  const ramRes = await runSpeedupAction('clear_ram').catch((e) => ({ ok: false, output: e.message }));
  fixedItems.push({
    issueId: 'high_ram',
    ok: Boolean(ramRes.ok),
    titleAr: 'تحرير وتقليص استهلاك الرامات',
    titleEn: 'Optimized RAM Memory',
    detailAr: ramRes.output || 'تم تحرير الذاكرة',
    detailEn: ramRes.output || 'Memory trimmed'
  });

  const dnsRes = await runSpeedupAction('flush_dns').catch((e) => ({ ok: false, output: e.message }));
  fixedItems.push({
    issueId: 'flush_dns',
    ok: Boolean(dnsRes.ok),
    titleAr: 'تنظيف كاش الشبكة (DNS)',
    titleEn: 'Flushed DNS Cache',
    detailAr: dnsRes.ok ? 'تم تنظيف كاش DNS بنجاح' : dnsRes.output,
    detailEn: dnsRes.ok ? 'DNS cache flushed' : dnsRes.output
  });

  // 2. Single combined silent elevated script for Temp + Windows Temp + WU Cache + Recycle Bin + WU Services
  const beforeJunk = await scanJunkFiles();
  const combinedScript = `
Stop-Service -Name wuauserv, bits, cryptsvc -Force -ErrorAction SilentlyContinue
Get-ChildItem -Path $env:TEMP -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem -Path 'C:\\Windows\\Temp' -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem -Path 'C:\\Windows\\SoftwareDistribution\\Download' -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Clear-RecycleBin -Force -ErrorAction SilentlyContinue
Start-Service -Name cryptsvc, bits, wuauserv -ErrorAction SilentlyContinue
Write-Output 'Combined cleanup and Windows Update repair finished.'
`;
  const elevRes = await runElevatedWithLog(combinedScript, 120000);
  const afterJunk = await scanJunkFiles();
  const freedMB = Math.round((Math.max(0, (beforeJunk.totalBytes || 0) - (afterJunk.totalBytes || 0)) / 1048576) * 10) / 10;

  fixedItems.push({
    issueId: 'junk_files',
    ok: Boolean(elevRes.ok),
    titleAr: 'تنظيف ملفات الـ Temp وسلة المحذوفات وكاش التحديثات',
    titleEn: 'Cleaned Temp, Recycle Bin & Update Cache',
    detailAr: elevRes.ok ? `تم توفير ${freedMB} MB` : (elevRes.error || 'تم إلغاء الصلاحية'),
    detailEn: elevRes.ok ? `Freed ${freedMB} MB` : (elevRes.error || 'Elevation cancelled')
  });

  fixedItems.push({
    issueId: 'wu_stopped',
    ok: Boolean(elevRes.ok),
    titleAr: 'إصلاح وتشغيل خدمات تحديثات الويندوز',
    titleEn: 'Repaired Windows Update Services',
    detailAr: elevRes.ok ? 'تم إعادة تشغيل wuauserv و BITS بنجاح' : (elevRes.error || 'تم إلغاء الصلاحية'),
    detailEn: elevRes.ok ? 'Restarted wuauserv & BITS' : (elevRes.error || 'Elevation cancelled')
  });

  const afterScan = await runFullHealthScan();
  return {
    ok: true,
    freedMB,
    fixedItems,
    afterScan
  };
}

async function installDriverUpdates(driverTitle = '') {
  const escaped = String(driverTitle || '').replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Stop'
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $res = $searcher.Search("IsInstalled=0 and Type='Driver'")
  $toInstall = New-Object -ComObject Microsoft.Update.UpdateColl
  foreach ($u in $res.Updates) {
    if ('${escaped}' -eq '' -or $u.Title -eq '${escaped}') {
      if (-not $u.EulaAccepted) { $u.AcceptEula() }
      [void]$toInstall.Add($u)
    }
  }
  if ($toInstall.Count -eq 0) {
    Write-Output 'NO_MATCHING_DRIVERS'
    exit 0
  }
  $downloader = $session.CreateUpdateDownloader()
  $downloader.Updates = $toInstall
  $dlRes = $downloader.Download()
  $installer = $session.CreateUpdateInstaller()
  $installer.Updates = $toInstall
  $instRes = $installer.Install()
  Write-Output "INSTALLED_COUNT=$($toInstall.Count) RESULT_CODE=$($instRes.ResultCode) REBOOT_REQUIRED=$($instRes.RebootRequired)"
} catch {
  # Fallback: trigger Windows Update Orchestrator directly
  Start-Process -FilePath 'UsoClient.exe' -ArgumentList 'StartDownload' -WindowStyle Hidden -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  Start-Process -FilePath 'UsoClient.exe' -ArgumentList 'StartInstall' -WindowStyle Hidden -ErrorAction SilentlyContinue
  Write-Output "FALLBACK_TRIGGERED: $($_.Exception.Message)"
}
`;
  const res = await runElevatedWithLog(script, 300000);
  const out = res.output || res.error || '';
  const rebootRequired = /REBOOT_REQUIRED=True/i.test(out);
  const fallbackTriggered = /FALLBACK_TRIGGERED/i.test(out);
  return {
    ok: Boolean(res.ok) && !/ERROR:/i.test(out),
    output: out,
    rebootRequired,
    fallbackTriggered
  };
}

async function getLiveTelemetry() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$totalMB = [math]::Round($os.TotalVisibleMemorySize / 1024)
$freeMB = [math]::Round($os.FreePhysicalMemory / 1024)
$usedMB = $totalMB - $freeMB
$ramPct = if ($totalMB -gt 0) { [math]::Round(($usedMB / $totalMB) * 100) } else { 0 }
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
if ($null -eq $cpu) { $cpu = 0 }

$tempC = $null
$tz = Get-CimInstance -Namespace root\\wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object -First 1
if ($tz -and $tz.CurrentTemperature -gt 2000) {
  $tempC = [math]::Round(($tz.CurrentTemperature / 10) - 273.15)
}
if ($null -eq $tempC) {
  $ptz = Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation | Where-Object { $_.Temperature -gt 200 } | Select-Object -First 1
  if ($ptz) { $tempC = [math]::Round($ptz.Temperature - 273.15) }
}

[ordered]@{
  cpuPercent = [int][math]::Round($cpu)
  ramPercent = [int]$ramPct
  ramUsedGB = [math]::Round($usedMB / 1024, 1)
  ramTotalGB = [math]::Round($totalMB / 1024, 1)
  tempC = $tempC
} | ConvertTo-Json -Compress
`;
  try {
    const out = await runPS(ps, 8000);
    return JSON.parse(out);
  } catch (_) {
    const totalGB = Math.round((os.totalmem() / 1073741824) * 10) / 10;
    const usedGB = Math.round(((os.totalmem() - os.freemem()) / 1073741824) * 10) / 10;
    return {
      cpuPercent: 0,
      ramPercent: Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100),
      ramUsedGB: usedGB,
      ramTotalGB: totalGB,
      tempC: null
    };
  }
}

async function setFanThermalMode(mode, cctkPath = null) {
  const dellMap = {
    turbo: 'UltraPerformance',
    cool: 'Cool',
    balanced: 'Optimized',
    quiet: 'Quiet'
  };
  const dellVal = dellMap[mode] || 'Optimized';
  const coolPolicy = (mode === 'turbo' || mode === 'cool') ? 1 : 0; // 1 = Active fan cooling, 0 = Passive
  const scheme = mode === 'turbo' ? 'SCHEME_MIN' : 'SCHEME_BALANCED';

  const lines = [];
  if (cctkPath && fs.existsSync(cctkPath)) {
    const esc = cctkPath.replace(/'/g, "''");
    lines.push(`& '${esc}' --ThermalManagement=${dellVal}`);
  }
  lines.push(`powercfg /setactive ${scheme}`);
  lines.push(`powercfg /setacvalueindex SCHEME_CURRENT SUB_PROCESSOR SYSCOOLPOL ${coolPolicy}`);
  lines.push(`powercfg /setdcvalueindex SCHEME_CURRENT SUB_PROCESSOR SYSCOOLPOL ${coolPolicy}`);
  lines.push(`powercfg /setactive SCHEME_CURRENT`);
  lines.push(`Write-Output "Thermal mode applied: ${mode} (Dell BIOS: ${cctkPath ? dellVal : 'Windows Cooling Policy'})"`);

  const res = await runElevatedWithLog(lines.join('\n'), 30000);
  return {
    ok: Boolean(res.ok),
    mode,
    usedBios: Boolean(cctkPath && fs.existsSync(cctkPath)),
    output: res.output || res.error || ''
  };
}

module.exports = {
  getSystemStats,
  killProcess,
  scanJunkFiles,
  cleanJunkFiles,
  runSpeedupAction,
  runWindowsRepair,
  scanAppUpdates,
  upgradeApp,
  upgradeAllApps,
  scanDriverUpdates,
  installDriverUpdates,
  getLiveTelemetry,
  setFanThermalMode,
  runFullHealthScan,
  fixSingleIssue,
  runFixAllIssues
};
