#!/usr/bin/env python3
"""Build the FIFO costing validation schema on stdout.

The fixture carries the tables; the functions below are copied verbatim out of
the migrations that own them, so the validation always runs against the real
consumption, recipe, payment and void logic instead of a hand-written copy.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]

SOURCES = [
    ("drizzle/migrations/0003_connected_operations_dashboard.sql", ["recipe_consumption"]),
    ("drizzle/migrations/0006_fifo_inventory_costing.sql", ["create_inventory_cost_layer"]),
    ("supabase/migrations/20261206170000_weighted_average_ingredient_cost.sql", ["consume_inventory_cost_layers"]),
    ("supabase/migrations/20261205030000_pos_payment_independent_of_barista.sql", ["pay_order", "void_order"]),
    ("drizzle/migrations/0002_operations_foundation.sql", ["purchase_item_guard", "purchase_item_total"]),
    ("drizzle/migrations/0003_connected_operations_dashboard.sql", ["purchase_status_guard", "purchase_after_receive"]),
]

CLOSING = re.compile(r"^\s*(end\s+)?\$[A-Za-z_0-9]*\$;\s*$", re.IGNORECASE)


def extract(path: Path, name: str) -> str:
    src = path.read_text(encoding="utf-8")
    lowered = src.lower()
    index = lowered.find("function public." + name.lower() + "(")
    if index < 0:
        raise SystemExit(f"{name} not found in {path}")
    start = lowered.rfind("create or replace", 0, index)
    collected = []
    for line in src[start:].splitlines(keepends=True):
        collected.append(line)
        if CLOSING.match(line):
            return "".join(collected)
    raise SystemExit(f"unterminated definition for {name} in {path}")


def main() -> None:
    parts = [(ROOT / "supabase/tests/fixtures/fifo_costing_schema.sql").read_text(encoding="utf-8")]

    for relative, names in SOURCES:
        for name in names:
            parts.append(f"\n-- copied from {relative}\n")
            parts.append(extract(ROOT / relative, name))

    parts.append(
        """
-- The FIFO consumption trigger is created here because the fixture starts from
-- bare tables. Its body is the one extracted above from the live migration.
drop trigger if exists trg_consume_inventory_cost_layers on public.inventory_movements;
create trigger trg_consume_inventory_cost_layers
after insert on public.inventory_movements
for each row
when (new.quantity < 0)
execute function public.consume_inventory_cost_layers();

drop trigger if exists trg_create_inventory_cost_layer on public.inventory_movements;
create trigger trg_create_inventory_cost_layer
after insert on public.inventory_movements
for each row
execute function public.create_inventory_cost_layer();

drop trigger if exists trg_purchase_item_guard on public.purchase_items;
create trigger trg_purchase_item_guard
before insert or update or delete on public.purchase_items
for each row execute function public.purchase_item_guard();

drop trigger if exists trg_purchase_item_total on public.purchase_items;
create trigger trg_purchase_item_total
after insert or update or delete on public.purchase_items
for each row execute function public.purchase_item_total();

drop trigger if exists trg_purchase_status_guard on public.purchases;
create trigger trg_purchase_status_guard
before update on public.purchases
for each row execute function public.purchase_status_guard();

drop trigger if exists trg_purchase_after_receive on public.purchases;
create trigger trg_purchase_after_receive
after update on public.purchases
for each row execute function public.purchase_after_receive();
"""
    )

    sys.stdout.write("".join(parts))


if __name__ == "__main__":
    main()
