# ChargeGuard ⚡🛡️

Smart Windows desktop app & floating widget to protect your laptop battery lifespan by controlling charge thresholds, checking hardware compatibility, and delivering smart alerts.

## Features
- **Laptop Hardware Compatibility Scanner**: Automatically inspects your laptop brand, model, BIOS version, battery health, and available BIOS/EC charge-control interfaces.
- **Native Hardware Charge Control (Dell)**: Direct BIOS custom charge limits (Start % / Stop %) via Dell Command | Configure (`cctk.exe`) or `DellBIOSProvider`, with 1-click toggle back to full 100% Standard charging.
- **Smart Monitor & Alert Fallback**: Works on any Windows laptop with battery health monitoring and native Windows notifications when hitting your max/min thresholds.
- **Modern Bilingual UI (Arabic RTL / English LTR)**: Animated circular battery gauge, custom range sliders, quick presets (Max Lifespan, Balanced, Travel, Full Charge).
- **Floating Desktop Widget**: Sleek, draggable, transparent widget with live battery ring and 1-click ON/OFF toggle.
- **System Tray + Windows Startup + Auto-Updates**: Built-in `electron-updater` support via GitHub Releases and NSIS `.exe` installer.

## Development
```bash
npm install
npm start
```

## Build Windows Installer (.exe)
```bash
npm run build
```
The installer is generated in `dist/`.

## GitHub Releases Auto-Update Setup
Update `"owner"` and `"repo"` under `build.publish` in `package.json`, then publish a tagged GitHub Release containing the NSIS `.exe`, `.blockmap`, and `latest.yml`.
