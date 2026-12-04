import React from 'react';
import { formatDuration, formatLoad } from '../../lib/format';
import {
  clickIssueCounts,
  humanize,
  isFailedAjax,
  issueKind,
  loadTone,
} from '../../lib/journey';
import { useWidth } from './shared';
import { clickable } from '../../lib/a11y';
import { ClickCounts } from '../ClickFlags';

// ---- Trace view: every visit as a bar on a (idle-compressed) timeline --------
/** The bars. Memoized: they only change when the step changes, not on every playback tick. */
const TraceRows = React.memo(function TraceRows({ visits, currentIndex, onJump, journey }) {
  const total = Math.max(1, journey.totalVirtual);
  const pct = (v) => `${(v / total) * 100}%`;
  return (
    <>
        {visits.map((v) => {
          const hasError = v.errors.length > 0;
          const failed = v.ajax.filter((a) => isFailedAjax(a.httpResponseCode)).length;
          const tone = hasError ? 'error' : v.idle ? 'idle' : loadTone(v.loadMs);
          return (
            <div
              key={v.index}
              className={`sd-trace__row${v.index === currentIndex ? ' sd-trace__row--current' : ''}`}
              {...clickable(() => onJump(v), 'button')}
            >
              <div
                className="sd-trace__label"
                title={`${humanize(v.screen)}${v.tab ? ` / ${humanize(v.tab)}` : ''}`}
              >
                <span className="sd-node__num">{v.index + 1}</span>
                <span className="sd-trace__name">
                  <span className="sd-trace__screen">
                    {humanize(v.screen)}
                    {v.nth > 1 && <span className="sd-node__loop"> ↻{v.nth}</span>}
                  </span>
                  {v.tab && <span className="sd-trace__tab">{humanize(v.tab)}</span>}
                </span>
              </div>
              <div className="sd-trace__lane">
                <div
                  className={`sd-trace__bar sd-trace__bar--${tone}`}
                  style={{ left: pct(v.vStart), width: `max(3px, ${pct(v.vDur)})` }}
                  title={`${humanize(v.screen)} · ${formatDuration(v.realDur)}${v.idle ? ' (idle)' : ''}${v.loadMs != null ? ` · load ${formatLoad(v.loadMs)}` : ''}${v.ajax.length ? ` · ${v.ajax.length} AJAX${failed ? ` (${failed} failed)` : ''}` : ''}${hasError ? ` · ${v.errors.length} errors` : ''}`}
                >
                </div>
                {v.ajax.map((a, i) => (
                  <span
                    key={`a${i}`}
                    className={`sd-trace__mark sd-trace__mark--${isFailedAjax(a.httpResponseCode) ? 'fail' : 'ajax'}`}
                    style={{ left: pct(journey.toVirtual(a.timestamp)) }}
                  />
                ))}
                {v.errors.map((e, i) => (
                  <span
                    key={`e${i}`}
                    className="sd-trace__mark sd-trace__mark--err"
                    style={{ left: pct(journey.toVirtual(e.timestamp)) }}
                  />
                ))}
                {v.actions
                  .filter((a) => issueKind(a))
                  .map((a, i) => (
                    <span
                      key={`c${i}`}
                      className={`sd-trace__mark sd-trace__mark--${issueKind(a)}`}
                      title={`${a.action} · ${issueKind(a) === 'errclick' ? 'error click' : `${issueKind(a)} click`}`}
                      style={{ left: pct(journey.toVirtual(a.timestamp)) }}
                    />
                  ))}
              </div>
              <div className="sd-trace__detail">
                <div className="sd-trace__d1">
                  <b>
                    {v.idle ? '⏸ idle ' : ''}
                    {formatDuration(v.realDur)}
                  </b>
                  {v.loadMs != null && (
                    <span className={`sd-trace__load sd-load--${loadTone(v.loadMs)}`}>
                      load {formatLoad(v.loadMs)}
                    </span>
                  )}
                </div>
                <div className="sd-trace__d2">
                  {hasError && (
                    <span className="sd-flag sd-flag--err">
                      {v.errors.length} error{v.errors.length === 1 ? '' : 's'}
                    </span>
                  )}
                  {v.ajax.length > 0 && (
                    <span className={`sd-flag ${failed ? 'sd-flag--fail' : 'sd-flag--ajax'}`}>
                      {v.ajax.length} AJAX{failed ? ` · ${failed} failed` : ''}
                    </span>
                  )}
                  <ClickCounts counts={clickIssueCounts(v.actions)} short />
                </div>
              </div>
            </div>
          );
        })}
    </>
  );
});

export default function TraceView({ visits, currentIndex, onJump, journey, pos }) {
  const total = Math.max(1, journey.totalVirtual);
  const pct = (v) => `${(v / total) * 100}%`;
  const ticks = 5;

  // The rows scroll on their own (like the Lanes view); the time axis stays put above them.
  const scroller = React.useRef(null);
  const width = useWidth(scroller);
  const [scrollbar, setScrollbar] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = scroller.current;
    if (el) setScrollbar(el.offsetWidth - el.clientWidth); // keep axis ticks aligned with the bars
  }, [width, visits.length]);

  // keep the current step in view while playing
  React.useEffect(() => {
    const el = scroller.current;
    const row = el && el.querySelector('.sd-trace__row--current');
    if (!row) return;
    if (row.offsetTop < el.scrollTop || row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, row.offsetTop - el.clientHeight / 2);
    }
  }, [currentIndex]);

  return (
    <div className="sd-trace">
      <div className="sd-trace__axis" style={{ paddingRight: scrollbar }}>
        <div className="sd-trace__label sd-trace__head">Step · screen</div>
        <div className="sd-trace__lane">
          {Array.from({ length: ticks + 1 }, (_, i) => (
            <span key={i} className="sd-trace__tick" style={{ left: `${(i / ticks) * 100}%` }}>
              {formatDuration(journey.toReal((i / ticks) * total) - journey.startedAt)}
            </span>
          ))}
        </div>
        <div className="sd-trace__detail sd-trace__head">What happened</div>
      </div>
      <div className="sd-trace__scroll" ref={scroller}>
        <div className="sd-trace__rows">
        <TraceRows visits={visits} currentIndex={currentIndex} onJump={onJump} journey={journey} />
        <div className="sd-trace__playhead">
          <div className="sd-trace__label" />
          <div className="sd-trace__lane">
            <span style={{ left: pct(Math.min(pos, total)) }} />
          </div>
          <div className="sd-trace__detail" />
        </div>
      </div>
      </div>
      <div className="sd-map__legend">
        <span>Time axis = elapsed session time; idle gaps are squeezed (hatched), so labels are not evenly spaced</span>
        <span>Bar colour = page load: green under 2 s, amber under 5 s, red from 5 s (red also = errors)</span>
        <span>
          <i className="sd-trace__key sd-trace__key--ajax" />
          AJAX
        </span>
        <span>
          <i className="sd-trace__key sd-trace__key--fail" />
          Failed AJAX
        </span>
        <span>
          <i className="sd-trace__key sd-trace__key--err" />
          Error
        </span>
        <span>
          <i className="sd-trace__key sd-trace__key--rage" />
          Rage click
        </span>
        <span>
          <i className="sd-trace__key sd-trace__key--dead" />
          Dead click
        </span>
        <span>
          <i className="sd-trace__key sd-trace__key--errclick" />
          Error click
        </span>
      </div>
    </div>
  );
}
