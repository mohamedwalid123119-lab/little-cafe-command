import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { cachedRead } from "./offline-store";
import type { UnitDef } from "./costing";

export type FifoIngredientCost = {
  ingredient_id: string;
  name: string;
  base_unit: string;
  next_unit_cost: number | null;
  fifo_remaining: number;
  layer_count: number;
  has_layer: boolean;
  reference_cost_per_base_unit: number;
};

async function run<T>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

export const q = {
  myMemberships: (userId: string) =>
    queryOptions({
      queryKey: ["my-memberships", userId],
      // The app shell asks who this person is on every route, including the till.
      // With no connection it answers from the last good answer instead of
      // throwing, which is what lets the till open on a dead line.
      queryFn: cachedRead(`memberships:${userId}`, async () => {
        // An active operational support session becomes the current app context.
        // The signed-in user remains the platform admin; no tenant identity is impersonated.
        const { data: support, error: supportError } = await supabase
          .from("platform_support_sessions")
          .select("id, tenant_id")
          .eq("actor_id", userId)
          .eq("access_mode", "operational")
          .is("ended_at", null)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (supportError) throw supportError;

        if (support) {
          const [tenantResult, branchResult] = await Promise.all([
            supabase.from("tenants").select("id, name, is_archived").eq("id", support.tenant_id).single(),
            supabase.from("branches").select("id").eq("tenant_id", support.tenant_id)
              .eq("is_active", true).order("is_main", { ascending: false }).limit(1).maybeSingle(),
          ]);
          if (tenantResult.error) throw tenantResult.error;
          if (tenantResult.data?.is_archived) throw new Error("هذا الكافيه مؤرشف. استعده من السوبر أدمن قبل بدء جلسة الدعم.");
          if (branchResult.error) throw branchResult.error;
          return [{
            id: support.id,
            support_session_id: support.id,
            tenant_id: support.tenant_id,
            role: "owner",
            modules: ["dashboard", "pos", "products", "recipes", "cost", "inventory", "purchasing", "suppliers", "expenses", "reports", "employees", "settings", "multi_branch", "qr_menu", "advanced_analytics"],
            branch_id: branchResult.data?.id ?? null,
            tenant: tenantResult.data,
          }];
        }

        const memberships = await run(
          supabase
            .from("memberships")
            .select("id, tenant_id, role, modules, branch_id, tenant:tenants(name, is_archived)")
            .eq("user_id", userId)
            .eq("is_active", true)
            .order("created_at"),
        );
        const selectedTenantId = typeof window !== "undefined"
          ? window.localStorage.getItem("cafeos-active-tenant")
          : null;
        const availableMemberships = memberships.filter((membership) => !membership.tenant?.is_archived);
        if (memberships.length > 0 && availableMemberships.length === 0) {
          throw new Error("كل الكافيهات المرتبطة بحسابك مؤرشفة. تواصل مع إدارة المنصة لاستعادة الوصول.");
        }
        if (!selectedTenantId) return availableMemberships;
        return [...availableMemberships].sort((a, b) =>
          Number(b.tenant_id === selectedTenantId) - Number(a.tenant_id === selectedTenantId)
        );
      }),
    }),
  posCatalog: (t: string) =>
    queryOptions({
      queryKey: ["pos-catalog", t],
      queryFn: cachedRead(`pos-catalog:${t}`, async () => {
        const [categories, products] = await Promise.all([
          run(supabase.from("categories").select("id, name, station").eq("tenant_id", t).is("deleted_at", null).eq("is_active", true).order("sort_order").order("name")),
          run(
            supabase
              .from("products")
              .select("id, name, category_id, product_variants(id, name, temperature, selling_price, recipe_id, is_active, is_default, sort_order)")
              .eq("tenant_id", t)
              .is("deleted_at", null)
              .eq("is_active", true)
              .order("sort_order")
              .order("name"),
          ),
        ]);
        return { categories, products };
      }),
    }),
  openSession: (t: string, branch: string) =>
    queryOptions({
      queryKey: ["pos-open-session", t, branch],
      // With no connection the till still has to know which shift it is selling
      // into, or it cannot take a sale at all. The last shift it saw is the
      // answer until the server says otherwise.
      queryFn: cachedRead(`open-session:${t}:${branch}`, () =>
        run(supabase.from("cash_sessions").select("*").eq("tenant_id", t).eq("branch_id", branch).eq("status", "open").maybeSingle())),
    }),
  sessionOrders: (sessionId: string) =>
    queryOptions({
      queryKey: ["pos-session-orders", sessionId],
      queryFn: () =>
        run(
          supabase
            .from("orders")
            .select("id, order_number, order_type, status, total, payment_method, created_at, created_by, order_source, online_order_status, barista_status, barista_preparation_status, table_label, order_items(product_name, quantity, station, round_no, barista_ready_at)")
            .eq("cash_session_id", sessionId)
            .order("created_at", { ascending: false })
            .limit(100),
        ),
    }),
  units: () =>
    queryOptions({
      queryKey: ["units"],
      staleTime: Infinity,
      queryFn: () => run(supabase.from("units").select("code, name_ar, dimension, factor_to_base").order("sort_order")) as Promise<UnitDef[]>,
    }),
  tenant: (t: string) =>
    queryOptions({
      queryKey: ["tenant", t],
      // The till draws itself from these three even with no connection, so each
      // answers from the last good snapshot instead of failing.
      queryFn: cachedRead(`tenant:${t}`, () => run(supabase.from("tenants").select("*").eq("id", t).single())),
    }),
  ingredients: (t: string) =>
    queryOptions({
      queryKey: ["ingredients", t],
      queryFn: () => run(supabase.from("ingredients").select("*").eq("tenant_id", t).order("group_name").order("name")),
    }),
  // Cost of the next unit that would actually be made, taken from the oldest
  // remaining FIFO layer. ingredients.cost_per_base_unit is only a reference.
  ingredientFifoCosts: (t: string) =>
    queryOptions({
      queryKey: ["ingredient-fifo-costs", t],
      queryFn: () =>
        run<FifoIngredientCost[]>(
          (supabase as any).from("v_ingredient_cost_fifo").select("*").eq("tenant_id", t),
        ),
    }),
  ingredientHistory: (id: string) =>
    queryOptions({
      queryKey: ["ingredient-history", id],
      queryFn: () =>
        run(supabase.from("ingredient_cost_history").select("*").eq("ingredient_id", id).order("created_at", { ascending: false }).limit(50)),
    }),
  recipes: (t: string) =>
    queryOptions({
      queryKey: ["recipes", t],
      queryFn: () => run(supabase.from("recipes").select("*").eq("tenant_id", t).order("kind", { ascending: false }).order("name")),
    }),
  recipe: (id: string) =>
    queryOptions({
      queryKey: ["recipe", id],
      queryFn: () => run(supabase.from("recipes").select("*").eq("id", id).single()),
    }),
  recipeItems: (id: string) =>
    queryOptions({
      queryKey: ["recipe-items", id],
      queryFn: () =>
        run(
          supabase
            .from("recipe_items")
            .select("*, ingredient:ingredients(id, name, kind, base_unit, cost_per_base_unit), sub_recipe:recipes!recipe_items_sub_recipe_id_tenant_id_fkey(id, name, yield_unit, cost_per_unit)")
            .eq("recipe_id", id)
            .order("sort_order")
            .order("created_at"),
        ),
    }),
  recipeSnapshots: (id: string) =>
    queryOptions({
      queryKey: ["recipe-snapshots", id],
      queryFn: () =>
        run(supabase.from("recipe_cost_snapshots").select("*").eq("recipe_id", id).order("created_at", { ascending: false }).limit(30)),
    }),
  recipeUsage: (id: string) =>
    queryOptions({
      queryKey: ["recipe-usage", id],
      queryFn: () => run(supabase.from("v_variant_costing").select("variant_id, product_name, variant_name, temperature, selling_price, net_price, total_cost").eq("recipe_id", id)),
    }),
  categories: (t: string) =>
    queryOptions({
      queryKey: ["categories", t],
      queryFn: () => run(supabase.from("categories").select("*").eq("tenant_id", t).is("deleted_at", null).order("sort_order").order("name")),
    }),
  products: (t: string) =>
    queryOptions({
      queryKey: ["products", t],
      queryFn: () =>
        run(
          supabase
            .from("products")
            .select("*, product_variants(*), product_modifiers(modifier_id)")
            .eq("tenant_id", t)
            .is("deleted_at", null)
            .order("sort_order")
            .order("name"),
        ),
    }),
  modifiers: (t: string) =>
    queryOptions({
      queryKey: ["modifiers", t],
      queryFn: () => run(supabase.from("v_modifier_costing").select("*").eq("tenant_id", t).order("name")),
    }),
  costing: (t: string) =>
    queryOptions({
      queryKey: ["costing", t],
      queryFn: () => run(supabase.from("v_variant_costing").select("*").eq("tenant_id", t).order("category_name").order("product_name")),
    }),
  branches: (t: string) =>
    queryOptions({
      queryKey: ["branches", t],
      queryFn: cachedRead(`branches:${t}`, () => run(supabase.from("branches").select("*").eq("tenant_id", t).order("is_main", { ascending: false }).order("name"))),
    }),
  subscription: (t: string) =>
    queryOptions({
      queryKey: ["subscription", t],
      queryFn: () =>
        run(supabase.from("subscriptions").select("*, plan:subscription_plans(*)").eq("tenant_id", t).order("created_at", { ascending: false }).limit(1).maybeSingle()),
    }),
  members: (t: string) =>
    queryOptions({
      queryKey: ["members", t],
      queryFn: async () => {
        const ms = await run(supabase.from("memberships").select("id, user_id, role, modules, branch_id, is_active, created_at, deleted_at").eq("tenant_id", t).is("deleted_at", null));
        const ids = ms.map((m) => m.user_id);
        const profiles = ids.length ? await run(supabase.from("profiles").select("id, full_name, phone").in("id", ids)) : [];
        return ms.map((m) => ({ ...m, profile: profiles.find((p) => p.id === m.user_id) ?? null }));
      },
    }),
  recentPriceChanges: (t: string) =>
    queryOptions({
      queryKey: ["recent-price-changes", t],
      queryFn: () =>
        run(
          supabase
            .from("ingredient_cost_history")
            .select("*, ingredient:ingredients(name, base_unit)")
            .eq("tenant_id", t)
            .not("old_cost_per_base_unit", "is", null)
            .order("created_at", { ascending: false })
            .limit(6),
        ),
    }),
};
