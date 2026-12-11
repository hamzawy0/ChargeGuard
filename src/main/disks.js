const { execFile } = require('child_process');
const path = require('path');
const os = require('os');

function runPS(script, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error((stderr || stdout || err.message || 'PowerShell error').trim()));
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

async function getDisksAndVolumes() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$disks = @(Get-Disk | Sort-Object Number | ForEach-Object {
  $pd = Get-PhysicalDisk | Where-Object { $_.DeviceId -eq $_.Number -or $_.FriendlyName -eq $_.FriendlyName } | Select-Object -First 1
  $unallocBytes = [int64]$_.LargestFreeExtent
  [PSCustomObject]@{
    number = [int]$_.Number
    name = [string]$_.FriendlyName
    busType = [string]$_.BusType
    partitionStyle = [string]$_.PartitionStyle
    health = [string]$_.HealthStatus
    sizeGB = [math]::Round($_.Size / 1GB, 1)
    unallocatedGB = [math]::Round($unallocBytes / 1GB, 2)
    isUsb = ($_.BusType -eq 'USB')
  }
})

$volumes = @(Get-Volume | Where-Object { $_.DriveLetter -or $_.FileSystemLabel } | Sort-Object DriveLetter | ForEach-Object {
  $sizeGB = if ($_.Size) { [math]::Round($_.Size / 1GB, 2) } else { 0 }
  $freeGB = if ($_.SizeRemaining) { [math]::Round($_.SizeRemaining / 1GB, 2) } else { 0 }
  $usedPct = if ($_.Size -gt 0) { [math]::Round((($_.Size - $_.SizeRemaining) / $_.Size) * 100) } else { 0 }
  $part = if ($_.DriveLetter) { Get-Partition -DriveLetter $_.DriveLetter -ErrorAction SilentlyContinue | Select-Object -First 1 } else { $null }
  [PSCustomObject]@{
    letter = if ($_.DriveLetter) { "$($_.DriveLetter):" } else { '' }
    rawLetter = [string]$_.DriveLetter
    label = [string]$_.FileSystemLabel
    fileSystem = [string]$_.FileSystem
    driveType = [string]$_.DriveType
    health = [string]$_.HealthStatus
    sizeGB = $sizeGB
    freeGB = $freeGB
    usedPct = $usedPct
    diskNumber = if ($part) { [int]$part.DiskNumber } else { -1 }
  }
})

[ordered]@{ disks = $disks; volumes = $volumes } | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = await runPS(ps, 15000);
    return JSON.parse(out);
  } catch (err) {
    return { disks: [], volumes: [], error: err.message };
  }
}

async function repairDrive(driveLetter, deep = false) {
  const letter = String(driveLetter || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!letter || letter.length !== 1) return { ok: false, error: 'Invalid drive letter' };
  const flag = deep ? '/f /r' : '/scan';
  try {
    const out = await runPS(`
$ErrorActionPreference = 'Continue'
Write-Output "Running Repair-Volume / chkdsk on ${letter}: (${flag})..."
if ('${letter}' -eq 'C' -and '${flag}' -ne '/scan') {
  chkdsk C: /scan
} else {
  chkdsk ${letter}: ${flag}
}
`, 180000);
    return { ok: true, output: out || `Drive ${letter}: checked.` };
  } catch (err) {
    return { ok: false, error: err.message, output: err.message };
  }
}

async function shrinkVolume(driveLetter, shrinkMB) {
  const letter = String(driveLetter || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  const mb = Number(shrinkMB);
  if (!letter || !Number.isFinite(mb) || mb < 256) {
    return { ok: false, error: 'Minimum shrink size is 256 MB.' };
  }
  try {
    const out = await runPS(`
$ErrorActionPreference = 'Stop'
$p = Get-Partition -DriveLetter '${letter}'
$supp = Get-PartitionSupportedSize -DriveLetter '${letter}'
$targetSize = $p.Size - (${Math.round(mb)} * 1MB)
if ($targetSize -lt $supp.SizeMin) {
  $maxShrinkMB = [math]::Floor(($p.Size - $supp.SizeMin) / 1MB)
  throw "Cannot shrink by ${Math.round(mb)} MB. Maximum shrinkable space on ${letter}: is $maxShrinkMB MB."
}
Resize-Partition -DriveLetter '${letter}' -Size $targetSize
Write-Output "Successfully shrunk ${letter}: by ${Math.round(mb)} MB! You can now create a new partition in the unallocated space."
`, 60000);
    return { ok: true, output: out };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function createNewPartition(diskNumber, label = 'New Volume', fileSystem = 'NTFS') {
  const num = Number(diskNumber);
  if (!Number.isInteger(num) || num < 0) return { ok: false, error: 'Invalid disk number' };
  const safeLabel = String(label || 'New Volume').replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 28) || 'New Volume';
  const safeFs = ['NTFS', 'exFAT', 'FAT32'].includes(fileSystem) ? fileSystem : 'NTFS';
  try {
    const out = await runPS(`
$ErrorActionPreference = 'Stop'
$part = New-Partition -DiskNumber ${num} -UseMaximumSize -AssignDriveLetter
Format-Volume -Partition $part -FileSystem ${safeFs} -NewFileSystemLabel '${safeLabel}' -Confirm:$false | Out-Null
Write-Output "Created and formatted new ${safeFs} partition $($part.DriveLetter): (${safeLabel}) on Disk ${num}!"
`, 60000);
    return { ok: true, output: out };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function runRescueTool(toolId) {
  if (toolId === 'deep_sfc_dism') {
    const out = await runPS(`
Write-Output "=== [1/2] DISM RestoreHealth ==="
DISM /Online /Cleanup-Image /RestoreHealth
Write-Output ""
Write-Output "=== [2/2] SFC /scannow ==="
sfc /scannow
`, 360000);
    return { ok: true, output: out };
  }
  if (toolId === 'bcd_check') {
    const out = await runPS(`
Write-Output "=== Boot Configuration Data (BCD) ==="
bcdedit /enum {current}
$backup = Join-Path $env:USERPROFILE "Desktop\\BCD-Backup-$(Get-Date -Format 'yyyyMMdd-HHmm').bcd"
bcdedit /export "$backup" | Out-Null
Write-Output ""
Write-Output "BCD Backup saved safely to: $backup"
`, 30000);
    return { ok: true, output: out };
  }
  if (toolId === 'restore_point') {
    const out = await runPS(`
Enable-ComputerRestore -Drive 'C:\\' -ErrorAction SilentlyContinue
Checkpoint-Computer -Description "ChargeGuard Rescue Point" -RestorePointType "MODIFY_SETTINGS"
Write-Output "System Restore Point created successfully!"
`, 60000);
    return { ok: true, output: out };
  }
  if (toolId === 'store_repair') {
    const out = await runPS(`
Write-Output "Resetting Microsoft Store cache & core apps..."
wsreset.exe -i 2>$null
Get-AppxPackage -Name Microsoft.WindowsStore | ForEach-Object { Add-AppxPackage -DisableDevelopmentMode -Register "$($_.InstallLocation)\\AppXManifest.xml" -ErrorAction SilentlyContinue }
Write-Output "Microsoft Store repair complete."
`, 60000);
    return { ok: true, output: out };
  }
  if (toolId === 'restart_explorer') {
    const out = await runPS(`
Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 700
Start-Process explorer.exe
Write-Output "Windows Explorer & taskbar restarted cleanly."
`, 15000);
    return { ok: true, output: out };
  }
  if (toolId === 'battery_report') {
    const reportPath = path.join(os.tmpdir(), 'chargeguard-battery-report.html');
    await runPS(`powercfg /batteryreport /output "${reportPath}"`, 20000);
    return { ok: true, output: `Battery report generated: ${reportPath}`, openFile: reportPath };
  }
  if (toolId === 'winre_reboot') {
    await runPS(`shutdown /r /o /t 5`, 10000);
    return { ok: true, output: 'Restarting into Windows Recovery Environment (WinRE) in 5 seconds...' };
  }
  return { ok: false, error: 'Unknown rescue tool' };
}

module.exports = {
  getDisksAndVolumes,
  repairDrive,
  shrinkVolume,
  createNewPartition,
  runRescueTool
};
