import React from 'react';
import { copyText } from '../lib/clipboard';

/** Button that copies `getText()` and briefly says whether it worked. */
export default function CopyButton({ getText, label = 'Copy summary', title }) {
  const [msg, setMsg] = React.useState('');
  const timer = React.useRef(null);
  React.useEffect(() => () => clearTimeout(timer.current), []);

  const click = () =>
    copyText(getText()).then((ok) => {
      setMsg(ok ? 'Copied' : 'Copy failed — select the text manually');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setMsg(''), 2500);
    });

  return (
    <span className="sd-copy">
      <button type="button" className="sd-btn sd-btn--small" title={title} onClick={click}>
        {label}
      </button>
      {msg && <span className="sd-muted sd-small"> {msg}</span>}
    </span>
  );
}
