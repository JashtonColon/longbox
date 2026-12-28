'use strict';
/* loaded before the phone app's scripts */
const LOOSE = new Set(Native.loose());
let WINDOW_HIDDEN = false;                                       // minimized counts as "in the background", as on the phone
Object.defineProperty(document, 'visibilityState', { get: () => WINDOW_HIDDEN ? 'hidden' : 'visible' });
Object.defineProperty(document, 'hidden', { get: () => WINDOW_HIDDEN });
