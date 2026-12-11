import { useCallback, useEffect, useRef, useState } from "react";

// Replay of a finished run on screen: a cursor that moves through the ticks at 1x to 50x
// (1x is one tick per second, as recorded). null means "show everything".

export const SPEEDS = [1, 5, 20, 50] as const;
export type Speed = (typeof SPEEDS)[number];

export interface Playback {
  cursor: number | null;
  playing: boolean;
  speed: Speed;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  step: () => void;
  seek: (tick: number | null) => void;
  setSpeed: (s: Speed) => void;
}

const FRAME_MS = 100;

export function usePlayback(first: number, last: number): Playback {
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(20);
  const carry = useRef(0);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      carry.current += (speed * FRAME_MS) / 1000;
      const whole = Math.floor(carry.current);
      if (whole === 0) return;
      carry.current -= whole;
      setCursor((c) => {
        const next = Math.min(last, (c ?? first) + whole);
        if (next >= last) setPlaying(false);
        return next;
      });
    }, FRAME_MS);
    return () => window.clearInterval(id);
  }, [playing, speed, first, last]);

  const play = useCallback(() => {
    setCursor((c) => (c === null || c >= last ? first : c));
    carry.current = 0;
    setPlaying(true);
  }, [first, last]);
  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => (playing ? setPlaying(false) : play()), [playing, play]);
  const step = useCallback(() => {
    setPlaying(false);
    setCursor((c) => Math.min(last, (c ?? first - 1) + 1));
  }, [first, last]);
  const seek = useCallback((tick: number | null) => setCursor(tick === null ? null : Math.max(first, Math.min(last, tick))), [first, last]);

  return { cursor, playing, speed, play, pause, toggle, step, seek, setSpeed };
}
