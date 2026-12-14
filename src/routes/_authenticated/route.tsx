import { useState } from "react";
import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authService } from "@/lib/auth/service";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Read the persisted browser session once. The child routes reuse this identity;
    // calling getUser() on every nested route causes redundant /auth/v1/user requests
    // and can race Supabase refresh-token rotation on mobile browsers.
    const { data, error } = await authService.getSession();
    let session = error ? null : data.session;

    // A session saved on this device stays valid until the user signs out. If the access
    // token expired while the app was closed, refresh it here instead of sending the user
    // back to the login form.
    if (!session) {
      const { data: refreshed } = await authService.refreshSession();
      session = refreshed.session;
    }

    const user = session?.user ?? null;
    if (!user) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
    return { user };
  },
  component: AuthenticatedLayout,
});


function AuthenticatedLayout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);

  async function refreshCurrentPage() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries(),
        router.invalidate(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <>
      <Outlet />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={refreshing}
        onClick={() => void refreshCurrentPage()}
        title="تحديث بيانات الصفحة الحالية"
        aria-label="تحديث البيانات"
        className="fixed bottom-4 left-4 z-50 gap-2 rounded-full border-primary/30 bg-background/95 px-4 shadow-lg backdrop-blur"
      >
        <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
        {refreshing ? "جاري التحديث..." : "تحديث البيانات"}
      </Button>
    </>
  );
}
