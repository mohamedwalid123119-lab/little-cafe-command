// The switch that puts this device's alerts on the phone in someone's pocket.
//
// It never asks for the notification permission by itself: the ask happens on
// this button, which is the moment the person at the station is thinking about
// alerts. An iPhone that is not on the home screen says so in Arabic instead of
// pretending it worked.

import { useCallback, useEffect, useState } from "react";
import { BellRing, BellOff, Loader2, X } from "lucide-react";

import { disablePush, enablePush, pushState, type PushState } from "@/lib/push";

export function PushToggle({
  tenantId,
  station,
  tr,
}: {
  tenantId: string;
  station: string;
  tr?: (ar: string, en: string) => string;
}) {
  const say = tr ?? ((ar: string) => ar);
  const [state, setState] = useState<PushState | "working">("off");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void pushState().then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, []);

  const toggle = useCallback(async () => {
    setState("working");
    setMessage(null);
    if (state === "on") {
      await disablePush();
      setState(await pushState());
      setMessage(say("اتقفلت التنبيهات على الجهاز ده.", "Alerts are off on this device."));
      return;
    }
    const outcome = await enablePush({ tenantId, station });
    setMessage(outcome.message);
    setState(await pushState());
  }, [say, state, station, tenantId]);

  if (state === "unsupported" || state === "unavailable") return null;

  const on = state === "on";
  const busy = state === "working";
  const label = busy
    ? say("لحظة…", "Working")
    : on
      ? say("تنبيهات الموبايل شغالة", "Phone alerts on")
      : state === "needs-install"
        ? say("شغّل تنبيهات الموبايل", "Phone alerts")
        : say("شغّل تنبيهات الموبايل", "Phone alerts");

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold ${on ? "border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100" : ""}`}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : on ? <BellRing className="size-4" /> : <BellOff className="size-4" />}
        {label}
      </button>
      {message && (
        <div className="absolute end-0 top-12 z-50 w-72 rounded-xl border bg-card p-3 text-xs leading-5 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <p>{message}</p>
            <button type="button" onClick={() => setMessage(null)} aria-label="close" className="shrink-0 rounded border p-0.5">
              <X className="size-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
