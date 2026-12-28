'use strict';
/* The screens are the phone app's own files (../assets), unchanged. On their way to the window a few
   words are swapped ("phone" -> "computer") and the desktop extras in screen/ are added. Every exact
   swap must still match something: test/unit.js fails when a screen's wording changed. */
const fs = require('fs'), path = require('path');
const EXACT = {
  'index.html': [
    ['<link rel="stylesheet" href="app.css">', '<link rel="stylesheet" href="app.css"><link rel="stylesheet" href="screen/desktop.css">'],
    ['<script src="debug.js"></script>', '<script src="screen/pre.js"></script><script src="debug.js"></script>'],
    ['</body>', '<script src="screen/desktop.js"></script></body>']],
  'app.js': [
    ["'Like phone'", "'Like Windows'"], ['When the phone is sideways, or on a tablet', 'When the window is wider than it is tall'],
    ['Find comics anywhere on the phone', 'Find comics anywhere in your user folder'], ['CBZ, CBR and CBT files</small>', 'CBZ, CBR and CBT files in Documents, Downloads, Desktop and the rest</small>'],
    ['Delete from phone', 'Move to Recycle Bin'], ['The file will be removed from your phone for good. Your rating is kept.', 'The file goes to the Recycle Bin. Your rating is kept.'],
    ['set.folders.includes(b.dir) ? c.run', 'set.folders.includes(b.dir) || LOOSE.has(b.dir.toLowerCase()) ? c.run'],
    ['goes to the Comics folder on your phone and shows', 'goes to your Comics folder and shows']],
  'debug.js': [[' on Android ${i.android', ' on Windows ${i.android'], [' on Android ${esc(', ' on Windows ${esc('], ['data-act="dbgshare">Share<', 'data-act="dbgshare">Save as a file<']],
  'update.js': [
    ['Android\\u2019s installer is open. Tap <b>Update</b> there. Longbox restarts on the new version, with your library and reading progress kept.', 'Installing. Longbox closes and opens again by itself on the new version, with your library and reading progress kept.'],
    ['<div class="btns" style="margin-top:14px"><button class="btn quiet" data-act="upget">Open the installer again</button></div>', '']]
};
const WORDS = [[/your phone\b/g, 'your computer'], [/\bthe phone\b/g, 'the computer'], [/\bthis phone\b/g, 'this computer'], [/\banother phone\b/g, 'another computer'], [/\bPhone storage\b/g, 'Computer'], [/\bTap\b/g, 'Click'], [/\btap\b/g, 'click']];
const from = root => {                                           // the phone app's screens: next to desktop/, or packed inside the app
  const packed = path.join(root, 'phone-assets'); return fs.existsSync(packed) ? packed : path.join(root, '..', 'assets');
};
function patch(name, text, strict) {
  for (const [a, b] of EXACT[name] || []) { if (strict && !text.includes(a)) throw new Error(`${name}: "${a}" isn't there any more`); text = text.split(a).join(b); }
  if (/^\w+\.js$/.test(name) && name !== 'unrar-worker.js') for (const [a, b] of WORDS) text = text.replace(a, b);
  return text;
}
function reader(root) {
  const phone = from(root);
  return async name => {
    const file = name.startsWith('screen/') ? path.join(root, name) : path.join(phone, name);
    let b; try { b = await fs.promises.readFile(file); } catch { return null; }
    return /\.(js|html)$/.test(name) && !name.startsWith('screen/') && name !== 'unrar-worker.js' ? patch(name, b.toString('utf8')) : b;
  };
}
module.exports = { reader, patch, EXACT, from };
