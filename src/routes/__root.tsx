
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  redirect,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import { Toaster } from "@/components/ui/sonner";
import { AppPreferencesProvider } from "@/components/app-preferences";
import { authService } from "@/lib/auth/service";
import { forgetCachedScreens } from "@/lib/offline-shell";
import { ORGANIZATION_SCHEMA } from "@/lib/organization-schema";

import appCss from "../styles.css?url";

const IS_CONTROL_APP = import.meta.env.VITE_APP_MODE === "control";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">
          الصفحة غير موجودة
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          الصفحة التي تبحث عنها غير موجودة أو تم نقلها.
        </p>
        <div className="mt-6">
          <Link
            to="/auth"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            الرئيسية
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          تعذر تحميل الصفحة
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          حدث خطأ غير متوقع. حاول مرة أخرى أو ارجع للرئيسية.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            حاول مرة أخرى
          </button>
          <a
            href="/auth"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            الرئيسية
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
}>()({
  beforeLoad: ({ location }) => {
    const path = location.pathname;
    if (IS_CONTROL_APP) {
      if (path === "/auth" || path === "/admin") return;
      throw redirect({ to: "/auth", search: { redirect: "/admin" } });
    }
    if (path === "/admin") throw redirect({ to: "/app", replace: true });
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: IS_CONTROL_APP ? "#09090b" : "#0b0b0d" },
      { name: "google-site-verification", content: "0-hJLWD9Sb3ft_shmpgVCh0Gf178MYeFKJQ4t44a1Lk" },
      { title: IS_CONTROL_APP ? "CAFE OS Control — مركز التحكم" : "CAFE OS | نظام كافيهات مصر — إدارة كافيهات ومبيعات ومخزون وتكاليف" },
      {
        name: "description",
        content:
          "CAFE OS نظام كافيهات مصر: كاشير ومخزون وتكلفة ومنيو QR وورديات وتقارير للكافيهات في القاهرة والجيزة و6 أكتوبر.",
      },
      { property: "og:title", content: "CAFE OS | نظام كافيهات مصر" },
      {
        property: "og:description",
        content:
          "CAFE OS نظام كافيهات مصر: كاشير ومخزون وتكلفة ومنيو QR وورديات وتقارير للكافيهات في القاهرة والجيزة و6 أكتوبر.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    scripts: IS_CONTROL_APP
      ? []
      : [{ type: "application/ld+json", children: JSON.stringify(ORGANIZATION_SCHEMA) }],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: IS_CONTROL_APP ? "/icons/cafe-os-control.svg" : "/icons/cafe-os.svg", type: "image/svg+xml" },
      {
        rel: "icon",
        href: IS_CONTROL_APP ? "/icons/cafe-os-control.svg" : "/icons/cafe-os-32.png",
        type: "image/png",
        sizes: "32x32",
      },
      { rel: "manifest", href: IS_CONTROL_APP ? "/manifest.control.webmanifest" : "/manifest.webmanifest" },
      {
        rel: "apple-touch-icon",
        href: IS_CONTROL_APP ? "/icons/cafe-os-control.svg" : "/icons/cafe-os-180.png",
        sizes: "180x180",
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "preconnect",
        href: "https://fonts.gstatic.com",
        crossOrigin: "anonymous",
      },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Readex+Pro:wght@500;600;700&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register(IS_CONTROL_APP ? "/control-sw.js" : "/sw.js", { scope: "/" }).catch((error) => {
      console.warn("[CAFE OS] Service worker registration failed", error);
    });
  }, []);

  useEffect(() => {
    const { data } = authService.onAuthStateChange((event) => {
      if (
        event !== "SIGNED_IN" &&
        event !== "SIGNED_OUT" &&
        event !== "USER_UPDATED"
      ) {
        return;
      }

      router.invalidate();

      if (event === "SIGNED_OUT") {
        // The screens kept for offline use belong to the person who was signed
        // in, so they go with the session.
        void forgetCachedScreens();
      } else {
        queryClient.invalidateQueries();
      }
    });

    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <AppPreferencesProvider>
        <Outlet />
        <Toaster position="top-center" richColors />
      </AppPreferencesProvider>
    </QueryClientProvider>
  );
}
