export type TenantRole = "owner" | "manager" | "cashier" | "barista" | "captain" | "inventory_manager";
export const MODULES = { dashboard:"لوحة التحكم",pos:"نقطة البيع",products:"المنتجات",recipes:"الريسبيات",cost:"التكلفة والأرباح",inventory:"المخزون",purchasing:"المشتريات",suppliers:"الموردين",expenses:"المصروفات",reports:"التقارير",employees:"الموظفين",settings:"الإعدادات" } as const;
export type ModuleKey = keyof typeof MODULES;
export const ROLE_LABELS: Record<TenantRole,string> = { owner:"المالك",manager:"مدير",cashier:"كاشير",barista:"باريستا",captain:"كابتن",inventory_manager:"مسؤول مخزون" };
export function roleDefaultModules(role:TenantRole):ModuleKey[]{switch(role){case "owner":return Object.keys(MODULES) as ModuleKey[];case "manager":return ["dashboard","pos","products","recipes","cost","inventory","purchasing","suppliers","expenses","reports"];case "cashier":case "barista":case "captain":return ["pos"];case "inventory_manager":return ["dashboard","inventory","purchasing","suppliers"];}}
export function hasModule(m:{role:TenantRole;modules:string[]|null},module:ModuleKey){if(m.role==="owner")return true;return(m.modules??roleDefaultModules(m.role)).includes(module);}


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
