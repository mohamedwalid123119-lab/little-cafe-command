import { createFileRoute } from "@tanstack/react-router";
import { InventoryPage } from "./app.inventory";

export const Route = createFileRoute("/_authenticated/app/inventory-items")({
  head: () => ({ meta: [{ title: "الأصناف — CAFE OS" }] }),
  component: () => <InventoryPage section="items" />,
});
