import React from 'react';
import { formatDuration, formatLoad } from '../../lib/format';
import { clickIssueCounts, humanize, worstKind } from '../../lib/journey';
import { useWidth } from './shared';
import { clickable } from '../../lib/a11y';

// ---- Lanes view: one row per screen, one column per step -------------------
// The screen names live in their own column and the step numbers in their own
// strip, so neither scrolls out of sight while you scroll the plot.
const LANE_H = 32;
const LABEL_W = 260;
const HEAD_H = 28;
const MAX_BODY_H = 480;
const PAD_X = 8;
const COL_MIN = 28;
const COL_MAX = 110;
const SCROLLBAR = 16; // room for the plot's horizontal scrollbar, so both columns end together

function LanesView({ visits, currentIndex, onJump }) {
  const plotRef = React.useRef(null);
  const labelsRef = React.useRef(null);
  const headRef = React.useRef(null);
  const width = useWidth(plotRef);

  const order = [];
  const rowOf = {};
  const stats = {};
  visits.forEach((v) => {
    if (rowOf[v.screen] == null) {
      rowOf[v.screen] = order.length;
      order.push(v.screen);
      stats[v.screen] = { visits: 0, errors: 0 };
    }
    stats[v.screen].visits += 1;
    stats[v.screen].errors += v.errors.length;
  });

  // Stretch the columns to fill the panel (but never below COL_MIN / above COL_MAX).
  const avail = (width || 700) - 2 * PAD_X;
  const COL_W = Math.max(COL_MIN, Math.min(COL_MAX, avail / Math.max(1, visits.length)));
  const showDur = COL_W >= 52;
  const stepEvery = COL_W >= 52 ? 1 : COL_W >= 36 ? 2 : 5;
  const x = (i) => PAD_X + i * COL_W + COL_W / 2;
  const y = (r) => r * LANE_H + LANE_H / 2;
  const needed = 2 * PAD_X + visits.length * COL_W;
  const W = Math.max(width || 0, needed);
  const scrollsSideways = needed > (width || 0) + 1;
  const H = order.length * LANE_H;
  const bodyH = Math.min(MAX_BODY_H, H + (scrollsSideways ? SCROLLBAR : 0));
  const cur = visits[currentIndex];
  const curRow = cur ? rowOf[cur.screen] : -1;

  // keep the names and the step numbers in line with the plot as it scrolls
  const sync = () => {
    const p = plotRef.current;
    if (labelsRef.current) labelsRef.current.scrollTop = p.scrollTop;
    if (headRef.current) headRef.current.scrollLeft = p.scrollLeft;
  };

  // keep the current step in view while playing
  React.useEffect(() => {
    const el = plotRef.current;
    if (!el || !cur) return;
    const cx = x(currentIndex);
    if (cx < el.scrollLeft + 40 || cx > el.scrollLeft + el.clientWidth - 40) {
      el.scrollLeft = Math.max(0, cx - el.clientWidth / 2);
    }
    const cy = y(rowOf[cur.screen]);
    if (cy < el.scrollTop + 10 || cy > el.scrollTop + el.clientHeight - 20) {
      el.scrollTop = Math.max(0, cy - el.clientHeight / 2);
    }
  }, [currentIndex, COL_W]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="sd-lanes">
      <div className="sd-lanes__top">
        <div className="sd-lanes__corner" style={{ width: LABEL_W }}>
          <span>Screen</span>
          <span>visits · errors</span>
        </div>
        <div className="sd-lanes__head" ref={headRef}>
          <svg width={W} height={HEAD_H} viewBox={`0 0 ${W} ${HEAD_H}`}>
            <rect
              x={x(currentIndex) - COL_W / 2}
              y="2"
              width={COL_W}
              height={HEAD_H - 2}
              className="sd-lanes__cursor"
            />
            {visits.map((v, i) =>
              i % stepEvery === 0 || i === currentIndex ? (
                <text
                  key={`h${i}`}
                  x={x(i)}
                  y="19"
                  textAnchor="middle"
                  className={`sd-lanes__step${i === currentIndex ? ' sd-lanes__step--current' : ''}`}
                >
                  {i + 1}
                </text>
              ) : null
            )}
          </svg>
        </div>
      </div>

      <div className="sd-lanes__main" style={{ height: bodyH }}>
        <div className="sd-lanes__labels" ref={labelsRef} style={{ width: LABEL_W }}>
          {order.map((screen, r) => (
            <div
              key={screen}
              className={`sd-lanes__lrow${r % 2 ? ' sd-lanes__lrow--alt' : ''}${
                r === curRow ? ' sd-lanes__lrow--current' : ''
              }`}
              style={{ height: LANE_H }}
              title={humanize(screen)}
            >
              <span className="sd-lanes__lname">{humanize(screen)}</span>
              <span className="sd-lanes__lmeta">
                {stats[screen].visits}×{stats[screen].errors ? ` · ${stats[screen].errors} err` : ''}
              </span>
            </div>
          ))}
          {scrollsSideways && <div style={{ height: SCROLLBAR }} />}
        </div>

        <div className="sd-lanes__plot" ref={plotRef} onScroll={sync}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="sd-lanes__svg">
            {order.map((screen, r) => (
              <g
                key={screen}
                className={r === curRow ? 'sd-lanes__lane sd-lanes__lane--current' : 'sd-lanes__lane'}
              >
                <rect x="0" y={r * LANE_H} width={W} height={LANE_H} className="sd-lanes__stripe" />
              </g>
            ))}
            <rect
              x={x(currentIndex) - COL_W / 2}
              y="0"
              width={COL_W}
              height={H}
              className="sd-lanes__cursor"
            />
            {visits.slice(1).map((v, k) => {
              const i = k + 1;
              const prev = visits[i - 1];
              const state = i === currentIndex ? 'on' : i < currentIndex ? 'done' : '';
              return (
                <line
                  key={`l${i}`}
                  x1={x(i - 1)}
                  y1={y(rowOf[prev.screen])}
                  x2={x(i)}
                  y2={y(rowOf[v.screen])}
                  className={`sd-lanes__seg${state ? ` sd-lanes__seg--${state}` : ''}`}
                />
              );
            })}
            {visits.map((v, i) => {
              const state = i === currentIndex ? 'current' : i < currentIndex ? 'past' : 'future';
              const clicks = clickIssueCounts(v.actions);
              const clickKind = worstKind(clicks);
              return (
                <circle
                  key={`d${i}`}
                  cx={x(i)}
                  cy={y(rowOf[v.screen])}
                  r={i === currentIndex ? 8.5 : 6.5}
                  className={`sd-lanes__dot sd-lanes__dot--${state}${
                    v.errors.length ? ' sd-lanes__dot--error' : ''
                  }${v.idle ? ' sd-lanes__dot--idle' : ''}${v.nth > 1 ? ' sd-lanes__dot--repeat' : ''}${
                    clickKind ? ` sd-lanes__dot--click-${clickKind}` : ''
                  }`}
                  {...clickable(() => onJump(v), 'button')}
                >
                  <title>
                    {`#${i + 1} ${humanize(v.screen)}${v.tab ? ` / ${humanize(v.tab)}` : ''} · ${formatDuration(
                      v.realDur
                    )}${v.idle ? ' (idle)' : ''}${v.loadMs != null ? ` · load ${formatLoad(v.loadMs)}` : ''}${
                      v.errors.length ? ` · ${v.errors.length} errors` : ''
                    }${v.nth > 1 ? ` · visit ${v.nth}` : ''}${
                      clicks.total
                        ? ` · ${clicks.rage} rage, ${clicks.dead} dead, ${clicks.errclick} error clicks`
                        : ''
                    }`}
                  </title>
                </circle>
              );
            })}
            {showDur &&
              visits.map((v, i) => (
                <text
                  key={`t${i}`}
                  x={x(i)}
                  y={y(rowOf[v.screen]) - 11}
                  textAnchor="middle"
                  className="sd-lanes__dur"
                >
                  {v.idle ? '⏸ ' : ''}
                  {formatDuration(v.realDur)}
                </text>
              ))}
          </svg>
        </div>
      </div>

      <div className="sd-map__legend">
        <span>Rows = screens in first-visit order · columns = steps in time order</span>
        <span>Line going back up to an earlier row = the user returned to a screen</span>
        <span>Red dot = errors · hollow = idle gap · click a dot to jump</span>
      </div>
    </div>
  );
}

export default React.memo(LanesView);
