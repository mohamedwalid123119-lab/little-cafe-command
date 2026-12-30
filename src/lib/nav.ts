
import {
  BarChart3,
  Package,
  BookOpen,
  Warehouse,
  Calculator,
  ChefHat,
  Coffee,
  Flame,
  LayoutDashboard,
  Settings,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { hasModule, MODULES, type ModuleKey, type TenantRole } from "./permissions";

export interface NavItem {
  module: ModuleKey;
  title: string;
  titleEn: string;
  path:
    | "/app"
    | "/app/pos"
    | "/app/barista"
    | "/app/shisha"
    | "/app/products"
    | "/app/menu"
    | "/app/recipes"
    | "/app/cost"
    | "/app/inventory"
    | "/app/suppliers"
    | "/app/expenses"
    | "/app/reports"
    | "/app/employees"
    | "/app/settings";
  icon: LucideIcon;
  description: string;
  descriptionEn: string;
}

export const NAV_ITEMS: NavItem[] = [
  {
    module: "dashboard",
    path: "/app",
    icon: LayoutDashboard,
    titleEn: "Dashboard",
    description: "ملخص المبيعات والأرباح والمصروفات والمخزون.",
    descriptionEn: "Overview of sales, profits, expenses, and inventory.",
  },
  {
    module: "pos",
    path: "/app/pos",
    icon: Coffee,
    titleEn: "Point of Sale",
    description: "تسجيل الطلبات والبيع خلال الوردية.",
    descriptionEn: "Manage orders and sales during shifts.",
  },
  {
    module: "pos",
    path: "/app/barista",
    icon: ChefHat,
    title: "محطة الباريستا",
    titleEn: "Barista Station",
    description: "استقبال الطلبات وبدء تحضيرها ومتابعة جاهزيتها.",
    descriptionEn: "Receive orders, start preparation, and track readiness.",
  },
  {
    module: "pos",
    path: "/app/shisha",
    icon: Flame,
    title: "محطة الشيشة",
    titleEn: "Shisha Station",
    description: "أصناف الشيشة وتذاكرها ومتابعة جاهزيتها.",
    descriptionEn: "Shisha items, their tickets, and readiness.",
  },
  {
    module: "products",
    path: "/app/products",
    icon: Package,
    titleEn: "Products",
    description: "المنتجات والأقسام والأحجام والإضافات.",
    descriptionEn: "Products, categories, sizes, and extras.",
  },
  {
    module: "menu",
    path: "/app/menu",
    icon: BookOpen,
    titleEn: "Menu",
    description: "إدارة المنيو العام وقوالبه وطلبات QR.",
    descriptionEn: "Manage the public menu, templates, and QR orders.",
  },
  {
    module: "recipes",
    path: "/app/recipes",
    icon: ChefHat,
    titleEn: "Recipes",
    description: "الريسبيات والتحضيرات ومكوناتها.",
    descriptionEn: "Recipes, preparations, and ingredients.",
  },
  {
    module: "cost",
    path: "/app/cost",
    icon: Calculator,
    titleEn: "Costs & Profits",
    description: "تكلفة كل منتج وهامش الربح والسعر المقترح.",
    descriptionEn: "Product costs, profit margins, and suggested prices.",
  },
  {
    module: "inventory",
    path: "/app/inventory",
    icon: Warehouse,
    titleEn: "Inventory",
    description: "الخامات والكميات المتاحة وتنبيهات النقص.",
    descriptionEn: "Stock quantities, available materials, and low-stock alerts.",
  },
  {
    module: "suppliers",
    path: "/app/suppliers",
    icon: Truck,
    titleEn: "Suppliers",
    description: "بيانات الموردين.",
    descriptionEn: "Supplier information.",
  },
  {
    module: "expenses",
    path: "/app/expenses",
    icon: Wallet,
    titleEn: "Expenses",
    description: "مصروفات الكافيه حسب النوع.",
    descriptionEn: "Cafe expenses by category.",
  },
  {
    module: "reports",
    path: "/app/reports",
    icon: BarChart3,
    titleEn: "Reports",
    description: "تقارير المبيعات والأرباح.",
    descriptionEn: "Sales and profit reports.",
  },
  {
    module: "employees",
    path: "/app/employees",
    icon: Users,
    titleEn: "Employees",
    description: "فريق العمل والصلاحيات والورديات.",
    descriptionEn: "Staff, permissions, and shifts.",
  },
  {
    module: "settings",
    path: "/app/settings",
    icon: Settings,
    titleEn: "Settings",
    description: "إعدادات الكافيه والفروع والاشتراك.",
    descriptionEn: "Cafe settings, branches, and subscription.",
  },
].map((item) => ({
  ...item,
  // Items that name their own title (the barista station shares the "pos" module with
  // the point of sale) keep it, so the sidebar label matches the page it opens.
  title: item.title || MODULES[item.module],
})) as NavItem[];

/** The section a member lands on: the first one their role and modules actually open. */
export type HomePath = NavItem["path"];

export function homePathFor(m: { role: TenantRole; modules: string[] | null }): HomePath {
  if (hasModule(m, "dashboard")) return "/app";
  // The barista station is opened by role, not by module, so a barista whose membership
  // carries no pos module must still land there instead of on the locked dashboard.
  if (m.role === "barista") return "/app/barista";
  // The shisha worker owns the shisha station and nothing else, so he lands there even
  // though his membership carries the pos module the station queries are gated on.
  if (m.role === "shisha") return "/app/shisha";
  if ((m.role === "cashier" || m.role === "captain") && hasModule(m, "pos")) return "/app/pos";
  if (hasModule(m, "pos")) return "/app/pos";
  // Anyone else lands on the first section they can actually open.
  const fallback = NAV_ITEMS.find((item) => hasModule(m, item.module));
  return fallback ? fallback.path : "/app";
}

export function navItem(module: ModuleKey) {
  return NAV_ITEMS.find((item) => item.module === module)!;
}

export function activeNavItem(pathname: string) {
  const p = pathname.replace(/\/+$/, "") || "/";
  return NAV_ITEMS.find((item) =>
    (item.module === "inventory" && (p === "/app/inventory-reports" || p.startsWith("/app/inventory-"))) ||
    (item.path === "/app" ? p === "/app" : p === item.path || p.startsWith(`${item.path}/`))
  );
}
