import { createFileRoute, redirect } from "@tanstack/react-router";
import { authService } from "@/lib/auth/service";

const IS_CONTROL_APP = import.meta.env['VITE_APP_MODE'] === "control";

export const Route = createFileRoute("/")({
  // The entry point has to read the browser's saved session, so it runs in the browser
  // rather than redirecting on the server, where there is no stored login.
  ssr: false,
  beforeLoad: async () => {
    // Whoever signed in stays signed in: a saved session opens the app, not the login form.
    const { data } = await authService.getSession();
    if (data.session) {
      throw redirect({ to: IS_CONTROL_APP ? "/admin" : "/app", replace: true });
    }
    throw redirect({ to: "/auth", search: { redirect: undefined }, replace: true });
  },
});
