import React from 'react';
import { formatDuration, formatLoad } from '../../lib/format';
import { clickIssueCounts, humanize, loadTone, worstKind } from '../../lib/journey';
import { useWidth, clip } from './shared';
import { clickable } from '../../lib/a11y';

// ---- Map view: unique screens as nodes, transitions as arrows ---------------
// Fixed pixel sizes (the SVG is never scaled) and a snake layout, so the next
// screen in the journey is always a direct neighbour of the previous one.
const NODE_W = 176;
const NODE_H = 72;
const GAP_X = 72;
const GAP_Y = 64;
const PAD = 24;
const TOP = 52; // room above row 0 for loops and arcs
const BOTTOM = 44; // room below the last row for backward arcs


/** Path + label position for the edge a -> b. */
function routeEdge(a, b, hasReverse, forward) {
  const off = hasReverse ? 7 : 0;
  if (a === b) {
    const x = a.x + NODE_W - 52;
    const y = a.y;
    return {
      d: `M ${x} ${y} C ${x} ${y - 36}, ${x + 40} ${y - 36}, ${x + 40} ${y}`,
      lx: x + 20,
      ly: y - 30,
      anchor: 'middle',
    };
  }
  const dr = b.row - a.row;
  const dc = b.col - a.col;
  if (dr === 0 && Math.abs(dc) === 1) {
    const dir = dc > 0 ? 1 : -1;
    const y = a.cy + (dir > 0 ? -off : off);
    const x1 = dir > 0 ? a.x + NODE_W : a.x;
    const x2 = dir > 0 ? b.x : b.x + NODE_W;
    return { d: `M ${x1} ${y} L ${x2} ${y}`, lx: (x1 + x2) / 2, ly: y - 8, anchor: 'middle' };
  }
  if (dc === 0 && Math.abs(dr) === 1) {
    const dir = dr > 0 ? 1 : -1;
    const x = a.cx + (dir > 0 ? off : -off);
    const y1 = dir > 0 ? a.y + NODE_H : a.y;
    const y2 = dir > 0 ? b.y : b.y + NODE_H;
    return { d: `M ${x} ${y1} L ${x} ${y2}`, lx: x + 8, ly: (y1 + y2) / 2 + 4, anchor: 'start' };
  }
  if (dr === 0) {
    // same row, not adjacent: arc over the top (forward) or under the bottom (back)
    const up = forward ? -1 : 1;
    const y = up < 0 ? a.y : a.y + NODE_H;
    const lift = 30 + 12 * Math.min(4, Math.abs(dc));
    return {
      d: `M ${a.cx} ${y} C ${a.cx} ${y + up * lift}, ${b.cx} ${y + up * lift}, ${b.cx} ${y}`,
      lx: (a.cx + b.cx) / 2,
      ly: y + up * lift * 0.75 + (up < 0 ? -6 : 14),
      anchor: 'middle',
    };
  }
  // different rows: leave the bottom/top of a, enter the top/bottom of b
  const down = dr > 0;
  const y1 = down ? a.y + NODE_H : a.y;
  const y2 = down ? b.y : b.y + NODE_H;
  const k = GAP_Y * 1.1 * (down ? 1 : -1);
  return {
    d: `M ${a.cx} ${y1} C ${a.cx} ${y1 + k}, ${b.cx} ${y2 - k}, ${b.cx} ${y2}`,
    lx: (a.cx + b.cx) / 2 + 8,
    ly: (y1 + y2) / 2,
    anchor: 'start',
  };
}

function MapView({ visits, currentIndex, onJump }) {
  const ref = React.useRef(null);
  const width = useWidth(ref);
  const [hover, setHover] = React.useState(null);
  const [showAll, setShowAll] = React.useState(false);

  // Nodes: one per distinct screen, in order of first appearance.
  const nodes = [];
  const byScreen = {};
  visits.forEach((v) => {
    let n = byScreen[v.screen];
    if (!n) {
      n = { screen: v.screen, order: nodes.length, first: v.first || v, visits: 0, errors: 0, ms: 0, maxLoad: null, clicks: { rage: 0, dead: 0, errclick: 0, total: 0 } };
      byScreen[v.screen] = n;
      nodes.push(n);
    }
    n.visits += 1;
    n.errors += v.errors.length;
    const c = clickIssueCounts(v.actions);
    Object.keys(n.clicks).forEach((k) => {
      n.clicks[k] += c[k];
    });
    if (!v.idle) n.ms += v.realDur;
    if (v.loadMs != null) n.maxLoad = Math.max(n.maxLoad == null ? 0 : n.maxLoad, v.loadMs);
  });

  const perRow = width
    ? Math.floor((width - 2 * PAD + GAP_X) / (NODE_W + GAP_X))
    : 4;
  const cols = Math.max(1, Math.min(nodes.length, perRow));
  const rows = Math.ceil(nodes.length / cols);
  nodes.forEach((n, i) => {
    n.row = Math.floor(i / cols);
    const c = i % cols;
    n.col = n.row % 2 ? cols - 1 - c : c; // snake
    n.x = PAD + n.col * (NODE_W + GAP_X);
    n.y = TOP + n.row * (NODE_H + GAP_Y);
    n.cx = n.x + NODE_W / 2;
    n.cy = n.y + NODE_H / 2;
  });

  // Edges: one per (from -> to) pair with a count and the visit steps that use it.
  const edges = {};
  visits.forEach((v, i) => {
    if (!i) return;
    const from = visits[i - 1].screen;
    const key = `${from}>${v.screen}`;
    const e = (edges[key] = edges[key] || { from, to: v.screen, count: 0, steps: [] });
    e.count += 1;
    e.steps.push(i);
  });
  const edgeList = Object.values(edges);
  const maxCount = Math.max(1, ...edgeList.map((e) => e.count));
  const totalMs = Math.max(1, nodes.reduce((n, x) => n + x.ms, 0));

  const svgW = PAD * 2 + cols * NODE_W + (cols - 1) * GAP_X;
  const svgH = TOP + rows * NODE_H + (rows - 1) * GAP_Y + BOTTOM;
  const cur = visits[currentIndex];
  const visited = new Set(visits.slice(0, currentIndex + 1).map((v) => v.screen));
  // Links of the hovered screen (or, while playing, the current one) are shown in full.
  const focus = hover || (cur && cur.screen);

  return (
    <div className="sd-map" ref={ref}>
      <div className="sd-map__bar">
        <label>
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Show all links
        </label>
        <span>
          {nodes.length} screens · {visits.length} steps · hover a screen to see where it came from
          and went
        </span>
      </div>
      <svg className="sd-map__svg" width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`}>
        <defs>
          {['', 'done', 'on'].map((m) => (
            <marker
              key={m}
              id={`sd-arrow-${m || 'idle'}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerUnits="userSpaceOnUse"
              markerWidth="11"
              markerHeight="11"
              orient="auto"
            >
              <path d="M0,1 L10,5 L0,9 z" className={`sd-map__arrow${m ? ` sd-map__arrow--${m}` : ''}`} />
            </marker>
          ))}
        </defs>

        {edgeList.map((e) => {
          const a = byScreen[e.from];
          const b = byScreen[e.to];
          const adjacent =
            a === b ||
            (a.row === b.row && Math.abs(a.col - b.col) === 1) ||
            (a.col === b.col && Math.abs(a.row - b.row) === 1);
          const related = e.from === focus || e.to === focus;
          if (!adjacent && !related && !showAll) return null;
          const far = !adjacent && !related;
          const on = e.steps.includes(currentIndex);
          const done = !on && e.steps.some((i) => i <= currentIndex);
          const state = on ? 'on' : done ? 'done' : '';
          const route = routeEdge(a, b, !!edges[`${e.to}>${e.from}`], b.order > a.order);
          const w = 1.5 + (e.count / maxCount) * 2.5;
          return (
            <g key={`${e.from}>${e.to}`} className={`sd-map__edge${state ? ` sd-map__edge--${state}` : ''}${
                far ? ' sd-map__edge--far' : ''
              }${!adjacent && related ? ' sd-map__edge--focus' : ''}`}
            >
              <title>{`${humanize(e.from)} → ${humanize(e.to)} · ${e.count}×`}</title>
              <path d={route.d} strokeWidth={w} markerEnd={`url(#sd-arrow-${state || 'idle'})`} />
              {(e.count > 1 || a === b) && (
                <text x={route.lx} y={route.ly} textAnchor={route.anchor} className="sd-map__count">
                  ×{e.count}
                </text>
              )}
            </g>
          );
        })}

        {nodes.map((n) => {
          const isCur = cur && cur.screen === n.screen;
          const tone = n.maxLoad == null ? 'none' : loadTone(n.maxLoad);
          const name = humanize(n.screen);
          const barW = Math.max(4, (NODE_W - 28) * (n.ms / totalMs));
          return (
            <g
              key={n.screen}
              className={[
                'sd-map__node',
                isCur ? 'sd-map__node--current' : visited.has(n.screen) ? 'sd-map__node--past' : '',
                n.errors ? 'sd-map__node--error' : '',
              ].join(' ')}
              transform={`translate(${n.x}, ${n.y})`}
              {...clickable(() => onJump(n.first), 'button')}
              onMouseEnter={() => setHover(n.screen)}
              onMouseLeave={() => setHover(null)}
            >
              <title>
                {`${name} · ${n.visits} visit${n.visits > 1 ? 's' : ''} · ${formatDuration(n.ms)} on screen${
                  n.maxLoad != null ? ` · slowest load ${formatLoad(n.maxLoad)}` : ''
                }${n.errors ? ` · ${n.errors} errors` : ''}${
                  n.clicks.total
                    ? ` · ${n.clicks.rage} rage, ${n.clicks.dead} dead, ${n.clicks.errclick} error clicks`
                    : ''
                }`}
              </title>
              <rect className="sd-map__box" width={NODE_W} height={NODE_H} rx="10" />
              <text x="14" y="28" className="sd-map__name">
                {clip(name, 21)}
              </text>
              <text x="14" y="46" className="sd-map__sub">
                {n.visits}× visit{n.visits > 1 ? 's' : ''} · {formatDuration(n.ms)}
              </text>
              <rect className="sd-map__track" x="14" y={NODE_H - 14} width={NODE_W - 28} height="4" rx="2" />
              <rect className={`sd-map__fill sd-map__fill--${tone}`} x="14" y={NODE_H - 14} width={barW} height="4" rx="2" />
              <g transform="translate(0, 0)">
                <circle className="sd-map__badge" cx="0" cy="0" r="11" />
                <text x="0" y="4" textAnchor="middle" className="sd-map__badge-text">
                  {n.first.index + 1}
                </text>
              </g>
              {n.errors > 0 && (
                <g>
                  <circle className="sd-map__err" cx={NODE_W} cy="0" r="11" />
                  <text x={NODE_W} y="4" textAnchor="middle" className="sd-map__badge-text">
                    {n.errors}
                  </text>
                </g>
              )}
              {n.clicks.total > 0 && (
                <g>
                  <circle
                    className={`sd-map__click sd-map__click--${worstKind(n.clicks)}`}
                    cx={NODE_W}
                    cy={NODE_H}
                    r="11"
                  />
                  <text x={NODE_W} y={NODE_H + 4} textAnchor="middle" className="sd-map__badge-text">
                    {n.clicks.total}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
      <div className="sd-map__legend">
        <span><i className="sd-map__key sd-map__key--current" />Current</span>
        <span><i className="sd-map__key sd-map__key--past" />Visited</span>
        <span><i className="sd-map__key sd-map__key--error" />Has errors</span>
        <span><i className="sd-map__key sd-map__key--rage" />Rage, dead or error clicks (bottom-right badge)</span>
        <span>Bar = share of session time (colour = slowest load)</span>
        <span>Arrow thickness = how often · ×N = repeats</span>
        <span>Click a screen to jump to it</span>
        <span>Switch to Lanes for long or looping journeys</span>
      </div>
    </div>
  );
}

export default React.memo(MapView);
