import { createFileRoute } from "@tanstack/react-router";
import { InventoryPage } from "./app.inventory";

export const Route = createFileRoute("/_authenticated/app/inventory-waste")({
  head: () => ({ meta: [{ title: "الهالك والتالف — CAFE OS" }] }),
  component: () => <InventoryPage section="waste" />,
});
