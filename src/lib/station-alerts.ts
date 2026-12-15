// The ring a station hears when work lands on it.
//
// One ring for every station, because this is the one the cafe picked out: a
// square wave warbling between 880 Hz and 1250 Hz, switching every fifth of a
// second, at almost full amplitude. It is deliberately unpleasant - it has to
// cut through a grinder and a full room - and it runs for thirty seconds, or
// until the station handles the ticket, whichever comes first. Each station can
// be muted on its own device, and a muted station still shows the alert on
// screen.

import { useCallback, useEffect, useRef, useState } from "react";

const RING_MS = 30000;
/** How long each of the two notes holds before the other takes over. */
const NOTE_SECONDS = 0.2;
const LOW_HZ = 880;
const HIGH_HZ = 1250;
const RING_PEAK = 0.95;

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
  const oscillator = useRef<OscillatorNode | null>(null);
  const amplifier = useRef<GainNode | null>(null);
  const stopTimer = useRef<number | null>(null);
  const mutedRef = useRef(muted);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  /** Silences whatever is ringing now, without waiting for the 30 seconds. */
  const silence = useCallback(() => {
    if (stopTimer.current !== null) {
      window.clearTimeout(stopTimer.current);
      stopTimer.current = null;
    }
    const audio = context.current;
    const gain = amplifier.current;
    const osc = oscillator.current;
    amplifier.current = null;
    oscillator.current = null;
    if (audio && gain) {
      const now = audio.currentTime;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
      } catch {
        // A gain already ramping is left to finish; the oscillator stops anyway.
      }
    }
    if (osc) {
      try {
        osc.stop((audio?.currentTime ?? 0) + 0.03);
      } catch {
        // Already stopped.
      }
    }
  }, []);

  const stop = useCallback(() => {
    silence();
    setRinging(null);
  }, [silence]);

  const arm = useCallback(async () => {
    try {
      const AudioContextClass = window.AudioContext;
      if (!AudioContextClass) return;
      if (!context.current) context.current = new AudioContextClass();
      await context.current.resume();
      setArmed(true);
    } catch {
      // A browser that refuses audio still shows the alert on screen.
    }
  }, []);

  const ring = useCallback((key: string) => {
    setRinging((current) => (current === key ? current : key));
    if (stopTimer.current !== null) return; // already ringing

    const audio = context.current;
    if (!audio || audio.state !== "running" || mutedRef.current) {
      // Still show it for the full thirty seconds; only the sound is missing.
      stopTimer.current = window.setTimeout(() => {
        stopTimer.current = null;
        setRinging(null);
      }, RING_MS);
      return;
    }

    const start = audio.currentTime;
    const end = start + RING_MS / 1000;

    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(RING_PEAK, start + 0.01);
    gain.connect(audio.destination);

    const osc = audio.createOscillator();
    // A square wave is bright and cutting, which is the whole point.
    osc.type = "square";
    // The two notes alternate for the entire ring, one schedule, no gaps: a
    // chain of separate beeps leaves silent seams a noisy bar swallows.
    let at = start;
    let index = 0;
    while (at < end) {
      osc.frequency.setValueAtTime(index % 2 === 0 ? LOW_HZ : HIGH_HZ, at);
      at += NOTE_SECONDS;
      index += 1;
    }
    osc.connect(gain);
    osc.start(start);
    osc.stop(end);

    oscillator.current = osc;
    amplifier.current = gain;
    stopTimer.current = window.setTimeout(() => {
      stopTimer.current = null;
      amplifier.current = null;
      oscillator.current = null;
      setRinging(null);
    }, RING_MS);
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(mutedKey(station), next ? "1" : "0");
      } catch {
        // A device that refuses storage still keeps the choice for this session.
      }
      if (next) silence();
      else void arm();
      // A muted station should not hear its phone either.
      void import("@/lib/push").then((push) => push.syncPushMute(next)).catch(() => undefined);
      return next;
    });
  }, [arm, silence, station]);

  // A tab that closes mid-ring must not leave an oscillator running.
  useEffect(() => () => silence(), [silence]);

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
