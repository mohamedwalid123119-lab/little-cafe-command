import { createFileRoute } from "@tanstack/react-router";
import { InventoryPage } from "./app.inventory";

export const Route = createFileRoute("/_authenticated/app/inventory-receiving")({
  head: () => ({ meta: [{ title: "الاستلام — CAFE OS" }] }),
  component: () => <InventoryPage section="receiving" />,
});
