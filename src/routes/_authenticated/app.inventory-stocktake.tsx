import { createFileRoute } from "@tanstack/react-router";
import { InventoryPage } from "./app.inventory";

export const Route = createFileRoute("/_authenticated/app/inventory-stocktake")({
  head: () => ({ meta: [{ title: "الجرد — CAFE OS" }] }),
  component: () => <InventoryPage section="stocktake" />,
});
