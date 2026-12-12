/**
 * Where to go to un-block the camera, said for the device in the hand.
 *
 * "Allow it from the padlock in the address bar" is true on a desktop and on
 * Android, and false on an iPad or iPhone: every browser there is Safari's
 * engine under another skin, and the switch that decides is in the Settings
 * app. Read from the user agent at the moment of the refusal, in the browser
 * only. (The CRM's `cameraBlockedHelp`, for the door screen.)
 */
const allowFromAddressBar =
  'Allow the camera for this site from the padlock (or site icon) in the address bar, ' +
  'then reload the page and try again.';

export function cameraBlockedHelp(): string {
  if (typeof navigator === 'undefined') return allowFromAddressBar;
  const ua = navigator.userAgent;
  // iPadOS asks for desktop sites by default and calls itself a Mac; a Mac has
  // no touch screen, which is what tells the two apart.
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);

  if (ios) {
    const app = /CriOS\//.test(ua)
      ? 'Chrome'
      : /EdgiOS\//.test(ua)
        ? 'Edge'
        : /FxiOS\//.test(ua)
          ? 'Firefox'
          : 'Safari';
    // Safari keeps its camera switch in its own settings page; every other
    // browser is one row in the Camera list.
    return app === 'Safari'
      ? 'Open Settings → Apps → Safari → Camera and choose Allow (or Ask). ' +
          'Then come back, reload this page and try again.'
      : `Open Settings → Privacy & Security → Camera and turn on ${app}. ` +
          'Then come back, reload this page and try again.';
  }

  if (/Android/.test(ua)) {
    return (
      'Tap the icon to the left of the web address → Permissions → Camera → Allow. ' +
      'Then reload this page and try again.'
    );
  }

  return allowFromAddressBar;
}
