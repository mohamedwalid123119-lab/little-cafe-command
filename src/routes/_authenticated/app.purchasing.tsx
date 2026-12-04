import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/app/purchasing")({
  beforeLoad: () => {
    throw redirect({ to: "/app/inventory", replace: true });
  },
});
