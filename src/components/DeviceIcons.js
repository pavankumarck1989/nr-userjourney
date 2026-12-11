import React from 'react';
import { LOGOS } from '../lib/brandImages';

// Small icons, so nothing is loaded from outside the page (no network). The browser and system logos are the images
// New Relic uses, embedded in lib/brandImages.js; the device types are drawn here.
const S = { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false };

/** A logo image, from lib/brandImages.js. */
const logo = (key, className) => <img src={LOGOS[key]} width="18" height="18" alt="" className={className} />;

const BROWSER = {
  chrome: logo('chrome'),
  edge: logo('edge'),
  safari: logo('safari'),
  firefox: logo('firefox'),
  other: (
    <svg {...S} fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="12" cy="12" r="8.500" />
      <path d="M3.500 12h17M12 3.500c3 3 3 14 0 17M12 3.500c-3 3-3 14 0 17" />
    </svg>
  ),
};

const OS = {
  windows: logo('windows'),
  mac: logo('mac', 'uj-devicons__mac'), // grey Apple: lightened in dark mode
  ios: logo('ios', 'uj-devicons__ios'), // black outline: turned light in dark mode
  android: logo('android'),
  linux: (
    <svg {...S} fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M7.500 10l2.500 2-2.500 2M12 14.500h4.500" />
    </svg>
  ),
};

// device types: a solid phone and tablet, an outlined monitor, in the text colour
const DEVICE = {
  Desktop: (
    <svg {...S} fill="none" stroke="currentColor" strokeWidth="1.800">
      <rect x="3" y="4.500" width="18" height="12" rx="1.500" />
      <path d="M9 20h6M12 16.500V20" />
    </svg>
  ),
  Mobile: (
    <svg {...S} fill="currentColor">
      <path d="M8.500 2.500h7a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zm.5 2.500v11h6V5H9zm3 13.200a1 1 0 1 0 0 2 1 1 0 0 0 0-2z" fillRule="evenodd" />
    </svg>
  ),
  Tablet: (
    <svg {...S} fill="currentColor">
      <path d="M6.500 2.500h11a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zm.5 2.500v11h10V5H7zm5 13.200a1 1 0 1 0 0 2 1 1 0 0 0 0-2z" fillRule="evenodd" />
    </svg>
  ),
};

function browserKey(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('edge')) return 'edge';
  if (n.includes('chrome') || n.includes('chromium')) return 'chrome';
  if (n.includes('safari')) return 'safari';
  if (n.includes('firefox')) return 'firefox';
  return 'other';
}

function osKey(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('windows')) return 'windows';
  if (n.includes('ios') || n.includes('iphone') || n.includes('ipad')) return 'ios';
  if (n.includes('mac')) return 'mac';
  if (n.includes('android')) return 'android';
  if (n.includes('linux') || n.includes('chrome os') || n.includes('cros')) return 'linux';
  return null;
}

/** Device, browser and operating system as three small icons; the names are in the tooltips (and for screen readers). */
export default function DeviceIcons({ device, browser, os }) {
  const b = browser ? BROWSER[browserKey(browser)] : null;
  const o = osKey(os);
  const d = DEVICE[device];
  const text = [device, browser, os].filter(Boolean).join(' · ');
  return (
    <span className="uj-devicons" title={text} role="img" aria-label={text || 'Unknown device'}>
      {d && <span className="uj-devicons__i">{d}</span>}
      {b && <span className="uj-devicons__i">{b}</span>}
      {o && <span className="uj-devicons__i">{OS[o]}</span>}
      {!d && !b && !o && <span className="uj-muted">—</span>}
    </span>
  );
}
