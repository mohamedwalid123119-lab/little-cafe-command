
import { useEffect, useState } from "react";
import { createFileRoute, Outlet, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Languages, Moon, Sun } from "lucide-react";

import { AppSidebar } from "@/components/app-sidebar";
import { useAppPreferences } from "@/components/app-preferences";
import { Button } from "@/components/ui/button";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { OfflineBanner } from "@/components/offline-banner";
import { supabase } from "@/integrations/supabase/client";
import { authService } from "@/lib/auth/service";
import { activeNavItem, NAV_ITEMS } from "@/lib/nav";
import { hasModule, isFeatureEnabled, type TenantRole } from "@/lib/permissions";
import { q } from "@/lib/queries";

const CONTROL_APP_URL = "https://cafe-os-control.cafeos.workers.dev";

export const Route = createFileRoute("/_authenticated/app")({
  beforeLoad: async ({ context }) => {
    const memberships = await context.queryClient.ensureQueryData(q.myMemberships(context.user.id));
    if (memberships.length === 0) throw redirect({ to: "/onboarding", replace: true });
  },
  component: AppLayout,
});

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function AppLayout() {
  const { user } = Route.useRouteContext();
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const onInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", onInstallPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onInstallPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function installPwa() {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
    } catch (error) {
      console.warn("[CAFE OS] PWA install prompt failed", error);
    }
  }

  const { language, theme, toggleLanguage, toggleTheme } = useAppPreferences();
  const isArabic = language === "ar";
  const { data: supportSession, isFetched: supportSessionFetched, isError: supportSessionError } = useQuery({
    queryKey: ["active-support-session", user.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("platform_support_sessions")
        .select("id, tenant_id, reason, expires_at")
        .eq("actor_id", user.id)
        .eq("access_mode", "operational")
        .is("ended_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    refetchInterval: 10000,
  });

  async function returnToPlatformAdmin() {
    if (!supportSession) return;
    const { error } = await supabase.rpc("platform_admin_end_support_session", {
      _session_id: supportSession.id,
      _reason: "closed_from_operational_support",
    });
    if (error) {
      window.alert(error.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["my-memberships", user.id] });
    await queryClient.invalidateQueries({ queryKey: ["active-support-session", user.id] });
    window.location.assign(`${CONTROL_APP_URL}/admin`);
  }

  const membership = memberships[0];
  const tenantId = membership?.tenant_id;
  useEffect(() => {
    if (supportSessionFetched && !supportSessionError && !supportSession && (membership as { support_session_id?: string } | undefined)?.support_session_id) {
      void queryClient.invalidateQueries({ queryKey: ["my-memberships", user.id] });
      window.location.assign(`${CONTROL_APP_URL}/admin`);
    }
  }, [supportSessionFetched, supportSessionError, supportSession, membership, queryClient, user.id, navigate]);

  const { data: accessState } = useQuery({
    queryKey: ["tenant-access-state", tenantId],
    enabled: !!tenantId,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_my_tenant_access_state", { _tenant: tenantId! });
      if (error) throw error;
      return data as {
        access_state: string;
        can_operate: boolean;
        admin_suspension_reason: string | null;
        trial_ends_at: string | null;
        current_period_end: string | null;
        grace_period_ends_at: string | null;
        features: Record<string, boolean> | string[];
      };
    },
  });
  const accessMessages: Record<string, { title: string; body: string }> = {
    admin_suspended: {
      title: isArabic ? "حساب الكافيه موقوف إداريًا" : "Cafe account administratively suspended",
      body: isArabic ? "تم إيقاف العمليات مؤقتًا بواسطة إدارة المنصة. بياناتك وسجلاتك محفوظة. السبب: " + (accessState?.admin_suspension_reason || "يرجى التواصل مع إدارة CAFE OS.") : "Operations are temporarily disabled by platform administration. Your data and history are preserved. Reason: " + (accessState?.admin_suspension_reason || "Contact CAFE OS support."),
    },
    paused: {
      title: isArabic ? "الاشتراك متوقف مؤقتًا" : "Subscription paused",
      body: isArabic ? "الحساب متاح للعرض فقط، والعمليات غير متاحة حتى استئناف الاشتراك." : "This account is view-only. Operations remain unavailable until the subscription is resumed.",
    },
    subscription_suspended: {
      title: isArabic ? "الاشتراك موقوف" : "Subscription suspended",
      body: isArabic ? "تم تعليق الاشتراك. تواصل مع إدارة المنصة لمعرفة المطلوب لإعادة التفعيل." : "The subscription has been suspended. Contact platform administration to restore access.",
    },
    expired: {
      title: isArabic ? "انتهت صلاحية الاشتراك" : "Subscription expired",
      body: isArabic ? "يمكنك مراجعة بياناتك، لكن العمليات متوقفة حتى تجديد الاشتراك." : "You can review your data, but operations are disabled until renewal.",
    },
    cancelled: {
      title: isArabic ? "الاشتراك ملغي" : "Subscription cancelled",
      body: isArabic ? "الحساب للعرض فقط. تواصل مع إدارة المنصة إذا كنت تريد إعادة الاشتراك." : "This account is view-only. Contact platform administration if you want to reactivate.",
    },
    grace: {
      title: isArabic ? "الاشتراك يحتاج إلى تجديد" : "Subscription renewal required",
      body: isArabic ? "الحساب داخل مهلة السماح الحالية. يرجى التجديد قبل انتهاء المهلة لتجنب إيقاف العمليات." : "The account is in its grace period. Renew before it ends to avoid operational suspension.",
    },
  };

  const memberRole = membership?.role as TenantRole | undefined;
  const items = membership
    ? NAV_ITEMS.filter((i) => {
        // The two stations open by role, not by module: the barista queue belongs to the
        // barista and to cafe management, and the shisha screen belongs to the shisha
        // station and management.
        const moduleAllowed = hasModule(
          { role: membership.role as TenantRole, modules: membership.modules },
          i.module
        );
        const stationAllowed = i.path === "/app/barista"
          ? memberRole === "owner" || memberRole === "manager" || memberRole === "barista"
          : i.path === "/app/shisha"
            ? memberRole === "owner" || memberRole === "manager" || memberRole === "barista" || memberRole === "shisha"
            // A shisha worker carries the pos module for the station's own queries, but
            // the till is not his screen and must not appear in his sidebar.
            : i.path === "/app/pos"
              ? moduleAllowed && memberRole !== "shisha"
              : moduleAllowed;
        return stationAllowed
          && (supportSession || isFeatureEnabled(accessState?.features, i.module === "menu" ? "qr_menu" : i.module));
      })
    : NAV_ITEMS;

  const localizedItems = items.map((item) => ({
    ...item,
    title: isArabic ? item.title : item.titleEn,
    description: isArabic ? item.description : item.descriptionEn,
  }));

  const current = activeNavItem(pathname);
  const currentTitle = current
    ? isArabic ? current.title : current.titleEn
    : "CAFE OS";

  const tenantName = (membership?.tenant as { name?: string } | null)?.name;

  async function switchCafe(nextTenantId: string) {
    if (!nextTenantId || nextTenantId === tenantId) return;
    window.localStorage.setItem("cafeos-active-tenant", nextTenantId);
    await queryClient.invalidateQueries({ queryKey: ["my-memberships", user.id] });
    navigate({ to: "/app", replace: true });
  }

  async function signOut() {
    window.localStorage.removeItem("cafeos-active-tenant");
    await queryClient.cancelQueries();
    queryClient.clear();
    await authService.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <SidebarProvider>
      <AppSidebar items={localizedItems} onSignOut={signOut} />

      <SidebarInset>
        <OfflineBanner />
        {supportSession && (
          <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-500/10 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-amber-700 dark:text-amber-300">وضع التشغيل الإداري — {tenantName || "كافيه العميل"}</p>
              <p className="text-xs text-muted-foreground">تعمل بهويتك كسوبر أدمن. كل التعديلات تخضع لصلاحيات الجلسة وسجل التدقيق. تنتهي الجلسة تلقائيًا.</p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => void returnToPlatformAdmin()}>
              إنهاء الجلسة والعودة للسوبر أدمن
            </Button>
          </div>
        )}
        <header className="sticky top-0 z-10 flex h-12 items-center gap-2 border-b bg-background px-3">
          <SidebarTrigger />
          {installPrompt && (
            <Button type="button" size="sm" variant="outline" onClick={() => void installPwa()}>
              تثبيت التطبيق
            </Button>
          )}

          <span className="truncate font-semibold">
            {currentTitle}
          </span>

          {memberships.length > 1 && !supportSession ? (
            <select
              aria-label={isArabic ? "اختيار الكافيه" : "Select cafe"}
              value={tenantId ?? ""}
              onChange={(event) => void switchCafe(event.target.value)}
              className="ms-auto h-8 max-w-[180px] truncate rounded-md border bg-background px-2 text-xs sm:max-w-[240px]"
            >
              {memberships.map((item) => (
                <option key={item.id} value={item.tenant_id}>
                  {(item.tenant as { name?: string } | null)?.name ?? item.tenant_id}
                </option>
              ))}
            </select>
          ) : tenantName ? (
            <span className="ms-auto truncate text-sm text-muted-foreground">{tenantName}</span>
          ) : null}

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={toggleLanguage}
              title={isArabic ? "Switch to English" : "التغيير إلى العربية"}
              aria-label={isArabic ? "Switch to English" : "التغيير إلى العربية"}
              className="gap-1"
            >
              <Languages className="h-4 w-4" />
              <span>{isArabic ? "EN" : "عربي"}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              title={
                isArabic
                  ? theme === "light" ? "الوضع الليلي" : "الوضع النهاري"
                  : theme === "light" ? "Dark mode" : "Light mode"
              }
              aria-label={
                isArabic
                  ? theme === "light" ? "الوضع الليلي" : "الوضع النهاري"
                  : theme === "light" ? "Dark mode" : "Light mode"
              }
            >
              {theme === "light" ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4" />
              )}
            </Button>
          </div>
        </header>

        {!supportSession && accessState && accessState.access_state !== "active" && accessMessages[accessState.access_state] && (
          <div role="alert" className={accessState.can_operate ? "border-b border-amber-500/40 bg-amber-500/10 px-4 py-3" : "border-b border-destructive/40 bg-destructive/5 px-4 py-3"}>
            <p className="text-sm font-semibold">{accessMessages[accessState.access_state].title}</p>
            <p className="mt-1 text-xs text-muted-foreground">{accessMessages[accessState.access_state].body}</p>
          </div>
        )}

        <main className="flex-1">
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
