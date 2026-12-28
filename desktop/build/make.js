'use strict';
/* Builds dist/Longbox-Setup.exe. Works on Windows, and on Linux or a Mac without Wine: there,
   electron-builder's own reader takes the uninstaller out of the installer instead of running it. */
if (process.platform !== 'win32') { const m = require('app-builder-lib/out/util/macosVersion'); Object.defineProperty(m, 'isMacOsCatalina', { value: () => true }); }
const { build, Platform, Arch } = require('electron-builder');
build({ targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never' }).then(f => console.log(f.join('\n')), e => { console.error(e); process.exit(1); });
