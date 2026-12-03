import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

const CONTROL_APP_URL = "https://cafe-os-control.cafeos.workers.dev";

export const Route = createFileRoute("/_authenticated/support")({
  validateSearch: (search: Record<string, unknown>) => ({
    session: typeof search.session === "string" ? search.session : "",
    destination: search.destination === "settings" ? "settings" : "app",
  }),
  component: SupportEntry,
});

function SupportEntry() {
  const { user } = Route.useRouteContext();
  const { session, destination } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("جارٍ التحقق من جلسة التشغيل...");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function enter() {
      if (!session) {
        setError("معرّف جلسة التشغيل غير موجود.");
        return;
      }
      const { data, error: sessionError } = await supabase
        .from("platform_support_sessions")
        .select("id, actor_id, access_mode, expires_at, ended_at")
        .eq("id", session)
        .eq("actor_id", user.id)
        .maybeSingle();
      if (sessionError || !data) {
        if (!cancelled) setError(sessionError?.message ?? "جلسة التشغيل غير موجودة أو غير متاحة.");
        return;
      }
      if (data.ended_at || new Date(data.expires_at).getTime() <= Date.now()) {
        if (!cancelled) setError("انتهت صلاحية جلسة التشغيل.");
        return;
      }
      if (data.access_mode !== "operational") {
        if (!cancelled) setError("هذه جلسة قراءة فقط وليست جلسة تشغيل.");
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["my-memberships", user.id] });
      if (!cancelled) {
        setMessage("تم التحقق. جارٍ فتح نظام الكافيه...");
        if (destination === "settings") navigate({ to: "/app/settings", replace: true });
        else navigate({ to: "/app", replace: true });
      }
    }
    void enter();
    return () => { cancelled = true; };
  }, [session, destination, user.id, queryClient, navigate]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <section className="w-full max-w-lg rounded-2xl border p-6 text-center shadow-sm">
        {error ? <AlertTriangle className="mx-auto mb-3 size-8 text-destructive" /> : <Loader2 className="mx-auto mb-3 size-8 animate-spin text-amber-500" />}
        <h1 className="text-xl font-bold">دخول تشغيلي إداري</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error || message}</p>
        {error && (
          <Button className="mt-5" variant="outline" onClick={() => window.location.assign(`${CONTROL_APP_URL}/admin`)}>
            <ArrowLeft className="me-2 size-4" />العودة إلى السوبر أدمن
          </Button>
        )}
      </section>
    </main>
  );
}
