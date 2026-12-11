import React from 'react';

/** True when the colour (an "rgb(...)" / "rgba(...)" string) is dark; null when it is see-through. */
function darkColour(css) {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(css || '');
  if (!m) return null;
  if (m[4] !== undefined && Number(m[4]) < 0.5) return null;
  return (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255 < 0.5;
}

/** Light or dark, read from the first solid background found above `el` (the platform theme). */
function detectTheme(el) {
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const dark = darkColour(window.getComputedStyle(n).backgroundColor);
    if (dark !== null) return dark ? 'dark' : 'light';
  }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Wraps a page and marks it data-theme="light" or "dark" to match the New Relic theme, so the styles
 * can pick text colours that read well on either. Re-checked when the platform changes its theme.
 */
export default function ThemeScope({ children }) {
  const ref = React.useRef(null);
  const [theme, setTheme] = React.useState('light');
  React.useEffect(() => {
    const check = () => ref.current && setTheme(detectTheme(ref.current.parentElement));
    check();
    const obs = new MutationObserver(check);
    [document.documentElement, document.body].forEach((n) =>
      obs.observe(n, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    );
    window.addEventListener('focus', check);
    return () => {
      obs.disconnect();
      window.removeEventListener('focus', check);
    };
  }, []);
  return (
    <div ref={ref} className="uj-theme" data-theme={theme}>
      {children}
    </div>
  );
}
