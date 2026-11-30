// SIM-02: Synchronized timeline scrubber & persistent simulated-provenance banner.
// Reuses the pure virtual replay clock helpers from `lenses/logic/replay.ts`.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/AppContext';
import { Text } from '../../components/Text';
import { hostCopy } from '../../i18n/host';
import { SPEEDS, advance, indexAt, msOfIndex, totalMs, type Speed } from '../../lenses/logic/replay';
import type { SimEvent, SimSnapshot } from '../../sim/types';

interface Props {
  readonly events: readonly SimEvent[];
  readonly snapshot: SimSnapshot;
  readonly onStepChange: (stepIndex: number) => void;
}

export function SimTimelineBar({ events, snapshot, onStepChange }: Props) {
  const { lang } = useApp();
  const sim = hostCopy('PORTFOLIO_COPY', lang).review.sim;
  const total = events.length;

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [ms, setMs] = useState(() => msOfIndex(snapshot.stepIndex));
  const msRef = useRef(ms);
  msRef.current = ms;

  useEffect(() => {
    setMs(msOfIndex(snapshot.stepIndex));
  }, [snapshot.stepIndex]);

  useEffect(() => {
    if (!playing || total <= 1) return undefined;
    const id = window.setInterval(() => {
      const next = advance(msRef.current, 100, speed, events);
      msRef.current = next.ms;
      setMs(next.ms);
      const nextIdx = indexAt(next.ms, events);
      if (nextIdx !== snapshot.stepIndex) onStepChange(nextIdx);
      if (next.ended) setPlaying(false);
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, speed, events, total, snapshot.stepIndex, onStepChange]);

  const jump = (nextStep: number) => {
    setPlaying(false);
    const clamped = Math.max(0, Math.min(total - 1, nextStep));
    setMs(msOfIndex(clamped));
    onStepChange(clamped);
  };

  const togglePlay = () => {
    if (total <= 1) return;
    if (ms >= totalMs(events)) {
      setMs(0);
      onStepChange(0);
    }
    setPlaying((p) => !p);
  };

  const ev = snapshot.currentEvent;

  return (
    <section className="rv-sim-top" aria-label={sim.playbackLabel} data-testid="sim-timeline">
      <div className="rv-sim-banner" role="note" data-testid="sim-provenance-banner">
        {sim.banner}
      </div>

      <div className="rv-sim-bar">
        <div className="rv-sim-controls">
          <button
            type="button"
            className="rv-sim-btn"
            data-testid="sim-play"
            aria-pressed={playing}
            disabled={total <= 1}
            onClick={togglePlay}
          >
            {playing ? sim.pause : sim.play}
          </button>
          <button
            type="button"
            className="rv-sim-btn"
            data-testid="sim-prev"
            disabled={snapshot.stepIndex <= 0}
            onClick={() => jump(snapshot.stepIndex - 1)}
          >
            {sim.prev}
          </button>
          <button
            type="button"
            className="rv-sim-btn"
            data-testid="sim-next"
            disabled={snapshot.stepIndex >= total - 1}
            onClick={() => jump(snapshot.stepIndex + 1)}
          >
            {sim.next}
          </button>
          <button
            type="button"
            className="rv-sim-btn"
            data-testid="sim-reset"
            disabled={snapshot.stepIndex === 0 && !playing}
            onClick={() => jump(0)}
          >
            {sim.reset}
          </button>
        </div>

        <label className="rv-sim-scrub">
          <span className="rv-sim-counter" data-testid="sim-step-counter">
            <Text s={sim.stepCounter(total === 0 ? 0 : snapshot.stepIndex + 1, total)} />
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, total - 1)}
            value={snapshot.stepIndex}
            disabled={total <= 1}
            aria-label={sim.scrubLabel}
            data-testid="sim-scrubber"
            onChange={(e) => jump(Number(e.target.value))}
          />
        </label>

        <div className="rv-sim-speeds" role="group" aria-label={sim.speedLabel}>
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              type="button"
              className="rv-sim-speed"
              aria-pressed={speed === sp}
              onClick={() => setSpeed(sp)}
            >
              <bdi dir="ltr">{sp}x</bdi>
            </button>
          ))}
        </div>
      </div>

      {ev && (
        <div className="rv-sim-event" aria-live="polite" data-testid="sim-event-summary">
          <p className="rv-sim-event-text"><Text s={sim.beats[ev.beat]} /></p>
          <p className="rv-sim-citation">
            <span>{sim.citationLabel}: </span>
            <code dir="ltr">{ev.citation}</code>
          </p>
        </div>
      )}
    </section>
  );
}
