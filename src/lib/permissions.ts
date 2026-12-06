export type TenantRole = "owner" | "manager" | "cashier" | "barista" | "captain" | "inventory_manager";

export const MODULES = {
  dashboard: "لوحة التحكم",
  pos: "نقطة البيع",
  products: "المنتجات",
  menu: "المنيو",
  recipes: "الوصفات",
  cost: "التكلفة والأرباح",
  inventory: "المخزون",
  purchasing: "المشتريات",
  suppliers: "الموردون",
  expenses: "المصروفات",
  reports: "التقارير",
  employees: "الموظفين",
  settings: "الإعدادات",
  multi_branch: "تعدد الفروع",
  qr_menu: "قائمة QR",
  advanced_analytics: "التحليلات المتقدمة",
} as const;

export type ModuleKey = keyof typeof MODULES;

export const ROLE_LABELS: Record<TenantRole, string> = {
  owner: "المالك",
  manager: "مدير",
  cashier: "كاشير",
  barista: "باريستا",
  captain: "كابتن",
  inventory_manager: "مسؤول مخزون",
};

const ROLE_MODULES: Record<Exclude<TenantRole, "owner">, ModuleKey[]> = {
  manager: ["dashboard", "pos", "products", "recipes", "cost", "inventory", "purchasing", "suppliers", "expenses", "reports"],
  cashier: ["pos"],
  barista: ["pos"],
  captain: ["pos"],
  inventory_manager: ["dashboard", "inventory", "purchasing", "suppliers"],
};

export function roleDefaultModules(role: TenantRole): ModuleKey[] {
  return role === "owner" ? Object.keys(MODULES) as ModuleKey[] : [...ROLE_MODULES[role]];
}

export function hasModule(m: { role: TenantRole; modules: string[] | null }, module: ModuleKey) {
  if (m.role === "owner") return true;
  const allowed = m.modules ?? roleDefaultModules(m.role);
  if (module === "menu" && allowed.includes("products")) return true;
  return allowed.includes(module);
}

export type PlanFeatureSet = Record<string, boolean> | string[] | null | undefined;

/** Mirrors public.has_module() when deciding which plan-gated modules to show. */
export function isFeatureEnabled(features: PlanFeatureSet, feature: string): boolean {
  if (Array.isArray(features)) {
    return features.includes("all") || features.includes(feature);
  }
  if (features && typeof features === "object") {
    return features[feature] !== false;
  }
  return true;
}
