
import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";

import { authService } from "@/lib/auth/service";
import { NAV_ITEMS, activeNavItem } from "@/lib/nav";
import { MODULES } from "@/lib/permissions";
import { routeTree } from "@/routeTree.gen";

// The entry route reads the saved browser session, so the test controls it directly.
vi.mock("@/lib/auth/service", () => ({
  authService: { getSession: vi.fn() },
}));

describe("App routing", () => {
  const router = createRouter({
    routeTree,
    context: { queryClient: new QueryClient() },
  });

  it("registers the root route as the entry redirect", () => {
    const rootRoute = router.routesById["/"];

    expect(rootRoute).toBeDefined();
    expect(rootRoute.options.beforeLoad).toBeTypeOf("function");
  });

  async function rootBeforeLoadResult() {
    const beforeLoad = router.routesById["/"].options.beforeLoad;

    expect(beforeLoad).toBeTypeOf("function");

    try {
      await beforeLoad?.({
        params: {},
        context: { queryClient: new QueryClient() },
        location: router.buildLocation({ to: "/" }),
        navigate: router.navigate,
        cause: "enter",
        abortController: new AbortController(),
        preload: false,
        matches: [],
        routeId: "/",
        search: {},
      } as never);
      return null;
    } catch (error) {
      return error;
    }
  }

  function expectRedirect(caughtError: unknown, to: string) {
    expect(caughtError).toBeInstanceOf(Response);
    expect((caughtError as Response).status).toBe(307);
    const redirectResponse = caughtError as Response & {
      options?: { to?: string; replace?: boolean };
    };
    expect(redirectResponse.options?.to).toBe(to);
    expect(redirectResponse.options?.replace).toBe(true);
  }

  it("sends a visitor with no saved session to the login page", async () => {
    vi.mocked(authService.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    } as never);

    expectRedirect(await rootBeforeLoadResult(), "/auth");
  });

  it("keeps a signed-in visitor signed in and opens the app", async () => {
    vi.mocked(authService.getSession).mockResolvedValue({
      data: { session: { user: { id: "user-1" } } },
      error: null,
    } as never);

    expectRedirect(await rootBeforeLoadResult(), "/app");
  });

  it("keeps the auth page available as the main entry page", () => {
    expect(router.matchRoutes("/auth").at(-1)?.routeId).toBe("/auth");
  });

  it("keeps every module navigable and supports role-specific tools", () => {
    expect([...new Set(NAV_ITEMS.map((i) => i.module))].sort()).toEqual(
      Object.keys(MODULES).sort(),
    );
    expect(new Set(NAV_ITEMS.map((i) => i.path)).size).toBe(NAV_ITEMS.length);
    expect(NAV_ITEMS.some((i) => i.path === "/app/menu" && i.module === "menu")).toBe(true);
  });

  it.each(NAV_ITEMS.map((i) => [i.path, i.module]))(
    "sidebar link %s opens its own page",
    (path, module) => {
      const leaf = router.matchRoutes(path).at(-1)?.routeId;
      const expected =
        module === "dashboard"
          ? "/_authenticated/app/"
          : `/_authenticated${path}`;

      expect(leaf).toBe(expected);
    },
  );

  it("highlights the section that is open", () => {
    expect(activeNavItem("/app")?.module).toBe("dashboard");
    expect(activeNavItem("/app/")?.module).toBe("dashboard");
    expect(activeNavItem("/app/recipes")?.module).toBe("recipes");
    expect(activeNavItem("/app/pos")?.module).toBe("pos");
    expect(activeNavItem("/app/barista")?.path).toBe("/app/barista");
  });
});
