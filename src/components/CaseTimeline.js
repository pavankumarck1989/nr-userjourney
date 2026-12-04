import React from 'react';
import { clickable } from '../lib/a11y';
import { findStall } from '../lib/caseAnalysis';
import { formatDuration, formatStamp } from '../lib/format';
import { humanize } from '../lib/journey';
import { sessionColour } from '../lib/palette';

const nameOf = (v) => humanize(String(v || '')) || '—';
const BREAK_MS = 10 * 60 * 1000; // a quiet stretch at least this long is marked as a break

/** Bring the player into view after a jump, so the click visibly does something. */
function showPlayer() {
  const el = document.querySelector('.sd-page [data-sd="player"]');
  if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/**
 * The whole case on one picture: a row per session, a dot per screen reached, in the order
 * things happened. Dots are evenly spaced (not drawn to a clock) so a 55-minute session and a
 * 15-second visit are both readable; quiet stretches are marked with a numbered break instead.
 */
function CaseTimeline({ a, session, sessionInfo, onOpenSession, onJumpTs }) {
  const [picked, setPicked] = React.useState(null); // the dot last clicked in this session

  const model = React.useMemo(() => {
    const path = a.path;
    const n = Math.max(path.length, 1);
    const x = (i) => ((i + 0.5) / n) * 100;
    const stall = findStall(path);
    const stallFrom = stall ? path.findIndex((p) => p === stall.first) : -1;
    const pair = stall ? new Set(stall.screens) : null;
    const breaks = [];
    const seen = new Set(path.length ? [path[0].session] : []);
    for (let i = 1; i < path.length; i += 1) {
      const gap = path[i].ts - path[i - 1].ts;
      // mark every point where a new session begins, and any quiet stretch of 10 minutes or more
      const starts = !seen.has(path[i].session);
      seen.add(path[i].session);
      if (gap >= BREAK_MS || starts) {
        // coloured by the session that comes after the gap; `idle` = the same session carried on
        const k = a.sessions.findIndex((s) => s.session === path[i].session);
        breaks.push({ at: (i / n) * 100, ms: gap, colour: sessionColour(Math.max(k, 0)), idle: !starts });
      }
    }
    const lanes = a.sessions.map((s) => {
      const dots = [];
      path.forEach((p, i) => {
        if (p.session === s.session) {
          dots.push({ ...p, left: x(i), loop: stallFrom >= 0 && i >= stallFrom && pair.has(p.screen) });
        }
      });
      return { s, dots };
    });
    return { lanes, breaks, stall, n };
  }, [a]);

  if (a.sessions.length < 2) return null;
  const minWidth = Math.max(model.n * 15, 600); // keep dots readable; scroll sideways instead of squeezing

  const dotClick = (lane, d, mine, canOpen) =>
    mine
      ? () => {
          setPicked(d.ts);
          if (onJumpTs) onJumpTs(d.ts);
          showPlayer();
        }
      : canOpen
      ? () => onOpenSession(lane.s.session)
      : null;

  return (
    <div className="sd-tl">
      <div className="sd-section">Who worked on this case, and when</div>
      <div className="sd-muted sd-small" style={{ marginBottom: 6 }}>
        One row per session, oldest first; each dot is a screen reached, in the order it happened.
        Click a dot in <b>your</b> session to move the player to it, or any dot in another row to
        open that session. Numbered markers show where a new session starts, or where a session went quiet for 10 minutes or more, in the colour of the session that follows.
      </div>
      <div className="sd-tl__scroll">
        <div className="sd-tl__plot" style={{ minWidth }}>
          {model.lanes.map((lane, laneIndex) => {
            const { s, dots } = lane;
            const colour = sessionColour(laneIndex);
            const info = sessionInfo && sessionInfo[s.session];
            const mine = s.session === session;
            const canOpen = !mine && Boolean(info) && Boolean(onOpenSession);
            const lastScreen = dots.length ? dots[dots.length - 1].screen : null;
            const from = dots.length ? dots[0].left : 0;
            const to = dots.length ? dots[dots.length - 1].left : 0;
            return (
              <div key={s.session} className={`sd-tl__lane${mine ? ' sd-tl__lane--mine' : ''}`}>
                <div
                  className={`sd-tl__who${canOpen ? ' sd-tl__who--click' : ''}`}
                  {...(canOpen ? clickable(() => onOpenSession(s.session)) : {})}
                  title={`${formatStamp(s.first)} · ${s.events} events`}
                >
                  <span className="sd-tl__user">
                    <span className="sd-tl__swatch" style={{ background: colour }} />
                    {info ? info.userId || 'unknown user' : '…'}
                    {mine && <span className="sd-chip">this session</span>}
                  </span>
                  <span className="sd-muted sd-small">
                    {info && info.userRole ? `${info.userRole} · ` : ''}
                    {formatStamp(s.first)}
                  </span>
                  <span className="sd-muted sd-small">
                    {dots.length} screen{dots.length === 1 ? '' : 's'}
                    {lastScreen ? ` · ended on ${nameOf(lastScreen)}` : ''}
                  </span>
                </div>
                <div className="sd-tl__track">
                  {model.breaks.map((b) => (
                    <span key={b.at} className="sd-tl__cut" style={{ left: `${b.at}%`, borderLeftColor: b.colour }} />
                  ))}
                  {dots.length > 1 && (
                    <span className="sd-tl__bar" style={{ left: `${from}%`, width: `${to - from}%`, background: colour, opacity: 0.45 }} />
                  )}
                  {dots.map((d, i) => {
                    const go = dotClick(lane, d, mine, canOpen);
                    return (
                      <span
                        key={i}
                        className={`sd-tl__dot${d.loop ? ' sd-tl__dot--loop' : ''}${go ? ' sd-tl__dot--go' : ''}${
                          picked === d.ts && mine ? ' sd-tl__dot--picked' : ''
                        }`}
                        style={{ left: `${d.left}%`, background: colour }}
                        title={`${formatStamp(d.ts)} · ${nameOf(d.screen)}${d.tab ? ` / ${d.tab}` : ''}${
                          go ? (mine ? ' — click to move the player here' : ' — click to open this session') : ''
                        }`}
                        {...(go ? clickable(go, 'button') : {})}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
          {model.breaks.length > 0 && (
            <div className="sd-tl__lane sd-tl__lane--axis">
              <div className="sd-tl__who" />
              <div className="sd-tl__track sd-tl__track--axis">
                {model.breaks.map((b, i) => (
                  <span
                    key={b.at}
                    className="sd-tl__breaknum"
                    style={{ left: `${b.at}%`, background: b.colour }}
                    title={`${formatDuration(b.ms)} with no activity`}
                  >
                    {i + 1}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="sd-tl__legend sd-muted sd-small">
        {model.stall && (
          <span className="sd-tl__legenditem">
            <span className="sd-tl__dot sd-tl__dot--loop sd-tl__dot--static" />
            ringed = the back-and-forth at the end ({nameOf(model.stall.screens[1])} / {nameOf(model.stall.screens[0])})
          </span>
        )}
        {model.breaks.map((b, i) => (
          <span key={b.at} className="sd-tl__legenditem">
            <span className="sd-tl__breaknum sd-tl__breaknum--static" style={{ background: b.colour }}>
              {i + 1}
            </span>
            {formatDuration(b.ms)} later{b.idle ? ' (quiet inside the same session)' : ' (next session starts)'}
          </span>
        ))}
      </div>
    </div>
  );
}

export default React.memo(CaseTimeline);
