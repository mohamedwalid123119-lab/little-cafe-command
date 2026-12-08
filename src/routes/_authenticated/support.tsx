import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Loader2, LogIn } from "lucide-react";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { authService } from "@/lib/auth/service";

const CONTROL_APP_URL = "https://cafe-os-control.cafeos.workers.dev";

export const Route = createFileRoute("/_authenticated/support")({
  validateSearch: (search: Record<string, unknown>) => ({
    session: typeof search.session === "string" ? search.session : "",
    destination: search.destination === "settings" ? "settings" : "app",
  }),
  component: SupportEntry,
});

type Failure = "" | "missing" | "other-account" | "expired" | "read-only" | "query";

function SupportEntry() {
  const { user } = Route.useRouteContext();
  const { session, destination } = Route.useSearch();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [message, setMessage] = useState("جارٍ التحقق من جلسة التشغيل...");
  const [error, setError] = useState("");
  const [failure, setFailure] = useState<Failure>("");
  const [busy, setBusy] = useState(false);

  // Coming back here after signing in again as the platform admin must land on
  // the same support session, so the sign-in link carries this whole address.
  const supportPath = `/support?session=${encodeURIComponent(session)}&destination=${encodeURIComponent(destination)}`;

  useEffect(() => {
    let cancelled = false;
    async function enter() {
      if (!session) {
        setError("معرّف جلسة التشغيل غير موجود.");
        setFailure("missing");
        return;
      }
      const { data, error: sessionError } = await supabase
        .from("platform_support_sessions")
        .select("id, actor_id, access_mode, expires_at, ended_at")
        .eq("id", session)
        .eq("actor_id", user.id)
        .maybeSingle();
      if (cancelled) return;
      if (sessionError) {
        setError(sessionError.message);
        setFailure("query");
        return;
      }
      if (!data) {
        // The row is visible only to the platform admin who started it. Seeing none
        // here means this browser is signed in to the cafe app as somebody else -
        // usually the cafe owner - so the session can never be entered from here.
        setError(
          `جلسة الدعم دي مفتوحة بحساب مدير المنصة، وأنت داخل هنا بحساب ${user.email ?? "تاني"}. ` +
            "اقفل الجلسة الحالية وادخل بحساب مدير المنصة، وهترجع لنفس الجلسة على طول.",
        );
        setFailure("other-account");
        return;
      }
      if (data.ended_at || new Date(data.expires_at).getTime() <= Date.now()) {
        setError("انتهت صلاحية جلسة التشغيل. ابدأ جلسة جديدة من السوبر أدمن.");
        setFailure("expired");
        return;
      }
      if (data.access_mode !== "operational") {
        setError("هذه جلسة قراءة فقط وليست جلسة تشغيل.");
        setFailure("read-only");
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["my-memberships", user.id] });
      if (!cancelled) {
        setMessage("تم التحقق. جارٍ فتح نظام الكافيه...");
        navigate({ to: destination === "settings" ? "/app/settings" : "/app", replace: true });
      }
    }
    void enter();
    return () => { cancelled = true; };
  }, [session, destination, user.id, user.email, queryClient, navigate]);

  async function signInAsPlatformAdmin() {
    if (busy) return;
    setBusy(true);
    try {
      await authService.signOut();
    } finally {
      window.location.assign(`/auth?redirect=${encodeURIComponent(supportPath)}`);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <section className="w-full max-w-lg rounded-2xl border p-6 text-center shadow-sm">
        {error ? <AlertTriangle className="mx-auto mb-3 size-8 text-destructive" /> : <Loader2 className="mx-auto mb-3 size-8 animate-spin text-amber-500" />}
        <h1 className="text-xl font-bold">دخول تشغيلي إداري</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error || message}</p>
        {failure === "other-account" && (
          <Button className="mt-5 w-full gap-2" disabled={busy} onClick={() => void signInAsPlatformAdmin()}>
            <LogIn className="size-4" />
            {busy ? "جارٍ تسجيل الخروج..." : "تسجيل الخروج والدخول بحساب مدير المنصة"}
          </Button>
        )}
        {error && (
          <Button className="mt-3 w-full" variant="outline" onClick={() => window.location.assign(`${CONTROL_APP_URL}/admin`)}>
            <ArrowLeft className="me-2 size-4" />
            {failure === "expired" ? "ابدأ جلسة جديدة من السوبر أدمن" : "العودة إلى السوبر أدمن"}
          </Button>
        )}
      </section>
    </main>
  );
}
