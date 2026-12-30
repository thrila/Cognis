import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { createPortal } from "react-dom";
import { Link } from "@/components/link";
import { usePageTitle } from "../components/layout/ScrollManager.js";
import { Film, H, W } from "../components/film/Film.js";
import { LENGTH } from "../components/film/time.js";

// The launch film with a play button and a bar to scrub. `?at=12.5` holds one moment and shows
// nothing else: that is how it is recorded (a "film:seek" event moves it).
// It starts silent, as browsers want; with sound on, the picture follows the music.

const held = (search: string): number | null => {
  const v = new URLSearchParams(search).get("at");
  const n = v === null || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(LENGTH, Math.max(0, n)) : null;
};
const calm = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function FilmPage(): ReactNode {
  usePageTitle("The film");
  const [still] = useState(() => held(window.location.search));
  const [t, setT] = useState(() => still ?? (calm() ? LENGTH : 0));
  const [on, setOn] = useState(() => still === null && !calm());
  const [loud, setLoud] = useState(false);
  const music = useRef<HTMLAudioElement | null>(null);
  const [scale, setScale] = useState(1);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const fit = (): void => {
      if (box.current !== null) setScale(still === null ? Math.min(box.current.clientWidth / W, (window.innerHeight - 190) / H) : 1);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [still]);
  useEffect(() => {
    if (still === null) return;
    const seek = (e: Event): void => {
      if (e instanceof CustomEvent && typeof e.detail === "number") setT(e.detail);
    };
    window.addEventListener("film:seek", seek);
    return () => window.removeEventListener("film:seek", seek);
  }, [still]);
  useEffect(() => {
    if (!on) return;
    let last: number | null = null;
    let frame = requestAnimationFrame(function step(now) {
      const gone = last === null ? 0 : Math.min(0.1, (now - last) / 1_000);
      last = now;
      const m = music.current;
      const heard = m !== null && !m.paused && !m.ended ? m.currentTime : null;
      setT((was) => Math.min(LENGTH, heard ?? was + gone));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [on]);
  const over = t >= LENGTH;
  useEffect(() => {
    if (over) setOn(false);
  }, [over]);
  /** Called from a press, which is what lets a browser play sound. */
  const sound = (playing: boolean, from: number): void => {
    const m = music.current;
    if (m === null) return;
    m.currentTime = from;
    if (playing) void m.play().catch(() => setLoud(false));
    else m.pause();
  };
  if (still !== null)
    return createPortal(
      <div data-theme="dark" className="film-still">
        <Film t={t} />
      </div>,
      document.body,
    );
  const Icon = on ? Pause : over ? RotateCcw : Play;
  return (
    <section data-theme="dark" className="film-page" aria-label="Cognis in half a minute">
      <div ref={box} className="film-box" style={{ height: H * scale }}>
        <div style={{ width: W * scale, height: H * scale }}>
          <div style={{ transform: `scale(${String(scale)})`, transformOrigin: "0 0", width: W, height: H }}>
            <Film t={t} />
          </div>
        </div>
      </div>
      <div className="film-bar">
        <button
          type="button"
          aria-label={on ? "Pause" : over ? "Play again" : "Play"}
          onClick={() => {
            const from = over ? 0 : t;
            setT(from);
            setOn(!on);
            sound(!on && loud, from);
          }}
        >
          <Icon aria-hidden size={20} />
        </button>
        <input type="range" aria-label="Where in the film" min={0} max={LENGTH} step={0.1} value={t} onChange={(e) => {
            const to = Number(e.target.value);
            setT(to);
            sound(on && loud, to);
          }} />
        <button
          type="button"
          aria-pressed={loud}
          aria-label="Sound"
          onClick={() => {
            // Turning it on starts the film again: the music is written to be heard from the start.
            const from = loud ? t : 0;
            setLoud(!loud);
            setT(from);
            if (!loud) setOn(true);
            sound(!loud, from);
          }}
        >
          {loud ? <Volume2 aria-hidden size={20} /> : <VolumeX aria-hidden size={20} />}
        </button>
        <audio ref={music} src="/film/score.m4a" preload="none" />
        <Link to="/app">Open the app</Link>
      </div>
      <p className="sr-only">
        Tell your agent what to trade. It writes the strategy. Cognis tests 144 versions of it: in the run shown 72 made money and none beat luck, so none would trade. One strategy can watch six markets at once. It stops at your limit, before the prop firm&rsquo;s. Garuda and Pump.fun are open for paper trading; HyroTrader, Breakout and FTMO are coming soon. An order goes from signal to size to fill, with its stop and target set. Everything trades on paper for twelve hours first.
      </p>
    </section>
  );
}
