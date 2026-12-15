import { useEffect, useState } from "react";

import { isOffline, lastGoodAt } from "@/lib/offline-data";

/**
 * Says, on every screen, that the line is down and how old what you are looking
 * at is. Stale numbers that look live are worse than no numbers.
 */
export function OfflineBanner() {
  const [offline, setOffline] = useState(() => isOffline());
  const [goodAt, setGoodAt] = useState<string | null>(() => lastGoodAt());

  useEffect(() => {
    const goOffline = () => {
      setOffline(true);
      setGoodAt(lastGoodAt());
    };
    const goOnline = () => setOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  useEffect(() => {
    if (offline) return;
    const timer = window.setInterval(() => setGoodAt(lastGoodAt()), 30000);
    return () => window.clearInterval(timer);
  }, [offline]);

  if (!offline) return null;

  const when = goodAt
    ? new Date(goodAt).toLocaleString("ar-EG", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
    : null;

  return (
    <div
      role="status"
      className="sticky top-0 z-40 border-b border-amber-500/50 bg-amber-100 px-4 py-2 text-center text-sm font-bold text-amber-950 dark:bg-amber-950/70 dark:text-amber-100"
    >
      مفيش اتصال — الشاشات بتعرض آخر بيانات محفوظة على الجهاز
      {when ? ` (آخر تحديث ${when})` : " (مفيش نسخة محفوظة لسه)"}. أي تعديل دلوقتي مش هيتم.
    </div>
  );
}
