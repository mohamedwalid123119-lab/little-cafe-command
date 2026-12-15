// The ring a station hears when work lands on it.
//
// A soft chime disappears under a grinder and a room full of people, so this is
// deliberately an alarm: three harsh square-wave beeps in a burst, the burst
// repeating almost every second for thirty seconds - long enough to walk back to
// the screen - and stopping the moment the station handles it. Each station can
// be muted on its own device, and a muted station still shows the alert, it just
// does not make a sound.

import { useCallback, useEffect, useRef, useState } from "react";

const RING_MS = 30000;
// One burst almost every second: urgent without becoming a single continuous
// tone nobody can talk over.
const CHIME_GAP_MS = 900;
// Loud on purpose. The old chime peaked at 0.18 of full scale, which a phone
// speaker in a cafe simply does not carry.
const RING_PEAK = 0.7;
const BEEP_SECONDS = 0.11;
const BEEP_GAP_SECONDS = 0.05;
// Alternating pitch reads as an alarm; the same note three times reads as a beep.
const BURST_HZ = [1250, 1650, 1250];

function mutedKey(station: string) {
  return `cafeos-alerts-muted:${station}`;
}

function readMuted(station: string): boolean {
  try {
    return window.localStorage.getItem(mutedKey(station)) === "1";
  } catch {
    return false;
  }
}

export type StationRing = {
  /** The browser has been unlocked by a tap, so sound can play. */
  armed: boolean;
  muted: boolean;
  /** The event key currently ringing, or null. */
  ringing: string | null;
  arm: () => Promise<void>;
  toggleMute: () => void;
  /** Start (or continue) the ring for this event. */
  ring: (key: string) => void;
  stop: () => void;
};

export function useStationRing(station: string, options?: { autoArm?: boolean }): StationRing {
  const [armed, setArmed] = useState(false);
  const [muted, setMuted] = useState(() => readMuted(station));
  const [ringing, setRinging] = useState<string | null>(null);
  const context = useRef<AudioContext | null>(null);
  const chimeTimer = useRef<number | null>(null);
  const stopTimer = useRef<number | null>(null);
  const mutedRef = useRef(muted);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const clearTimers = useCallback(() => {
    if (chimeTimer.current !== null) {
      window.clearInterval(chimeTimer.current);
      chimeTimer.current = null;
    }
    if (stopTimer.current !== null) {
      window.clearTimeout(stopTimer.current);
      stopTimer.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    clearTimers();
    setRinging(null);
  }, [clearTimers]);

  const chime = useCallback(() => {
    const audio = context.current;
    if (!audio || audio.state !== "running" || mutedRef.current) return;
    const start = audio.currentTime;
    const gain = audio.createGain();
    gain.connect(audio.destination);

    let at = start;
    for (const hz of BURST_HZ) {
      const osc = audio.createOscillator();
      // A square wave is bright and cutting - the point of the whole thing.
      osc.type = "square";
      osc.frequency.setValueAtTime(hz, at);
      osc.connect(gain);
      osc.start(at);
      osc.stop(at + BEEP_SECONDS);
      at += BEEP_SECONDS + BEEP_GAP_SECONDS;
    }

    // One envelope over the burst: it opens hard on the first beep and closes at
    // the end of the last one, so the gaps between beeps stay silent.
    const end = at - BEEP_GAP_SECONDS;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(RING_PEAK, start + 0.01);
    gain.gain.setValueAtTime(RING_PEAK, Math.max(start + 0.011, end - 0.02));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
  }, []);

  const arm = useCallback(async () => {
    try {
      const AudioContextClass = window.AudioContext;
      if (!AudioContextClass) return;
      if (!context.current) context.current = new AudioContextClass();
      await context.current.resume();
      setArmed(true);
      chime();
    } catch {
      // A browser that refuses audio still shows the alert on screen.
    }
  }, [chime]);

  const ring = useCallback((key: string) => {
    setRinging((current) => (current === key ? current : key));
    if (chimeTimer.current !== null) return;
    chime();
    chimeTimer.current = window.setInterval(chime, CHIME_GAP_MS);
    stopTimer.current = window.setTimeout(() => {
      clearTimers();
      setRinging(null);
    }, RING_MS);
  }, [chime, clearTimers]);

  const toggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(mutedKey(station), next ? "1" : "0");
      } catch {
        // A device that refuses storage still keeps the choice for this session.
      }
      if (!next) void arm();
      // A muted station should not hear its phone either.
      void import("@/lib/push").then((push) => push.syncPushMute(next)).catch(() => undefined);
      return next;
    });
  }, [arm, station]);

  // A browser tab that was hidden when the ring started keeps the timers honest.
  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (!options?.autoArm) return;
    const unlock = () => { void arm(); };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [arm, options?.autoArm]);

  return { armed, muted, ringing, arm, toggleMute, ring, stop };
}
