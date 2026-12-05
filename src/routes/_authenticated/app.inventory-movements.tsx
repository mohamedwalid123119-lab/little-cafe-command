import { createFileRoute } from "@tanstack/react-router";
import { InventoryPage } from "./app.inventory";

export const Route = createFileRoute("/_authenticated/app/inventory-movements")({
  head: () => ({ meta: [{ title: "الحركات — CAFE OS" }] }),
  component: () => <InventoryPage section="movements" />,
});
