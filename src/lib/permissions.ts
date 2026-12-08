export type TenantRole = "owner" | "manager" | "cashier" | "barista" | "shisha" | "captain" | "inventory_manager";

export const MODULES = {
  dashboard: "لوحة التحكم",
  pos: "نقطة البيع",
  products: "المنتجات",
  menu: "المنيو",
  recipes: "الريسبيات",
  cost: "التكلفة والأرباح",
  inventory: "المخزون",
  suppliers: "الموردين",
  expenses: "المصروفات",
  reports: "التقارير",
  employees: "الموظفين",
  settings: "الإعدادات",
} as const;

export type ModuleKey = keyof typeof MODULES;

/** All assignable permission keys, including capabilities that do not have their own sidebar route. */
export const PERMISSION_KEYS = {
  ...MODULES,
  purchasing: "المشتريات",
  multi_branch: "تعدد الفروع",
  qr_menu: "قائمة QR",
  advanced_analytics: "التحليلات المتقدمة",
} as const;

export type PermissionKey = keyof typeof PERMISSION_KEYS;

export const ROLE_LABELS: Record<TenantRole, string> = {
  owner: "المالك",
  manager: "مدير",
  cashier: "كاشير",
  barista: "باريستا",
  shisha: "صنايعي شيشة",
  captain: "كابتن",
  inventory_manager: "مسؤول مخزون",
};

const ALL_PERMISSION_KEYS = Object.keys(PERMISSION_KEYS) as PermissionKey[];

export function roleDefaultModules(role: TenantRole): PermissionKey[] {
  switch (role) {
    case "owner":
      return [...ALL_PERMISSION_KEYS];
    case "manager":
      return ["dashboard", "pos", "products", "menu", "recipes", "cost", "inventory", "purchasing", "suppliers", "expenses", "reports"];
    case "cashier":
    case "barista":
    // A shisha worker needs the pos module because the orders and the station RPC are
    // gated on it; the POS screen itself is closed to his role in the router and the nav.
    case "shisha":
    case "captain":
      return ["pos"];
    case "inventory_manager":
      return ["dashboard", "inventory", "purchasing", "suppliers"];
  }
}

export function hasModule(m: { role: TenantRole; modules: string[] | null }, module: ModuleKey | PermissionKey) {
  if (m.role === "owner") return true;
  const allowed = m.modules ?? roleDefaultModules(m.role);
  if (module === "menu" && allowed.includes("products")) return true;
  return allowed.includes(module);
}

export type PlanFeatureSet = Record<string, boolean> | string[] | null | undefined;

export function isFeatureEnabled(features: PlanFeatureSet, feature: string): boolean {
  if (Array.isArray(features)) return features.includes("all") || features.includes(feature);
  if (features && typeof features === "object") return features[feature] !== false;
  return true;
}

/** Who may change inventory: add ingredients, record movements, take stock, waste, receiving. */
export function canEditInventory(role: TenantRole) {
  return role === "owner" || role === "manager" || role === "inventory_manager";
}

/** Cost, margin and expense visibility. Cashiers and baristas get sales-only reporting. */
export function canSeeCosts(m: { role: TenantRole; modules: string[] | null }) {
  return hasModule(m, "cost");
}
