/**
 * Where to go to un-block the camera or location, said for the device in hand.
 *
 * "Allow it from the padlock in the address bar" is true on a computer and on
 * Android, and false on an iPhone: every browser there is Safari underneath,
 * and the switch that decides is in the iPhone's own Settings app — while it
 * says Never the page is refused without a prompt ever appearing, so the
 * person is sent hunting for an option that does not exist.
 *
 * Read from the user agent at the moment of the refusal, in the browser only.
 */

type Device =
  | { kind: 'ios'; app: 'Chrome' | 'Edge' | 'Firefox' | 'Safari' }
  | { kind: 'android' }
  | { kind: 'desktop' };

function device(): Device {
  if (typeof navigator === 'undefined') return { kind: 'desktop' };
  const ua = navigator.userAgent;
  // iPadOS asks for desktop sites and calls itself a Mac; a Mac has no touch
  // screen, which is what tells the two apart.
  const ios =
    /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) {
    const app = /CriOS\//.test(ua)
      ? 'Chrome'
      : /EdgiOS\//.test(ua)
        ? 'Edge'
        : /FxiOS\//.test(ua)
          ? 'Firefox'
          : 'Safari';
    return { kind: 'ios', app };
  }
  return /Android/.test(ua) ? { kind: 'android' } : { kind: 'desktop' };
}

export function cameraBlockedHelp(): string {
  const on = device();

  if (on.kind === 'ios') {
    return on.app === 'Safari'
      ? 'On iPhone, open Settings → Apps → Safari → Camera and choose Allow (or Ask). Then come back, reload this page and try again.'
      : `On iPhone, open Settings → Privacy & Security → Camera and turn on ${on.app}. Then come back, reload this page and try again.`;
  }

  if (on.kind === 'android') {
    return 'Tap the icon to the left of the web address → Permissions → Camera → Allow. Then reload this page and try again.';
  }

  return 'Allow the camera for this site from the padlock (or site icon) in the address bar, then reload the page and try again.';
}

export function locationBlockedHelp(): string {
  const on = device();

  if (on.kind === 'ios') {
    const listed = on.app === 'Safari' ? 'Safari Websites' : on.app;
    return (
      'On iPhone, location is allowed in the Settings app, not in the browser. ' +
      'Open Settings → Privacy & Security → Location Services and make sure it is On. ' +
      `If ${listed} is listed there, tap it and choose "While Using the App". ` +
      'Then come back, reload this page, try again and tap "Allow" when the iPhone asks.'
    );
  }

  if (on.kind === 'android') {
    return (
      'Tap the icon to the left of the web address → Permissions → Location → Allow. ' +
      'If it is already allowed, check that Location is On in Android Settings. ' +
      'Then reload this page and try again.'
    );
  }

  return 'Allow location for this site from the padlock (or site icon) in the address bar, then reload the page and try again.';
}

/**
 * Location is allowed, but only the approximate kind — Android then reports a
 * fix about two kilometres wide, and a person standing in the school is placed
 * somewhere else entirely.
 */
export function approximateLocationHelp(): string {
  const on = device();

  if (on.kind === 'ios') {
    const listed = on.app === 'Safari' ? 'Safari Websites' : on.app;
    return `Open Settings → Privacy & Security → Location Services → ${listed} and turn on Precise Location. Then come back, reload this page and try again.`;
  }

  if (on.kind === 'android') {
    return 'Open Android Settings → Apps → your browser → Permissions → Location and turn on "Use precise location". Then reload this page and try again.';
  }

  return 'A computer usually cannot tell where it is precisely enough. Punch from your phone instead.';
}
