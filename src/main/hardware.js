const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function runElevatedSilentExe(filePath, argsString) {
  const vbsPath = path.join(os.tmpdir(), `cg-hw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.vbs`);
  const escVbs = (s) => String(s).replace(/"/g, '""');
  const vbs = `
Set sh = CreateObject("Shell.Application")
sh.ShellExecute "${escVbs(filePath)}", "${escVbs(argsString)}", "", "runas", 0
`;
  fs.writeFileSync(vbsPath, vbs, 'utf8');
  return new Promise((resolve, reject) => {
    execFile('wscript.exe', ['//Nologo', vbsPath], { timeout: 15000, windowsHide: true }, (err) => {
      setTimeout(() => { try { fs.unlinkSync(vbsPath); } catch (_) {} }, 3000);
      if (err) return reject(err);
      resolve();
    });
  });
}

function runPowerShell(script, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error((stderr || err.message || 'PowerShell execution failed').trim()));
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

function findDellCctkPath() {
  const candidates = [
    'C:\\Program Files (x86)\\Dell\\Command Configure\\X86_64\\cctk.exe',
    'C:\\Program Files\\Dell\\Command Configure\\X86_64\\cctk.exe',
    'C:\\Program Files (x86)\\Dell\\Command Configure\\X86\\cctk.exe',
    'C:\\Program Files\\Dell\\Command Configure\\X86\\cctk.exe'
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) {
      // ignore
    }
  }
  return null;
}

async function getBatteryStatus() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$res = [ordered]@{
  hasBattery = $false
  percent = 0
  isPluggedIn = $false
  isCharging = $false
  isDischarging = $false
  batteryStatusCode = 0
  estimatedMinutes = $null
  designCapacity = $null
  fullChargeCapacity = $null
  remainingCapacity = $null
  healthPercent = $null
  voltageMv = $null
  rateMw = $null
  name = ''
}

$b = Get-CimInstance -ClassName Win32_Battery | Select-Object -First 1
if (-not $b) {
  $b = Get-WmiObject -Class Win32_Battery | Select-Object -First 1
}

if ($b) {
  $res.hasBattery = $true
  $res.percent = [int]$b.EstimatedChargeRemaining
  $res.batteryStatusCode = [int]$b.BatteryStatus
  $res.name = [string]$b.Name
  # BatteryStatus: 1=Discharging, 2=AC/Not Charging, 3=Fully Charged, 6=Charging, 7=Charging+High, 8=Charging+Low, 9=Charging+Critical
  $code = [int]$b.BatteryStatus
  if ($code -in 2,3,6,7,8,9) { $res.isPluggedIn = $true }
  if ($code -in 6,7,8,9) { $res.isCharging = $true }
  if ($code -eq 1) { $res.isDischarging = $true }
  if ($b.EstimatedRunTime -and $b.EstimatedRunTime -lt 71582788 -and $b.EstimatedRunTime -gt 0) {
    $res.estimatedMinutes = [int]$b.EstimatedRunTime
  }
}

$wStatus = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStatus | Select-Object -First 1
if ($wStatus) {
  $res.hasBattery = $true
  $res.isPluggedIn = [bool]$wStatus.PowerOnline
  $res.isCharging = [bool]$wStatus.Charging
  $res.isDischarging = [bool]$wStatus.Discharging
  if ($wStatus.Voltage) { $res.voltageMv = [int]$wStatus.Voltage }
  if ($wStatus.RemainingCapacity) { $res.remainingCapacity = [int]$wStatus.RemainingCapacity }
  if ($wStatus.ChargeRate -gt 0) { $res.rateMw = [int]$wStatus.ChargeRate }
  elseif ($wStatus.DischargeRate -gt 0) { $res.rateMw = -[int]$wStatus.DischargeRate }
}

$wStatic = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStaticData | Select-Object -First 1
$wFull = Get-CimInstance -Namespace root\\wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1
if ($wStatic -and $wStatic.DesignedCapacity -gt 0) {
  $res.designCapacity = [int]$wStatic.DesignedCapacity
}
if ($wFull -and $wFull.FullChargedCapacity -gt 0) {
  $res.fullChargeCapacity = [int]$wFull.FullChargedCapacity
}
if ($res.designCapacity -and $res.fullChargeCapacity) {
  $hp = [math]::Round(($res.fullChargeCapacity / $res.designCapacity) * 100)
  if ($hp -gt 100) { $hp = 100 }
  $res.healthPercent = $hp
}

$res | ConvertTo-Json -Compress
`;

  try {
    const out = await runPowerShell(ps, 10000);
    if (!out) {
      return { hasBattery: false, percent: 0, isPluggedIn: true, isCharging: false, isDischarging: false, error: 'Empty response' };
    }
    return JSON.parse(out);
  } catch (err) {
    return {
      hasBattery: false,
      percent: 0,
      isPluggedIn: false,
      isCharging: false,
      isDischarging: false,
      error: err.message
    };
  }
}

async function scanCompatibility() {
  const cctkPath = findDellCctkPath();

  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$info = [ordered]@{
  manufacturer = ''
  model = ''
  family = ''
  biosVendor = ''
  biosVersion = ''
  osVersion = [System.Environment]::OSVersion.VersionString
  isAdmin = $false
  hasBattery = $false
  dellWmiAvailable = $false
  dellBiosProviderAvailable = $false
  dellPowerManagerInstalled = $false
  asusWmiAvailable = $false
  lenovoWmiAvailable = $false
  currentBiosChargeCfg = ''
}

try {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $info.isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch {}

$reg = Get-ItemProperty 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\BIOS'
if ($reg) {
  $info.manufacturer = [string]$reg.SystemManufacturer
  $info.model = [string]$reg.SystemProductName
  $info.family = [string]$reg.SystemFamily
  $info.biosVendor = [string]$reg.BIOSVendor
  $info.biosVersion = [string]$reg.BIOSVersion
}

$cs = Get-CimInstance Win32_ComputerSystem
if ($cs) {
  if ($cs.Manufacturer) { $info.manufacturer = [string]$cs.Manufacturer }
  if ($cs.Model) { $info.model = [string]$cs.Model }
  if ($cs.SystemFamily) { $info.family = [string]$cs.SystemFamily }
}

$bat = Get-CimInstance Win32_Battery | Select-Object -First 1
if ($bat) { $info.hasBattery = $true }

$dcim = Get-CimInstance -Namespace root\\dcim\\sysman -ClassName DCIM_BIOSService | Select-Object -First 1
if ($dcim) { $info.dellWmiAvailable = $true }

$mod = Get-Module -ListAvailable -Name DellBIOSProvider | Select-Object -First 1
if ($mod) { $info.dellBiosProviderAvailable = $true }

if ((Test-Path 'C:\\Program Files\\Dell\\PowerManager') -or (Test-Path 'C:\\Program Files\\Dell\\DellOptimizer')) {
  $info.dellPowerManagerInstalled = $true
}

$asus = Get-CimInstance -Namespace root\\wmi -ClassName AsusAtkWmi_WMNB | Select-Object -First 1
if ($asus) { $info.asusWmiAvailable = $true }

$lenovo = Get-CimInstance -Namespace root\\WMI -ClassName Lenovo_SetBiosSetting | Select-Object -First 1
if ($lenovo) { $info.lenovoWmiAvailable = $true }

$info | ConvertTo-Json -Compress
`;

  let sys = {
    manufacturer: 'Unknown',
    model: 'Unknown',
    family: '',
    biosVendor: '',
    biosVersion: '',
    osVersion: process.platform,
    isAdmin: false,
    hasBattery: false,
    dellWmiAvailable: false,
    dellBiosProviderAvailable: false,
    dellPowerManagerInstalled: false,
    asusWmiAvailable: false,
    lenovoWmiAvailable: false,
    currentBiosChargeCfg: ''
  };

  try {
    const out = await runPowerShell(ps, 12000);
    if (out) sys = { ...sys, ...JSON.parse(out) };
  } catch (err) {
    sys.scanError = err.message;
  }

  // Try reading current Dell CCTK PrimaryBattChargeCfg if installed
  if (cctkPath) {
    try {
      const cfgOut = await new Promise((resolve) => {
        execFile(cctkPath, ['--PrimaryBattChargeCfg'], { timeout: 6000, windowsHide: true }, (err, stdout) => {
          resolve(err ? '' : (stdout || '').trim());
        });
      });
      if (cfgOut) sys.currentBiosChargeCfg = cfgOut;
    } catch (_) {
      // ignore
    }
  }

  const mfg = (sys.manufacturer || '').toLowerCase();
  const model = (sys.model || '').toLowerCase();

  let brand = 'generic';
  if (mfg.includes('dell')) brand = 'dell';
  else if (mfg.includes('lenovo')) brand = 'lenovo';
  else if (mfg.includes('asus')) brand = 'asus';
  else if (mfg.includes('hp') || mfg.includes('hewlett')) brand = 'hp';
  else if (mfg.includes('msi') || mfg.includes('micro-star')) brand = 'msi';
  else if (mfg.includes('acer')) brand = 'acer';

  let status = 'alert_only'; // 'full' | 'needs_driver' | 'alert_only' | 'no_battery'
  let backend = 'alert-only';
  let canHardwareControl = false;
  let constraints = { minStart: 15, maxStart: 90, minStop: 25, maxStop: 100, minGap: 5 };
  let setupUrl = null;
  let recommendationKey = 'generic_alert';

  if (!sys.hasBattery && !sys.scanError) {
    // Still check brand in case WMI battery check failed, otherwise mark no_battery
  }

  if (brand === 'dell') {
    constraints = { minStart: 50, maxStart: 95, minStop: 55, maxStop: 100, minGap: 5 };
    if (cctkPath) {
      status = 'full';
      backend = 'dell-cctk';
      canHardwareControl = true;
      recommendationKey = 'dell_cctk_ready';
    } else if (sys.dellBiosProviderAvailable) {
      status = 'full';
      backend = 'dell-bios-provider';
      canHardwareControl = true;
      recommendationKey = 'dell_provider_ready';
    } else {
      status = 'needs_driver';
      backend = 'alert-only';
      canHardwareControl = false;
      setupUrl = 'https://www.dell.com/support/kbdoc/en-us/000178000/dell-command-configure';
      recommendationKey = 'dell_needs_cctk';
    }
  } else if (brand === 'asus' && sys.asusWmiAvailable) {
    status = 'needs_driver';
    backend = 'alert-only';
    canHardwareControl = false;
    setupUrl = 'https://www.asus.com/support/FAQ/1032726/';
    recommendationKey = 'asus_detected';
  } else if (brand === 'lenovo' && sys.lenovoWmiAvailable) {
    status = 'needs_driver';
    backend = 'alert-only';
    canHardwareControl = false;
    setupUrl = 'https://support.lenovo.com/';
    recommendationKey = 'lenovo_detected';
  } else {
    status = 'alert_only';
    backend = 'alert-only';
    canHardwareControl = false;
    recommendationKey = 'generic_alert';
  }

  return {
    scannedAt: new Date().toISOString(),
    brand,
    manufacturer: sys.manufacturer || 'Unknown',
    model: sys.model || 'Unknown',
    family: sys.family || '',
    biosVersion: sys.biosVersion || '',
    isAdmin: sys.isAdmin,
    hasBattery: sys.hasBattery,
    cctkPath,
    dellWmiAvailable: sys.dellWmiAvailable,
    dellBiosProviderAvailable: sys.dellBiosProviderAvailable,
    dellPowerManagerInstalled: sys.dellPowerManagerInstalled,
    currentBiosChargeCfg: sys.currentBiosChargeCfg,
    status,
    backend,
    canHardwareControl,
    constraints,
    setupUrl,
    recommendationKey,
    noteModelHint: model
  };
}

async function applyChargeLimits({ enabled, minPercent, maxPercent, compatibility }) {
  const comp = compatibility || (await scanCompatibility());
  const backend = comp.backend;

  if (backend === 'dell-cctk' && comp.cctkPath) {
    let args;
    if (!enabled) {
      args = '--PrimaryBattChargeCfg=Standard';
    } else {
      const start = Math.max(50, Math.min(95, Math.round(minPercent)));
      const stop = Math.max(Math.min(100, start + 5), Math.min(100, Math.round(maxPercent)));
      args = `--PrimaryBattChargeCfg=Custom:${start}-${stop}`;
    }

    try {
      if (comp.isAdmin) {
        await new Promise((resolve, reject) => {
          execFile(comp.cctkPath, [args], { timeout: 20000, windowsHide: true }, (err) => {
            if (err) return reject(err);
            resolve();
          });
        });
      } else {
        await runElevatedSilentExe(comp.cctkPath, args);
        await new Promise((r) => setTimeout(r, 2500));
      }
      return {
        ok: true,
        mode: 'hardware',
        backend: 'dell-cctk',
        appliedArgs: args,
        message: enabled
          ? `Dell BIOS custom charge limit set (${args})`
          : 'Dell BIOS restored to Standard (100%)'
      };
    } catch (err) {
      return {
        ok: false,
        mode: 'hardware',
        backend: 'dell-cctk',
        error: err.message
      };
    }
  }

  if (backend === 'dell-bios-provider') {
    const start = Math.max(50, Math.min(95, Math.round(minPercent)));
    const stop = Math.max(Math.min(100, start + 5), Math.min(100, Math.round(maxPercent)));
    const innerScript = enabled
      ? `Import-Module DellBIOSProvider -ErrorAction Stop; Set-Item -Path DellSmbios:\\PowerManagement\\PrimaryBattChargeCfg -Value Custom; Set-Item -Path DellSmbios:\\PowerManagement\\CustomChargeStart -Value ${start}; Set-Item -Path DellSmbios:\\PowerManagement\\CustomChargeStop -Value ${stop}`
      : `Import-Module DellBIOSProvider -ErrorAction Stop; Set-Item -Path DellSmbios:\\PowerManagement\\PrimaryBattChargeCfg -Value Standard`;

    const encodedInner = Buffer.from(innerScript, 'utf16le').toString('base64');
    const ps = comp.isAdmin
      ? innerScript
      : `$p = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${encodedInner}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;

    try {
      await runPowerShell(ps, 30000);
      return {
        ok: true,
        mode: 'hardware',
        backend: 'dell-bios-provider',
        message: enabled
          ? `DellBIOSProvider custom charge limit set (${start}% - ${stop}%)`
          : 'DellBIOSProvider restored to Standard (100%)'
      };
    } catch (err) {
      return {
        ok: false,
        mode: 'hardware',
        backend: 'dell-bios-provider',
        error: err.message
      };
    }
  }

  // Smart Alert / Monitor fallback
  return {
    ok: true,
    mode: 'alert',
    backend: 'alert-only',
    message: enabled
      ? `Smart monitor active (${minPercent}% - ${maxPercent}%)`
      : 'Smart monitor paused'
  };
}

async function installDellDriver() {
  const ps = `
$winget = Get-Command winget -ErrorAction SilentlyContinue
if (-not $winget) {
  throw 'winget is not available on this system'
}
$p = Start-Process -FilePath 'winget.exe' -ArgumentList 'install --id Dell.CommandConfigure --source winget --accept-package-agreements --accept-source-agreements --silent' -Wait -PassThru
exit $p.ExitCode
`;
  try {
    await runPowerShell(ps, 180000);
    const comp = await scanCompatibility();
    return {
      ok: Boolean(comp.canHardwareControl),
      compatibility: comp,
      error: comp.canHardwareControl ? null : 'Installed, but cctk.exe was not detected yet. Try rescanning or restarting.'
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function getWindowsPowerEvents(hours = 48) {
  const safeHours = Math.max(1, Math.min(168, Number(hours) || 48));
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$since = (Get-Date).AddHours(-${safeHours})
$list = New-Object System.Collections.ArrayList

$kp = Get-WinEvent -FilterHashtable @{
  LogName = 'System'
  ProviderName = 'Microsoft-Windows-Kernel-Power'
  Id = @(41, 42, 105, 109, 506, 507)
  StartTime = $since
} -MaxEvents 80

foreach ($ev in $kp) {
  $p = $ev.Properties
  $item = [ordered]@{
    time = $ev.TimeCreated.ToUniversalTime().ToString('o')
    source = 'windows'
    eventId = [int]$ev.Id
    type = 'win_other'
    percent = $null
    acOnline = $null
    detail = ''
  }
  if ($ev.Id -eq 105 -and $p.Count -ge 3) {
    $ac = [bool]$p[0].Value
    $rem = [double]$p[1].Value
    $full = [double]$p[2].Value
    $pct = $null
    if ($full -gt 0) { $pct = [math]::Round(($rem / $full) * 100) }
    $item.type = if ($ac) { 'win_ac_connected' } else { 'win_ac_disconnected' }
    $item.acOnline = $ac
    $item.percent = $pct
    $item.detail = if ($full -gt 0) { "$([int]$rem) / $([int]$full) mWh" } else { '' }
  } elseif ($ev.Id -eq 41) {
    $bug = if ($p.Count -ge 1) { [int]$p[0].Value } else { 0 }
    $item.type = 'win_unexpected_shutdown'
    $item.detail = if ($bug -gt 0) { "Bugcheck 0x$($bug.ToString('X'))" } else { 'Power Loss / Hard Reboot' }
  } elseif ($ev.Id -eq 42 -or $ev.Id -eq 506) {
    $item.type = 'win_sleep'
    $item.detail = if ($ev.Id -eq 506) { 'Modern Standby' } else { 'Sleep' }
  } elseif ($ev.Id -eq 507) {
    $item.type = 'win_wake'
    $item.detail = 'Wake from Standby'
  } elseif ($ev.Id -eq 109) {
    $item.type = 'win_shutdown'
    $item.detail = 'System Shutdown / Reboot'
  }
  [void]$list.Add($item)
}

$u32 = Get-WinEvent -FilterHashtable @{
  LogName = 'System'
  ProviderName = 'User32'
  Id = 1074
  StartTime = $since
} -MaxEvents 15

foreach ($ev in $u32) {
  $p = $ev.Properties
  $action = if ($p.Count -ge 5) { [string]$p[4].Value } else { 'shutdown' }
  $item = [ordered]@{
    time = $ev.TimeCreated.ToUniversalTime().ToString('o')
    source = 'windows'
    eventId = 1074
    type = 'win_shutdown'
    percent = $null
    acOnline = $null
    detail = "User initiated: $action"
  }
  [void]$list.Add($item)
}

$sorted = $list | Sort-Object -Property @{Expression={$_['time']}; Descending=$true} | Select-Object -First 80
@($sorted) | ConvertTo-Json -Compress
`;

  try {
    const out = await runPowerShell(ps, 12000);
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (err) {
    return [];
  }
}

module.exports = {
  getBatteryStatus,
  scanCompatibility,
  applyChargeLimits,
  findDellCctkPath,
  installDellDriver,
  getWindowsPowerEvents
};
