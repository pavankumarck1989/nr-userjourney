import React from 'react';
import StepsView from './flow/StepsView';
import MapView from './flow/MapView';
import LanesView from './flow/LanesView';
import TraceView from './flow/TraceView';

const VIEWS = [
  { id: 'steps', label: 'Steps', View: StepsView },
  { id: 'map', label: 'Map', View: MapView },
  { id: 'lanes', label: 'Lanes', View: LanesView },
  { id: 'trace', label: 'Trace', View: TraceView },
];

/** Journey path with a Steps / Map / Trace switcher. */
function FlowMap({ pos, stepsAreLoads, ...rest }) {
  const steps = rest.visits.length;
  const distinct = new Set(rest.visits.map((v) => v.screen)).size;
  // Few distinct screens but many steps (e.g. one page loaded again and again): a graph or a
  // swim-lane has almost nothing to draw, so start on the timeline. Many screens crowd the
  // graph, so start on Lanes for those.
  // (only for applications that send no screen names; apps with navigationLog keep their usual default)
  const fewScreens = Boolean(stepsAreLoads) && distinct <= 2 && steps >= 4;
  const [view, setView] = React.useState(() =>
    fewScreens ? 'trace' : distinct > 12 ? 'lanes' : 'map'
  );
  const { View } = VIEWS.find((v) => v.id === view);
  return (
    <>
      <div className="sd-viewswitch">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            className={`sd-btn${view === v.id ? ' sd-btn--on' : ''}`}
            onClick={() => setView(v.id)}
          >
            {v.label}
          </button>
        ))}
      </div>
      {fewScreens && (view === 'map' || view === 'lanes') && (
        <div className="sd-banner">
          This session has only {distinct} distinct screen{distinct === 1 ? '' : 's'} across {steps}{' '}
          steps, so this view is small.{' '}
          <button type="button" className="sd-btn sd-btn--small" onClick={() => setView('trace')}>
            Show every step in Trace
          </button>
        </div>
      )}
      {/* only the Trace view draws the playhead, so only it gets the playback position;
          the other views are memoized and then skip the 10-per-second re-renders */}
      <View {...rest} {...(view === 'trace' ? { pos } : {})} />
    </>
  );
}

export default React.memo(FlowMap);
