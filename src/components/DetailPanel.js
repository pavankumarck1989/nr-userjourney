import React from 'react';
import {
  formatBytes,
  formatClock,
  formatOffset,
  formatPrecise,
} from '../lib/format';
import {
  actionLabel,
  ajaxLabel,
  humanize,
  isFailedAjax,
} from '../lib/journey';
import { fetchLogFull, fetchLogsAround, levelKey, logKey } from '../lib/logQueries';
import { copyText } from '../lib/clipboard';
import ClickFlags from './ClickFlags';
import { esc, runIn } from '../lib/nrql';

const TITLES = {
  log: 'Log details',
  ajax: 'AJAX request details',
  action: 'User action details',
  error: 'Error details',
};

const TABS = {
  log: [
    ['formatted', 'Formatted'],
    ['unformatted', 'Unformatted'],
    ['around', 'Around this moment'],
  ],
  ajax: [
    ['overview', 'Overview'],
    ['formatted', 'Formatted'],
    ['around', 'Around this moment'],
  ],
  action: [
    ['overview', 'Overview'],
    ['formatted', 'Formatted'],
    ['around', 'Around this moment'],
  ],
  error: [
    ['overview', 'Stack trace'],
    ['formatted', 'Formatted'],
    ['around', 'Around this moment'],
  ],
};

function Fact({ label, value }) {
  if (value == null || value === '' || value === false) return null;
  return (
    <div className="sd-fact">
      <div className="sd-fact__label">{label}</div>
      <div className="sd-fact__value">{value}</div>
    </div>
  );
}

/** Permalink to an entity in New Relic One, on the same site (US or EU) the Nerdpack is running in. */
function entityUrl(guid) {
  const origins = (window.location && window.location.ancestorOrigins) || [];
  const nr = Array.from(origins).find((o) => /^https:\/\/one(\.eu)?\.newrelic\.com$/.test(o));
  return `${nr || 'https://one.newrelic.com'}/redirect/entity/${encodeURIComponent(guid)}`;
}

/** A page address as a real link (http/https only, opens in a new tab); anything else stays text. */
function PageLink({ url }) {
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) return url;
  return (
    <a className="sd-link" href={url} target="_blank" rel="noopener noreferrer">
      {url}
    </a>
  );
}

function CopyIconButton({ text, label }) {
  return (
    <button
      type="button"
      className="sd-iconbtn"
      title="Copy"
      onClick={() => copyText(text)}
    >
      📋{label ? ` ${label}` : ''}
    </button>
  );
}

function levelClass(level) {
  return `sd-lvlchip sd-lvlchip--${levelKey(level)}`;
}

/** Syntax-coloured JSON, like NR's "Formatted" log view. */
function JsonView({ attrs }) {
  const keys = Object.keys(attrs)
    .filter((k) => attrs[k] != null)
    .sort((a, b) => a.localeCompare(b));
  const cls = (v) =>
    typeof v === 'boolean' ? 'sd-json__bool' : typeof v === 'number' ? 'sd-json__num' : 'sd-json__str';
  return (
    <div className="sd-json">
      <div className="sd-json__brace">
        {'{'}
        <CopyIconButton text={JSON.stringify(attrs, null, 2)} />
      </div>
      {keys.map((k) => (
        <div className="sd-json__row" key={k}>
          <span className="sd-json__key">{k}</span>
          <span className="sd-json__sep"> : </span>
          <span className={cls(attrs[k])}>{String(attrs[k])}</span>
        </div>
      ))}
      <div className="sd-json__brace">{'}'}</div>
    </div>
  );
}

export default class DetailPanel extends React.PureComponent {
  state = { tab: null, full: null, loading: false, error: null, near: null };

  componentDidMount() {
    this.loadExtra();
  }

  componentDidUpdate(prev) {
    if (prev.selected !== this.props.selected) this.loadExtra();
  }

  componentWillUnmount() {
    this.gone = true;
  }

  async loadExtra() {
    const { selected, app, session, window, traceIds } = this.props;
    this.setState({ tab: null, full: null, error: null, loading: false, near: null });
    if (!selected) return;
    const ts = selected.type === 'ajax' ? selected.item.a.timestamp : selected.item.timestamp;
    const stillCurrent = () => !this.gone && this.props.selected === selected;

    fetchLogsAround({ app, session, traceIds, window, ts })
      .then((near) => stillCurrent() && this.setState({ near }))
      .catch(() => stillCurrent() && this.setState({ near: { rows: [], byLevel: {}, failed: true } }));

    try {
      if (selected.type === 'log') {
        this.setState({ loading: true });
        const full = await fetchLogFull({
          app,
          session,
          traceIds,
          window,
          messageId: selected.item.messageId,
        });
        if (stillCurrent()) this.setState({ full, loading: false });
      } else if (selected.type === 'ajax' && selected.item.a['ajaxRequest.id']) {
        this.setState({ loading: true });
        const rows = await runIn(app, `
          SELECT * FROM AjaxRequest
          WHERE appName = '${esc(app.name)}' AND session = '${esc(session)}'
            AND \`ajaxRequest.id\` = '${esc(selected.item.a['ajaxRequest.id'])}'
          LIMIT 1
          SINCE ${Math.floor(window.fromMs / 1000)} UNTIL ${Math.ceil(window.toMs / 1000)}`);
        if (stillCurrent()) this.setState({ full: rows[0] || null, loading: false });
      }
    } catch (e) {
      if (stillCurrent()) this.setState({ error: e.message, loading: false });
    }
  }

  step = (dir) => {
    const { selected, onSelect } = this.props;
    const { list, idx } = selected;
    if (!list || list[idx + dir] === undefined) return;
    onSelect({ ...selected, item: list[idx + dir], idx: idx + dir });
  };

  attrs() {
    const { selected } = this.props;
    const { full } = this.state;
    if (selected.type === 'ajax') return full || selected.item.a;
    return full || selected.item;
  }

  // ---- "Around this moment" ------------------------------------------------
  renderAround(ts, skipLogId) {
    const { journey, onSelect, onJumpTs } = this.props;
    const { near } = this.state;
    const before = journey.actionBefore(ts, 3000);
    const nearErrors = journey.errors.filter((e) => Math.abs(e.timestamp - ts) <= 3000);
    const nearAjax = journey.ajax.filter((a) => Math.abs(a.timestamp - ts) <= 2000);
    const nearLogs = (near ? near.rows : []).filter((l) => logKey(l) !== skipLogId);
    const info = near ? near.byLevel.INFO || 0 : 0;
    const empty = !before && !nearErrors.length && !nearLogs.length && !nearAjax.length && !info;

    return (
      <div className="sd-sec">
        {before && (
          <div className="sd-ctx">
            <span className="sd-ctx__k">Preceded by</span>
            <button
              type="button"
              className="sd-link"
              onClick={() => onSelect({ type: 'action', item: before })}
            >
              {before.action} · {actionLabel(before)}
            </button>
            <span className="sd-muted sd-small">
              {Math.abs((ts - before.timestamp) / 1000).toFixed(1)}s earlier
            </span>
          </div>
        )}
        {nearErrors.slice(0, 3).map((e, i) => (
          <div className="sd-ctx" key={`e${i}`}>
            <span className="sd-ctx__k sd-bad">Error</span>
            <button
              type="button"
              className="sd-link"
              onClick={() => onSelect({ type: 'error', item: e })}
            >
              {e.errorMessage}
            </button>
          </div>
        ))}
        {nearLogs.slice(0, 8).map((l, i) => (
          <div className="sd-ctx" key={`${logKey(l)}#${i}`}>
            <span className={`sd-ctx__k sd-lvl sd-lvl--${levelKey(l.level)}`}>
              {l.level}
            </span>
            <button
              type="button"
              className="sd-link"
              onClick={() => onSelect({ type: 'log', item: l, list: nearLogs, idx: i })}
            >
              {l.message}
            </button>
          </div>
        ))}
        {nearAjax.length > 0 && (
          <div className="sd-ctx">
            <span className="sd-ctx__k">Requests</span>
            <span>{nearAjax.length} within ±2 s</span>
          </div>
        )}
        {info > 0 && (
          <div className="sd-ctx">
            <span className="sd-ctx__k">Info logs</span>
            <span>{info.toLocaleString()} within ±2 s — see the Logs tab</span>
          </div>
        )}
        {empty && (
          <div className="sd-muted sd-small">
            {near ? 'Nothing else happened within ±2–3 seconds.' : 'Loading…'}
          </div>
        )}
        <button
          type="button"
          className="sd-btn sd-btn--small sd-ctx__go"
          onClick={() => onJumpTs(ts)}
        >
          ▶ Move playhead here
        </button>
      </div>
    );
  }

  // ---- per-type body --------------------------------------------------------
  renderOverview() {
    const { selected, journey } = this.props;
    const attrs = this.attrs();

    if (selected.type === 'ajax') {
      const { a } = selected.item;
      return (
        <>
          <div className="sd-facts">
            <Fact label="Method" value={a.httpMethod || 'GET'} />
            <Fact
              label="Status"
              value={<span className={isFailedAjax(a.httpResponseCode) ? 'sd-bad' : 'sd-good'}>{a.httpResponseCode || 'failed'}</span>}
            />
            <Fact label="Host" value={attrs.hostname} />
            <Fact label="Request size" value={attrs.requestBodySize != null && formatBytes(attrs.requestBodySize)} />
            <Fact label="Response size" value={attrs.responseBodySize != null && formatBytes(attrs.responseBodySize)} />
            <Fact label="Case" value={attrs.caseId} />
            <Fact label="User" value={attrs['enduser.id']} />
            <Fact label="Role" value={attrs.userRole} />
            <Fact label="Trace ID" value={attrs['trace.id']} />
            <Fact label="Request ID" value={attrs['ajaxRequest.id']} />
          </div>
          <div className="sd-fullurl sd-mono sd-small">{attrs.requestUrl || a.requestUrl}</div>
          <div className="sd-muted sd-small sd-note">
            The browser agent does not capture request/response headers or bodies.
          </div>
        </>
      );
    }

    if (selected.type === 'action') {
      const a = selected.item;
      return (
        <>
          <div className="sd-facts">
            <Fact label="Action" value={a.action} />
            <Fact label="Count" value={a.actionCount > 1 ? `×${a.actionCount}` : null} />
            <Fact label="Tag" value={a.targetTag || a.nearestTag} />
            <Fact label="Type" value={a.targetType || a.nearestType} />
            <Fact label="ID" value={a.targetId || a.nearestId} />
          </div>
          {a.targetClass && <div className="sd-fullurl sd-mono sd-small">{a.targetClass}</div>}
          {a.target && <div className="sd-fullurl sd-mono sd-small">{a.target}</div>}
        </>
      );
    }

    // error
    const e = selected.item;
    const visit = journey.visits[journey.visitIndexAt(e.timestamp)];
    return (
      <>
        <div className="sd-facts">
          <Fact label="Class" value={e.errorClass} />
          <Fact label="Screen" value={visit && humanize(visit.screen)} />
          <Fact label="Page" value={e.pageUrl ? <PageLink url={e.pageUrl} /> : null} />
          <Fact label="Stack hash" value={e.stackHash} />
        </div>
        <pre className="sd-stack">{e.stackTrace || 'No stack trace captured.'}</pre>
      </>
    );
  }

  renderBody(tab) {
    const { selected } = this.props;
    const { loading, error } = this.state;
    const attrs = this.attrs();
    const ts = selected.type === 'ajax' ? selected.item.a.timestamp : selected.item.timestamp;
    return (
      <>
        {loading && <div className="sd-muted sd-small">Loading full details…</div>}
        {error && <div className="sd-bad sd-small">{error}</div>}
        {tab === 'overview' && this.renderOverview()}
        {tab === 'formatted' && <JsonView attrs={attrs} />}
        {tab === 'unformatted' && (
          <pre className="sd-unformatted">{attrs.message || JSON.stringify(attrs)}</pre>
        )}
        {tab === 'around' &&
          this.renderAround(ts, selected.type === 'log' ? logKey(selected.item) : null)}
      </>
    );
  }

  // ---- header block (type-specific, mirrors NR's Log details) ------------------
  renderHead() {
    const { selected, journey } = this.props;
    const attrs = this.attrs();
    const item = selected.item;
    const ts = selected.type === 'ajax' ? item.a.timestamp : item.timestamp;
    const visit = journey.visits[journey.visitIndexAt(ts)];
    const where = `${visit ? humanize(visit.screen) : ''} · +${formatOffset(ts - journey.startedAt)} · ${formatClock(ts)}`;

    let chip = null;
    let boxTitle = 'Message';
    let boxText = '';
    if (selected.type === 'log') {
      chip = <span className={levelClass(item.level)}>{item.level}</span>;
      boxText = item.message;
    } else if (selected.type === 'ajax') {
      const bad = isFailedAjax(item.a.httpResponseCode);
      chip = (
        <span className={`sd-lvlchip ${bad ? 'sd-lvlchip--error' : 'sd-lvlchip--info'}`}>
          {item.a.httpResponseCode || 'failed'} {item.a.httpMethod || 'GET'}
        </span>
      );
      boxTitle = 'Request';
      boxText = ajaxLabel(item.a);
    } else if (selected.type === 'action') {
      chip = <span className="sd-lvlchip sd-lvlchip--info">{item.action}</span>;
      boxTitle = 'Element';
      boxText = actionLabel(item);
    } else {
      chip = <span className="sd-lvlchip sd-lvlchip--error">error</span>;
      boxText = `${item.errorClass ? `${item.errorClass}: ` : ''}${item.errorMessage}`;
    }

    return (
      <>
        <div className="sd-panel__title">{TITLES[selected.type]}</div>
        <div className="sd-panel__meta">
          {chip}
          <span>{formatPrecise(ts)}</span>
          <ClickFlags action={item} />
        </div>
        <div className="sd-muted sd-small sd-panel__where">{where}</div>
        <div className="sd-msgbox">
          <div className="sd-msgbox__head">
            <b>{boxTitle}</b>
            <CopyIconButton text={boxText} />
          </div>
          <div className="sd-msgbox__text">{boxText}</div>
        </div>
        <div className="sd-appline">
          <div className="sd-appline__label">Application</div>
          {this.props.app.guid ? (
            <a
              className="sd-link sd-appline__value"
              href={entityUrl(this.props.app.guid)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {attrs.appName || this.props.app.name}
            </a>
          ) : (
            <div className="sd-appline__value sd-appline__value--plain">
              {attrs.appName || this.props.app.name}
            </div>
          )}
        </div>
      </>
    );
  }

  render() {
    const { selected, onClose } = this.props;
    if (!selected) return null;
    const tabs = TABS[selected.type];
    const tab = this.state.tab || tabs[0][0];
    const { list, idx } = selected;
    const hasPrev = list && idx > 0;
    const hasNext = list && idx < list.length - 1;
    return (
      <aside className="sd-panel">
        <div className="sd-panel__bar">
          <button type="button" className="sd-btn sd-btn--small" disabled={!hasPrev} onClick={() => this.step(-1)}>
            ↑ Previous
          </button>
          <button type="button" className="sd-btn sd-btn--small" disabled={!hasNext} onClick={() => this.step(1)}>
            ↓ Next
          </button>
          {list && list.length > 1 && (
            <span className="sd-muted sd-small sd-panel__pos">
              {idx + 1} / {list.length}
            </span>
          )}
          <button
            type="button"
            className="sd-btn sd-btn--small"
            onClick={() => copyText(JSON.stringify(this.attrs(), null, 2))}
          >
            Copy JSON
          </button>
          <span className="sd-panel__spacer" />
          <button type="button" className="sd-btn sd-btn--small" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="sd-panel__body">
          {this.renderHead()}
          <div className="sd-tabs sd-tabs--inner sd-tabs--panel">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`sd-tabbtn ${tab === key ? 'sd-tabbtn--on' : ''}`}
                onClick={() => this.setState({ tab: key })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="sd-panel__content">{this.renderBody(tab)}</div>
        </div>
      </aside>
    );
  }
}
