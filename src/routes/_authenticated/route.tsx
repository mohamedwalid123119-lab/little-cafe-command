import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { authService } from "@/lib/auth/service";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Read the persisted browser session once. The child routes reuse this identity;
    // calling getUser() on every nested route causes redundant /auth/v1/user requests
    // and can race Supabase refresh-token rotation on mobile browsers.
    const { data, error } = await authService.getSession();
    const user = data.session?.user ?? null;
    if (error || !user) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
    return { user };
  },
  component: () => <Outlet />,
});
