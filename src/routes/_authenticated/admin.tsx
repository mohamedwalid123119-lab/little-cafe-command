import { useEffect, useMemo, useState, type ReactNode } from "react";
import { csvDownload, localDateTime, money2 } from "@/lib/csv";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import {
  Activity, ArrowDownRight, ArrowUpRight, Building2, CalendarDays,
  CheckCircle2, ChevronLeft, CreditCard, Filter, Globe2, LayoutDashboard, Languages, Moon, RefreshCw,
  Search, ShieldCheck, ShieldAlert, Store, Sun, Wallet, Plus, Pencil, Save, X, LogOut,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAppPreferences } from "@/components/app-preferences";
import { CommercialControlCenter } from "@/components/admin/CommercialControlCenter";
import { PlatformCollections } from "@/components/admin/platform-collections";
import { PlatformTeam } from "@/components/admin/platform-team";
import { TenantUsage } from "@/components/admin/tenant-usage";
import { authService } from "@/lib/auth/service";

type Tenant = {
  id: string; name: string; phone: string | null; city: string | null;
  status: string; created_at: string; admin_suspension_reason?: string | null;
  is_archived?: boolean; archived_at?: string | null; archive_reason?: string | null;
  first_subscription_at?: string | null;
  // What the cafe is really doing right now: the tenant status column is never
  // rewritten when a period runs out, so the server also sends the state the
  // cafe's own access check would land on.
  effective_status?: string | null;
  period_end?: string | null;
  days_left?: number | null;
  latest_subscription?: { id: string; status: string; current_period_start: string | null; current_period_end: string | null; trial_ends_at: string | null; created_at: string; plan_name: string | null } | null;
};
type CreateCafeDraft = {
  name: string; ownerName: string; ownerEmail: string; ownerPhone: string;
  planId: string; trialDays: string; reason: string;
};
type CreatedCafe = { name: string; email: string; password: string; trialEnd: string | null };
type ExpiringSubscription = {
  tenant_id: string; name: string; phone: string | null; plan_name: string | null;
  subscription_status: string; ends_at: string; is_trial: boolean; days_left: number;
};
type TenantProfileDraft = {
  name: string; phone: string; city: string; currency: string; locale: string;
  timezone: string; targetFoodCostPercent: string; vatPercent: string;
  pricesIncludeVat: boolean; reason: string;
};
type TenantMember = {
  membership_id: string; user_id: string; email: string | null; display_name: string | null; phone: string | null;
  role: "owner" | "manager" | "cashier" | "barista" | "shisha" | "captain" | "inventory_manager";
  branch_id: string | null; branch_name: string | null; modules: string[]; is_active: boolean;
  created_at: string; last_sign_in_at: string | null;
};
type TenantBranch = { id: string; name: string; is_active: boolean; is_main: boolean };

// Sections a member of each role must land with. The deployed platform-user-admin build
// gives every new member "pos" alone, so the screen sets the role's own sections right
// after the account is created instead of leaving the owner to open them by hand.
// The platform screen shows the same words the cafe owner sees in his own employees list.
const MEMBER_ROLE_LABELS: Record<string, string> = {
  owner: "المالك",
  manager: "مدير",
  cashier: "كاشير",
  barista: "باريستا",
  shisha: "صنايعي شيشة",
  captain: "كابتن",
  inventory_manager: "مسؤول مخزون",
};

const ROLE_DEFAULT_MODULES: Record<TenantMember["role"], string[]> = {
  owner: ["dashboard", "pos", "products", "recipes", "cost", "inventory", "purchasing", "suppliers", "expenses", "reports", "employees", "settings"],
  manager: ["dashboard", "pos", "products", "recipes", "cost", "inventory", "purchasing", "suppliers", "expenses", "reports"],
  cashier: ["pos", "reports"],
  barista: ["pos"],
  shisha: [],
  captain: ["pos"],
  inventory_manager: ["dashboard", "inventory", "purchasing", "suppliers"],
};
type TenantMemberCreateDraft = { phone: string; displayName: string; password: string; role: TenantMember["role"]; branchId: string; reason: string };
type TenantMemberResetDraft = { userId: string; displayName: string; password: string; reason: string };
type TenantMemberDraft = {
  membershipId: string; userId: string; email: string | null; displayName: string | null;
  role: TenantMember["role"]; branchId: string | null; modules: string[]; isActive: boolean; reason: string;
};
type Subscription = {
  id: string; tenant_id: string; status: string; created_at: string;
  current_period_start: string | null; current_period_end: string | null;
  trial_ends_at: string | null; custom_price_egp: number | null; billing_period_days: number; plan_snapshot: Record<string, unknown> | null;
  tenant: { name: string } | null;
  plan: { id: string; name_ar: string; price_egp: number; price_monthly_egp: number } | null;
};
type SubscriptionHistoryEntry = {
  id: string; subscription_id: string | null; event: string;
  from_status: string | null; to_status: string | null; plan_id: string | null;
  note: string | null; created_by: string | null; created_at: string;
  plan: { name_ar: string } | null;
};
type SubscriptionPeriodAudit = {
  id: string; summary: string | null; created_at: string;
  details: {
    reason?: string;
    before?: { subscription?: { current_period_start?: string | null; current_period_end?: string | null; status?: string | null } | null };
    after?: { subscription_status?: string | null; period_start?: string | null; period_end?: string | null; trial_ends_at?: string | null };
  };
};
type PlatformFeature = { id: string; feature_key: string; label_ar: string; is_active: boolean; sort_order: number };
type Plan = {
  id: string; code: string; name_ar: string; price_egp: number; billing_period_days: number;
  max_branches: number | null; max_users: number | null; max_products: number | null;
  max_orders_per_month: number | null; trial_days: number; grace_period_days: number;
  features: Record<string, boolean> | string[]; description: string | null; is_active: boolean;
  is_public: boolean; sort_order: number;
};
type PlanDraft = {
  id: string | null; code: string; name_ar: string; price_egp: string; billing_period_days: string;
  max_branches: string; max_users: string; max_products: string; max_orders_per_month: string;
  trial_days: string; grace_period_days: string; features: Record<string, boolean>;
  description: string; is_active: boolean; is_public: boolean; sort_order: string;
};
type SubscriptionDraft = {
  tenantId: string; tenantStatus: string; status: string; planId: string;
  periodStart: string; periodEnd: string; trialEndsAt: string; billingPeriodDays: string;
  customPrice: string; reason: string;
  // What the cafe actually paid for this period. Empty means nothing was collected,
  // which is the honest default for a free period or an activation made by hand.
  amountPaid: string; paymentMethod: string; reference: string; paidAt: string;
};
// Activating a cafe that never had a subscription: the plan and the period, plus what the
// cafe actually paid and when, because the money now arrives outside the system.
type ActivationDraft = {
  tenantId: string; planId: string; periodStart: string; periodEnd: string;
  billingPeriodDays: string; customPrice: string;
  amountPaid: string; paidAt: string; paymentMethod: string; reference: string; reason: string;
};
type TabId = "overview" | "cafes" | "subscriptions" | "plans" | "commercial" | "analytics" | "activity" | "team";
const PLAN_FEATURES = [
  ["dashboard", "لوحة التحكم"], ["pos", "نقطة البيع"], ["products", "المنتجات"],
  ["recipes", "الريسبيات"], ["cost", "التكلفة والأرباح"], ["inventory", "المخزون"],
  ["purchasing", "المشتريات"], ["suppliers", "الموردين"], ["expenses", "المصروفات"],
  ["reports", "التقارير"], ["employees", "الموظفين"], ["settings", "الإعدادات"],
  ["multi_branch", "تعدد الفروع"], ["qr_menu", "قائمة QR"], ["advanced_analytics", "تحليلات متقدمة"],
] as const;
const emptyPlanDraft: PlanDraft = {
  id: null, code: "", name_ar: "", price_egp: "0", billing_period_days: "30",
  max_branches: "", max_users: "", max_products: "", max_orders_per_month: "",
  trial_days: "14", grace_period_days: "3", features: {
    dashboard: true, pos: true, products: true, recipes: true, cost: true,
    inventory: true, purchasing: true, suppliers: true, expenses: true, reports: true,
    employees: true, settings: true, multi_branch: false, qr_menu: false, advanced_analytics: false,
  }, description: "", is_active: true, is_public: true, sort_order: "0",
};
type CafeAnalyticsRow = {
  tenant_id: string; name: string; tenant_status: string; joined_at: string;
  activity_count: number; completed_orders: number; completed_order_value: number;
  last_activity: string | null;
};
type PlatformAnalytics = {
  period: { from: string; to: string };
  totals: { cafes: number; cafes_with_completed_orders: number; order_activity: number; completed_orders: number; completed_order_value: number };
  status_breakdown: Record<string, number>;
  top_sales: CafeAnalyticsRow[];
  lowest_sales: CafeAnalyticsRow[];
  most_active: CafeAnalyticsRow[];
  least_active: CafeAnalyticsRow[];
};
type AuditEntry = {
  id: string; tenant_id: string | null; tenant_name: string | null;
  actor_id: string | null; actor_email: string | null; action: string; event?: string | null;
  entity_type: string | null; entity_id: string | null; summary: string | null;
  details: Record<string, unknown> | null; created_at: string;
};
type OverviewSummary = { total: number; active: number; trial: number; attention: number; new_this_month: number; active_plans: number };
type PlatformStaff = { user_id: string; email: string | null; role: "platform_admin" | "platform_support"; created_at: string };

// supabase-js keeps the client instance on `this`, so detaching a method like
// `const rpc = supabase.rpc` throws "Cannot read properties of undefined
// (reading 'rest')" and the screen that made the call never loads. Every call
// goes through this bound wrapper instead.
const rpcCall = (name: string, args?: Record<string, unknown>) =>
  supabase.rpc(name as never, (args ?? {}) as never) as unknown as Promise<{ data: unknown; error: { message: string } | null }>;

const IS_CONTROL_APP = import.meta.env.VITE_APP_MODE === "control";

// The audit log stores raw table actions. A person reading it needs words, not
// "update" next to a product name.
const AUDIT_ACTION_LABELS: Record<string, [string, string]> = {
  insert: ["إضافة", "Created"],
  update: ["تعديل", "Updated"],
  delete: ["حذف", "Deleted"],
  platform_admin_update: ["تعديل إداري للاشتراك", "Platform admin subscription update"],
  "tenant_owner.employee_created": ["إنشاء موظف", "Employee created"],
  "tenant_owner.employee_updated": ["تعديل موظف", "Employee updated"],
  "tenant_owner.employee_deleted": ["حذف موظف", "Employee deleted"],
  "tenant_owner.employee_password_reset": ["تغيير كلمة مرور موظف", "Employee password reset"],
  "support_session.started": ["بدء جلسة دعم", "Support session started"],
  "support_session.ended": ["إنهاء جلسة دعم", "Support session ended"],
};

const AUDIT_ENTITY_LABELS: Record<string, [string, string]> = {
  products: ["منتج", "Product"],
  product_variants: ["حجم منتج", "Product variant"],
  categories: ["قسم", "Category"],
  orders: ["طلب", "Order"],
  order_items: ["سطر طلب", "Order line"],
  purchases: ["فاتورة شراء", "Purchase invoice"],
  purchase_items: ["سطر فاتورة شراء", "Purchase line"],
  ingredients: ["مكوّن", "Ingredient"],
  recipes: ["وصفة", "Recipe"],
  recipe_items: ["سطر وصفة", "Recipe line"],
  recipe_cost_snapshots: ["لقطة تكلفة", "Cost snapshot"],
  inventory_movements: ["حركة مخزون", "Stock movement"],
  inventory_cost_layers: ["طبقة تكلفة", "Cost layer"],
  inventory_cost_allocations: ["تخصيص تكلفة", "Cost allocation"],
  inventory_stocktakes: ["جرد", "Stocktake"],
  cash_sessions: ["وردية", "Shift"],
  expenses: ["مصروف", "Expense"],
  memberships: ["عضوية", "Membership"],
  membership: ["عضوية", "Membership"],
  ingredient_cost_history: ["تاريخ تكلفة", "Cost history"],
};

function auditActionLabel(entry: AuditEntry, ar: boolean): string {
  const raw = entry.event || entry.action;
  const found = AUDIT_ACTION_LABELS[raw];
  if (found) return ar ? found[0] : found[1];
  return raw.replace(/[._]/g, " ");
}

function auditEntityLabel(entity: string | null | undefined, ar: boolean): string {
  if (!entity) return "";
  const found = AUDIT_ENTITY_LABELS[entity];
  return found ? (ar ? found[0] : found[1]) : entity.replace(/_/g, " ");
}
const CAFE_APP_ORIGIN = "https://little-cafe-command.cafeos.workers.dev";

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: async ({ context }) => {
    // The parent authenticated route has already validated this Supabase user.
    // Reuse that identity instead of calling getUser() a second time: concurrent
    // refresh-token requests can race and invalidate the browser's rotating session.
    const activeUser = context.user;
    const roleResult = activeUser
      ? await supabase.from("user_roles").select("role").eq("user_id", activeUser.id)
      : { data: [], error: new Error("Authenticated route did not provide a user") };
    const roles = roleResult.data ?? [];
    const roleError = roleResult.error?.message ?? null;
    const isPlatformAdmin = !roleError && roles.some((item) => item.role === "platform_admin");
    const isPlatformSupport = !roleError && roles.some((item) => item.role === "platform_support");
    if (!isPlatformAdmin && !isPlatformSupport) throw redirect({ to: "/auth", replace: true });
    return {
      isPlatformAdmin,
      isPlatformSupport,
      platformRoleDebug: {
        activeEmail: activeUser?.email ?? null,
        activeUserIdSuffix: activeUser?.id?.slice(-8) ?? null,
        inheritedEmail: context.user?.email ?? null,
        inheritedUserIdSuffix: context.user?.id?.slice(-8) ?? null,
        roles: roles.map((item) => item.role),
        error: roleError,
      },
    };
  },
  component: PlatformAdminPage,

  // A new-cafe notice in Telegram opens that cafe directly: /admin?tenant=<id>.
  validateSearch: (raw: Record<string, unknown>): { tenant?: string } => {
    const tenant = typeof raw["tenant"] === "string" && raw["tenant"].length > 0 ? raw["tenant"] : undefined;
    return tenant ? { tenant } : {};
  },
});

async function edgeFunctionErrorMessage(error: unknown, data: unknown, fallback: string) {
  const dataError = (data as { error?: unknown } | null)?.error;
  if (dataError) return String(dataError);
  const context = (error as { context?: Response } | null)?.context;
  if (context) {
    try {
      const payload = await context.clone().json() as { error?: unknown };
      if (payload?.error) return String(payload.error);
    } catch {
      // Fall through to the SDK error message.
    }
  }
  return error instanceof Error ? error.message : fallback;
}

function dateLabel(value: string | null | undefined, locale: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(date);
}
function numberLabel(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}
function moneyLabel(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "EGP", maximumFractionDigits: 0 }).format(value);
}
function daysBetween(start: string | null | undefined, end = new Date()) {
  if (!start) return null;
  const value = Math.floor((end.getTime() - new Date(start).getTime()) / 86400000);
  return Number.isFinite(value) ? Math.max(0, value) : null;
}
function statusText(status: string, ar: boolean) {
  const labels: Record<string, [string, string]> = {
    trial: ["تجريبي", "Trial"], active: ["نشط", "Active"],
    suspended: ["موقوف", "Suspended"], cancelled: ["ملغي", "Cancelled"],
    archived: ["مؤرشف", "Archived"], trialing: ["فترة تجريبية", "Trial"], past_due: ["متأخر", "Past due"],
    paused: ["متوقف مؤقتًا", "Paused"], expired: ["منتهي", "Expired"],
  };
  return labels[status]?.[ar ? 0 : 1] ?? status;
}
function statusTone(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (["active", "trial", "trialing"].includes(status)) return "default";
  if (["past_due", "suspended", "paused", "expired"].includes(status)) return "destructive";
  return "secondary";
}

function PlatformAdminPage() {
  const { isPlatformAdmin, isPlatformSupport, user, platformRoleDebug } = Route.useRouteContext();
  const { tenant: linkedTenantId } = Route.useSearch();
  const hasPlatformConsoleAccess = isPlatformAdmin || isPlatformSupport;
  const navigate = useNavigate();
  const { language, theme, toggleLanguage, toggleTheme } = useAppPreferences();
  const ar = language === "ar";
  const locale = ar ? "ar-EG" : "en-US";
  const tr = (arabic: string, english: string) => ar ? arabic : english;

  const [tab, setTab] = useState<TabId>("overview");
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [directoryTenants, setDirectoryTenants] = useState<Tenant[]>([]);
  const [directoryTotal, setDirectoryTotal] = useState(0);
  const [directoryPage, setDirectoryPage] = useState(1);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [subscriptionHistory, setSubscriptionHistory] = useState<SubscriptionHistoryEntry[]>([]);
  const [subscriptionHistoryLoading, setSubscriptionHistoryLoading] = useState(false);
  const [subscriptionPeriodAudit, setSubscriptionPeriodAudit] = useState<SubscriptionPeriodAudit[]>([]);
  const [subscriptionPage, setSubscriptionPage] = useState(1);
  const [subscriptionTotal, setSubscriptionTotal] = useState(0);
  const [subscriptionSearch, setSubscriptionSearch] = useState("");
  const [subscriptionStatusFilter, setSubscriptionStatusFilter] = useState("all");
  const [subscriptionsLoading, setSubscriptionsLoading] = useState(false);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [featureCatalog, setFeatureCatalog] = useState<PlatformFeature[]>([]);
  const [activity, setActivity] = useState<AuditEntry[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditSearch, setAuditSearch] = useState("");
  const [overviewSummary, setOverviewSummary] = useState<OverviewSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);
  const [tenantMembers, setTenantMembers] = useState<TenantMember[]>([]);
  const [tenantBranches, setTenantBranches] = useState<TenantBranch[]>([]);
  const [memberCreateDraft, setMemberCreateDraft] = useState<TenantMemberCreateDraft | null>(null);
  const [memberResetDraft, setMemberResetDraft] = useState<TenantMemberResetDraft | null>(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [memberDraft, setMemberDraft] = useState<TenantMemberDraft | null>(null);
  const [profileDraft, setProfileDraft] = useState<TenantProfileDraft | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileEditing, setProfileEditing] = useState(false);
  const [subscriptionDraft, setSubscriptionDraft] = useState<SubscriptionDraft | null>(null);
  const [activation, setActivation] = useState<ActivationDraft | null>(null);
  const [activatableTenants, setActivatableTenants] = useState<Tenant[]>([]);
  const [planDraft, setPlanDraft] = useState<PlanDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [createDraft, setCreateDraft] = useState<CreateCafeDraft | null>(null);
  const [createdCafe, setCreatedCafe] = useState<CreatedCafe | null>(null);
  const [deleteDraft, setDeleteDraft] = useState<{ tenant: Tenant; confirmName: string; reason: string } | null>(null);
  const [expiring, setExpiring] = useState<ExpiringSubscription[]>([]);
  const [supportReason, setSupportReason] = useState("");
  const [supportDuration, setSupportDuration] = useState("20");
  const [openSupportSession, setOpenSupportSession] = useState<{ id: string; tenantName: string; expiresAt: string } | null>(null);
  const [endingSupportSession, setEndingSupportSession] = useState(false);
  const [pendingSupportDestination, setPendingSupportDestination] = useState<"app" | "settings">("app");
  const [archiveReason, setArchiveReason] = useState("");
  const [archiveConfirm, setArchiveConfirm] = useState<boolean | null>(null);
  const [analyticsData, setAnalyticsData] = useState<PlatformAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");
  const [analyticsDays, setAnalyticsDays] = useState("30");
  const [platformStaff, setPlatformStaff] = useState<PlatformStaff[]>([]);
  const [platformStaffEmail, setPlatformStaffEmail] = useState("");
  const [platformStaffLoading, setPlatformStaffLoading] = useState(false);

  async function loadSubscriptions(page = subscriptionPage, searchValue = subscriptionSearch, statusValue = subscriptionStatusFilter) {
    setSubscriptionsLoading(true);
    const rpc = rpcCall;
    const { data, error } = await rpc("platform_admin_list_subscriptions", {
      _page: page, _page_size: 50, _search: searchValue.trim() || null, _status: statusValue,
    });
    if (error) {
      setErrorMessage(error.message);
    } else {
      const result = data as { items?: Subscription[]; total_count?: number; page?: number };
      setSubscriptions(result.items ?? []);
      setSubscriptionTotal(result.total_count ?? 0);
      setSubscriptionPage(result.page ?? page);
    }
    setSubscriptionsLoading(false);
  }

  async function loadDashboard() {
    setLoading(true);
    setErrorMessage("");

    if (isPlatformSupport && !isPlatformAdmin) {
      const rpc = rpcCall;
      const [tenantResult, auditResult, overviewResult] = await Promise.all([
        rpc("platform_support_list_tenants", {
          _page: 1, _page_size: 50, _search: null, _status: "all",
        }),
        rpc("platform_support_list_audit_events", {
          _page: 1, _page_size: 50, _search: null,
        }),
        rpc("platform_support_overview_summary"),
      ]);
      const firstError = tenantResult.error ?? auditResult.error ?? overviewResult.error;
      if (firstError) {
        setErrorMessage(firstError.message);
      } else {
        const tenantData = tenantResult.data as unknown as { items?: Tenant[]; total_count?: number; page?: number };
        const auditData = auditResult.data as unknown as { items?: AuditEntry[]; total_count?: number };
        setTenants(tenantData?.items ?? []);
        setDirectoryTenants(tenantData?.items ?? []);
        setDirectoryTotal(tenantData?.total_count ?? 0);
        setDirectoryPage(tenantData?.page ?? 1);
        setActivity(auditData?.items ?? []);
        setAuditTotal(auditData?.total_count ?? 0);
        setOverviewSummary(overviewResult.data as unknown as OverviewSummary);
        setSubscriptions([]);
        setPlans([]);
        setFeatureCatalog([]);
      }
      setLoading(false);
      return;
    }

    try {
    const [tenantResult, subscriptionResult, planResult, auditResult, featureResult, overviewResult] = await Promise.all([
      supabase.from("tenants")
        .select("id, name, phone, city, status, created_at, admin_suspension_reason")
        .order("created_at", { ascending: false }).limit(1000),
      rpcCall("platform_admin_list_subscriptions", {
        _page: 1, _page_size: 50, _search: null, _status: "all",
      }),
      supabase.from("subscription_plans")
        .select("id, code, name_ar, price_egp, billing_period_days, max_branches, max_users, max_products, max_orders_per_month, trial_days, grace_period_days, features, description, is_active, is_public, sort_order")
        .order("sort_order"),
      rpcCall("platform_admin_list_audit_events", {
        _page: 1, _page_size: 50, _search: null, _tenant_id: null,
      }),
      supabase.from("platform_feature_catalog").select("id,feature_key,label_ar,is_active,sort_order").order("sort_order"),
      supabase.rpc("platform_admin_overview_summary"),
    ]);
    const firstError = tenantResult.error ?? subscriptionResult.error ?? planResult.error ?? auditResult.error ?? featureResult.error ?? overviewResult.error;
    if (firstError) {
      setErrorMessage(firstError.message);
    } else {
      setTenants((tenantResult.data ?? []) as Tenant[]);
      const subscriptionData = subscriptionResult.data as unknown as { items?: Subscription[]; total_count?: number; page?: number };
      setSubscriptions(subscriptionData?.items ?? []);
      setSubscriptionTotal(subscriptionData?.total_count ?? 0);
      setSubscriptionPage(subscriptionData?.page ?? 1);
      setPlans((planResult.data ?? []) as Plan[]);
      const auditData = auditResult.data as unknown as { items?: AuditEntry[]; total_count?: number };
      setActivity(auditData?.items ?? []);
      setAuditPage(1);
      setAuditTotal(auditData?.total_count ?? 0);
      setFeatureCatalog((featureResult.data ?? []) as PlatformFeature[]);
      setOverviewSummary((overviewResult.data ?? null) as unknown as OverviewSummary);
    }
    } catch (error) {
      // A rejected read used to leave `loading` true for good, which froze the
      // cafes list and the platform team list behind a spinner with no reason.
      setErrorMessage(error instanceof Error ? error.message : "تعذر تحميل بيانات المنصة.");
    } finally {
      setLoading(false);
    }
  }

  async function loadTenantActivity() {
    if (!isPlatformAdmin) return;
    const { data, error } = await rpcCall("platform_admin_tenant_activity", { _days: 30 });
    if (error) return;
    const rows = (data ?? []) as Array<{ tenant_id: string; last_activity: string | null; orders_in_window: number }>;
    setTenantActivity(Object.fromEntries(rows.map((row) => [row.tenant_id, { last_activity: row.last_activity, orders_in_window: Number(row.orders_in_window ?? 0) }])));
  }

  async function loadTenantDirectory(page = 1, searchValue = search, statusValue = statusFilter) {
    setDirectoryLoading(true);
    try {
      const rpc = supabase.rpc.bind(supabase) as unknown as (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
      const { data, error } = isPlatformSupport && !isPlatformAdmin
        ? await rpc("platform_support_list_tenants", {
            _page: page, _page_size: 50, _search: searchValue.trim() || null, _status: statusValue,
          })
        : await rpc("platform_admin_list_tenants", {
            _page: page, _page_size: 50, _search: searchValue.trim() || null, _status: statusValue,
          });
      if (error) {
        setErrorMessage(error.message);
      } else {
        const result = data as unknown as { page: number; total_count: number; items: Tenant[] };
        setDirectoryTenants(result?.items ?? []);
        // The admin list call returns no total_count, so the badge read zero and
        // the next-page button could never enable. Fall back to what came back.
        setDirectoryTotal(result?.total_count ?? result?.items?.length ?? 0);
        setDirectoryPage(result?.page ?? page);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "تعذر تحميل دليل الكافيهات.");
    } finally {
      setDirectoryLoading(false);
    }
  }

  useEffect(() => {
    if (hasPlatformConsoleAccess) void loadDashboard();
    else setLoading(false);
  }, [hasPlatformConsoleAccess]);

  // A link from the platform owner's Telegram notice (?tenant=<id>) opens that
  // cafe's profile, whether or not it is on the page of the directory already
  // loaded. A cafe that is still in the list is taken from there; anything else
  // is read once, straight by id.
  const [linkedTenantTried, setLinkedTenantTried] = useState<string | null>(null);
  useEffect(() => {
    if (!linkedTenantId || !hasPlatformConsoleAccess) return;
    if (selectedTenant?.id === linkedTenantId) return;

    const found = tenants.find((item) => item.id === linkedTenantId)
      ?? directoryTenants.find((item) => item.id === linkedTenantId);
    if (found) {
      setSelectedTenant(found);
      setTab("cafes");
      return;
    }

    if (linkedTenantTried === linkedTenantId) return;
    setLinkedTenantTried(linkedTenantId);
    void supabase
      .from("tenants")
      .select("id, name, phone, city, status, created_at, admin_suspension_reason")
      .eq("id", linkedTenantId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error || !data) return;
        setSelectedTenant(data as Tenant);
        setTab("cafes");
      });
  }, [linkedTenantId, hasPlatformConsoleAccess, selectedTenant?.id, tenants, directoryTenants, linkedTenantTried]);

  useEffect(() => {
    if (!selectedTenant?.id || !isPlatformAdmin) {
      setProfileDraft(null);
      setProfileEditing(false);
      return;
    }
    setProfileDraft(null);
    setProfileEditing(false);
    void loadTenantProfile(selectedTenant.id);
  }, [selectedTenant?.id, isPlatformAdmin]);

  useEffect(() => {
    if (!selectedTenant?.id || !isPlatformAdmin) {
      setTenantMembers([]);
      setTenantBranches([]);
      setMemberDraft(null);
      setMemberCreateDraft(null);
      setMemberResetDraft(null);
      return;
    }
    setTenantMembers([]);
    setTenantBranches([]);
    setMemberDraft(null);
    setMemberCreateDraft(null);
    setMemberResetDraft(null);
    void loadTenantMembers(selectedTenant.id);
    void loadTenantBranches(selectedTenant.id);
  }, [selectedTenant?.id, isPlatformAdmin]);

  useEffect(() => {
    if (!selectedTenant?.id || !isPlatformAdmin) {
      setSubscriptionHistory([]);
      setSubscriptionPeriodAudit([]);
      return;
    }
    void loadTenantSubscriptionHistory(selectedTenant.id);
  }, [selectedTenant?.id, isPlatformAdmin]);

  useEffect(() => {
    if (!hasPlatformConsoleAccess || tab !== "cafes") return;
    // Load as soon as the tab opens: a debounced timer here could be cleared by
    // the next render before it ever fired, leaving the table on "loading".
    void loadTenantDirectory(1, search, statusFilter);
    void loadTenantActivity();
  }, [hasPlatformConsoleAccess, isPlatformSupport, isPlatformAdmin, tab, search, statusFilter]);

  useEffect(() => {
    if (!isPlatformAdmin || tab !== "subscriptions") return;
    void loadActivatableTenants();
  }, [isPlatformAdmin, tab]);

  useEffect(() => {
    if (!hasPlatformConsoleAccess || tab !== "activity") return;
    const timer = window.setTimeout(() => void loadAuditEvents(1, auditSearch), 250);
    return () => window.clearTimeout(timer);
  }, [hasPlatformConsoleAccess, isPlatformSupport, isPlatformAdmin, tab, auditSearch]);

  useEffect(() => {
    if (isPlatformAdmin && tab === "analytics") void loadAnalytics();
  }, [isPlatformAdmin, tab, analyticsDays]);

  useEffect(() => {
    if (isPlatformAdmin && (tab === "overview" || tab === "subscriptions")) void loadExpiring();
  }, [isPlatformAdmin, tab]);

  useEffect(() => {
    if (isPlatformAdmin && tab === "team") void loadPlatformStaff();
  }, [isPlatformAdmin, tab]);

  const latestByTenant = useMemo(() => {
    const map = new Map<string, Subscription>();
    for (const item of subscriptions) {
      if (!map.has(item.tenant_id)) map.set(item.tenant_id, item);
    }
    return map;
  }, [subscriptions]);

  const metrics = useMemo(() => ({
    total: overviewSummary?.total ?? tenants.length,
    active: overviewSummary?.active ?? tenants.filter((item) => item.status === "active").length,
    trial: overviewSummary?.trial ?? subscriptions.filter((item) => item.status === "trialing").length,
    attention: overviewSummary?.attention ?? subscriptions.filter((item) => ["past_due", "paused", "suspended", "expired"].includes(item.status)).length,
    plans: overviewSummary?.active_plans ?? plans.filter((item) => item.is_active).length,
  }), [overviewSummary, tenants, subscriptions, plans]);

  // Every cafe's last order, so the directory can say who is actually working and
  // who signed up and stopped. Loaded with the directory, never per row.
  const [tenantActivity, setTenantActivity] = useState<Record<string, { last_activity: string | null; orders_in_window: number }>>({});
  const [idleOnly, setIdleOnly] = useState(false);
  const tenantActivityOf = (id: string) => tenantActivity[id] ?? null;
  const filteredTenants = useMemo(() => {
    if (!idleOnly) return directoryTenants;
    const weekAgo = Date.now() - 7 * 86400000;
    return directoryTenants.filter((tenant) => {
      const row = tenantActivity[tenant.id];
      if (!row) return false;
      if (row.orders_in_window > 0) return false;
      if (!row.last_activity) return true;
      return new Date(row.last_activity).getTime() < weekAgo;
    });
  }, [directoryTenants, idleOnly, tenantActivity]);

  const fallbackNewTenants = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return tenants.filter((item) => new Date(item.created_at) >= start).length;
  }, [tenants]);
  const newTenants = overviewSummary?.new_this_month ?? fallbackNewTenants;

  function dateInput(value: string | null | undefined) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
  }
  function dateIso(value: string) {
    return value ? new Date(value + "T00:00:00").toISOString() : null;
  }
  // Period and trial end dates are the last day the cafe still works, so they are stored
  // at the end of that day. Stored at midnight, the cafe lost the day it was promised.
  function dateIsoEnd(value: string) {
    return value ? new Date(value + "T23:59:59").toISOString() : null;
  }
  function addDays(value: string, days: number) {
    if (!value) return "";
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return "";
    date.setDate(date.getDate() + days);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  }
  function periodEndFrom(startValue: string, daysValue: string) {
    const days = Number(daysValue);
    if (!startValue || !Number.isInteger(days) || days < 1 || days > 3650) return "";
    const [year, month, day] = startValue.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    // The picked date is the last day the cafe works, so a 30-day period from the 8th
    // ends on the 6th, not the 7th.
    date.setDate(date.getDate() + days - 1);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  }
  // Every cafe that has no subscription row. The subscriptions table can only ever show
  // cafes that already have one, so this list is what makes a new paying cafe reachable.
  async function loadActivatableTenants() {
    if (!isPlatformAdmin) {
      setActivatableTenants([]);
      return;
    }
    const [tenantResult, subscriptionResult] = await Promise.all([
      supabase.from("tenants")
        .select("id, name, phone, city, status, created_at, is_archived")
        .order("created_at", { ascending: false }).limit(1000),
      supabase.from("subscriptions").select("tenant_id").limit(5000),
    ]);
    if (tenantResult.error || subscriptionResult.error) return;
    const covered = new Set((subscriptionResult.data ?? []).map((row) => (row as { tenant_id: string }).tenant_id));
    setActivatableTenants(((tenantResult.data ?? []) as unknown as Tenant[])
      .filter((tenant) => !covered.has(tenant.id) && !tenant.is_archived));
  }
  function openActivation(tenantId = "") {
    const plan = plans.find((item) => item.is_active) ?? plans[0];
    const start = dateInput(new Date().toISOString());
    const days = String(plan?.billing_period_days ?? 30);
    setActivation({
      tenantId, planId: plan?.id ?? "",
      periodStart: start, periodEnd: periodEndFrom(start, days), billingPeriodDays: days,
      customPrice: "",
      amountPaid: plan ? String(plan.price_egp) : "",
      paidAt: start, paymentMethod: "cash", reference: "", reason: "",
    });
    setErrorMessage(""); setSuccessMessage("");
  }
  async function saveActivation() {
    if (!activation) return;
    if (!activation.tenantId) { setErrorMessage(tr("اختر الكافيه أولًا.", "Choose the cafe first.")); return; }
    if (!activation.planId) { setErrorMessage(tr("اختر الباقة.", "Choose the plan.")); return; }
    if (!activation.periodEnd) { setErrorMessage(tr("حدد تاريخ انتهاء الاشتراك.", "Set the subscription end date.")); return; }
    if (!activation.reason.trim()) { setErrorMessage(tr("اكتب سبب التفعيل قبل الحفظ.", "Enter a reason for activation before saving.")); return; }
    const tenantName = activatableTenants.find((item) => item.id === activation.tenantId)?.name ?? "";
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const { error } = await rpcCall("platform_admin_create_subscription", {
      _tenant_id: activation.tenantId,
      _plan_id: activation.planId,
      _period_start: dateIso(activation.periodStart),
      _period_end: dateIsoEnd(activation.periodEnd),
      _billing_period_days: activation.billingPeriodDays === "" ? null : Number(activation.billingPeriodDays),
      _custom_price_egp: activation.customPrice === "" ? null : Number(activation.customPrice),
      _amount_paid_egp: activation.amountPaid === "" ? null : Number(activation.amountPaid),
      _paid_at: activation.amountPaid === "" ? null : dateIso(activation.paidAt),
      _payment_method: activation.amountPaid === "" ? null : activation.paymentMethod,
      _reference: activation.reference.trim() || null,
      _reason: activation.reason.trim(),
    });
    if (error) setErrorMessage(error.message);
    else {
      // Say only what happened: claiming a payment was recorded when the amount was left
      // empty would put words in his mouth about money that never moved.
      const collected = activation.amountPaid.trim() !== "";
      setActivation(null);
      setSuccessMessage(collected
        ? tr(`تم تفعيل اشتراك ${tenantName} وتسجيل المبلغ المدفوع. الاشتراك يتوقف تلقائيًا بعد تاريخ الانتهاء.`,
            `${tenantName} is now on a subscription and the payment was recorded. It stops on its own after the end date.`)
        : tr(`تم تفعيل اشتراك ${tenantName} من غير تسجيل تحصيل. الاشتراك يتوقف تلقائيًا بعد تاريخ الانتهاء.`,
            `${tenantName} is now on a subscription with no payment recorded. It stops on its own after the end date.`));
      await loadDashboard();
      await loadSubscriptions(1);
      await loadActivatableTenants();
    }
    setSaving(false);
  }
  function openSubscriptionEditor(item: Subscription) {
    const tenant = tenants.find((entry) => entry.id === item.tenant_id);
    setSubscriptionDraft({
      tenantId: item.tenant_id, tenantStatus: tenant?.status ?? "active",
      status: item.status, planId: item.plan?.id ?? "",
      periodStart: dateInput(item.current_period_start),
      periodEnd: dateInput(item.current_period_end),
      trialEndsAt: dateInput(item.trial_ends_at),
      billingPeriodDays: String(item.billing_period_days ?? 30),
      customPrice: item.custom_price_egp === null ? "" : String(item.custom_price_egp),
      reason: "",
      amountPaid: "",
      paymentMethod: "cash",
      reference: "",
      paidAt: [new Date().getFullYear(), String(new Date().getMonth()+1).padStart(2,"0"), String(new Date().getDate()).padStart(2,"0")].join("-"),
    });
    setSuccessMessage("");
  }
  function openPlanEditor(plan?: Plan) {
    setPlanDraft(plan ? {
      id: plan.id, code: plan.code, name_ar: plan.name_ar,
      price_egp: String(plan.price_egp), billing_period_days: String(plan.billing_period_days),
      max_branches: plan.max_branches === null ? "" : String(plan.max_branches),
      max_users: plan.max_users === null ? "" : String(plan.max_users),
      max_products: plan.max_products === null ? "" : String(plan.max_products),
      max_orders_per_month: plan.max_orders_per_month === null ? "" : String(plan.max_orders_per_month),
      trial_days: String(plan.trial_days), grace_period_days: String(plan.grace_period_days),
      features: Array.isArray(plan.features)
        ? Object.fromEntries((featureCatalog.length ? featureCatalog : PLAN_FEATURES.map(([key,label]) => ({feature_key:key,label_ar:label}))).map((feature) => [feature.feature_key, plan.features.includes(feature.feature_key)]))
        : (plan.features ?? {}), description: plan.description ?? "",
      is_active: plan.is_active, is_public: plan.is_public, sort_order: String(plan.sort_order),
    } : { ...emptyPlanDraft, features: Object.fromEntries((featureCatalog.length ? featureCatalog : PLAN_FEATURES.map(([key]) => ({feature_key:key}))).map((feature) => [feature.feature_key, !!emptyPlanDraft.features[feature.feature_key]])) });
    setSuccessMessage("");
  }
  async function loadAnalytics() {
    setAnalyticsLoading(true);
    setAnalyticsError("");
    const end = new Date();
    const start = new Date(end.getTime() - Number(analyticsDays) * 86400000);
    const { data, error } = await supabase.rpc("platform_admin_sales_analytics", {
      _from: start.toISOString(),
      _to: end.toISOString(),
    });
    if (error) {
      setAnalyticsError(error.message);
      setAnalyticsData(null);
    } else {
      setAnalyticsData(data as unknown as PlatformAnalytics);
    }
    setAnalyticsLoading(false);
  }

  async function saveSubscription() {
    if (!subscriptionDraft) return;
    if (!subscriptionDraft.reason.trim()) {
      setErrorMessage(tr("اكتب سبب الإجراء قبل الحفظ.", "Enter a reason before saving."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const rpc = rpcCall;
    const collected = subscriptionDraft.amountPaid.trim() === "" ? 0 : Number(subscriptionDraft.amountPaid);
    if (!Number.isFinite(collected) || collected < 0) {
      setErrorMessage(tr("المبلغ المدفوع لازم يكون رقم صفر أو أكبر.", "The collected amount must be zero or more."));
      setSaving(false);
      return;
    }
    // An active subscription is a renewal: the period and the money are one action, so
    // the ledger can never disagree with the dates. Anything else (suspending, cancelling,
    // moving back to trial) is a status change and stays with the manage RPC.
    const isRenewal = subscriptionDraft.status === "active";
    const { error } = isRenewal
      ? await rpc("platform_admin_renew_subscription", {
          _tenant_id: subscriptionDraft.tenantId,
          _plan_id: subscriptionDraft.planId || null,
          _period_start: dateIso(subscriptionDraft.periodStart),
          _period_end: dateIsoEnd(subscriptionDraft.periodEnd),
          _custom_price_egp: subscriptionDraft.customPrice === "" ? null : Number(subscriptionDraft.customPrice),
          _amount_paid_egp: collected,
          _payment_method: subscriptionDraft.paymentMethod || null,
          _reference: subscriptionDraft.reference,
          _paid_at: dateIso(subscriptionDraft.paidAt),
          _reason: subscriptionDraft.reason.trim(),
        })
      : await rpc("platform_admin_manage_subscription", {
          _tenant_id: subscriptionDraft.tenantId,
          _tenant_status: subscriptionDraft.tenantStatus || null,
          _subscription_status: subscriptionDraft.status || null,
          _plan_id: subscriptionDraft.planId || null,
          _period_start: dateIso(subscriptionDraft.periodStart),
          _period_end: dateIsoEnd(subscriptionDraft.periodEnd),
          _trial_ends_at: dateIsoEnd(subscriptionDraft.trialEndsAt),
          _custom_price_egp: subscriptionDraft.customPrice === "" ? null : Number(subscriptionDraft.customPrice),
          _billing_period_days: subscriptionDraft.billingPeriodDays === "" ? null : Number(subscriptionDraft.billingPeriodDays),
          _reason: subscriptionDraft.reason.trim(),
        });
    if (error) setErrorMessage(error.message);
    else {
      setSubscriptionDraft(null);
      setSuccessMessage(tr("تم حفظ التعديلات وتسجيلها في سجل الإدارة.", "Changes saved and recorded in the admin audit log."));
      await loadDashboard();
    }
    setSaving(false);
  }
  async function refreshSubscriptionSnapshot() {
    if (!subscriptionDraft) return;
    if (!subscriptionDraft.reason.trim()) {
      setErrorMessage(tr("اكتب سبب تطبيق إعدادات الباقة.", "Enter a reason for applying the current plan settings."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const { error } = await supabase.rpc("platform_admin_refresh_subscription_snapshot", {
      _tenant_id: subscriptionDraft.tenantId,
      _reason: subscriptionDraft.reason.trim(),
    });
    if (error) setErrorMessage(error.message);
    else {
      setSuccessMessage(tr("تم تطبيق إعدادات الباقة الحالية على الاشتراك وتسجيل العملية.", "Current plan settings were applied to this subscription and audited."));
      await loadDashboard();
    }
    setSaving(false);
  }

  async function loadAuditEvents(page = auditPage, searchValue = auditSearch) {
    const rpc = rpcCall;
    const { data, error } = isPlatformSupport && !isPlatformAdmin
      ? await rpc("platform_support_list_audit_events", {
          _page: page, _page_size: 50, _search: searchValue.trim() || null,
        })
      : await rpc("platform_admin_list_audit_events", {
          _page: page, _page_size: 50, _search: searchValue.trim() || null, _tenant_id: null,
        });
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    const result = data as { items?: AuditEntry[]; total_count?: number; page?: number };
    setActivity(result.items ?? []);
    setAuditTotal(result.total_count ?? 0);
    setAuditPage(result.page ?? page);
  }

  async function loadPlatformStaff() {
    if (!isPlatformAdmin) return;
    setPlatformStaffLoading(true);
    try {
      const rpc = supabase.rpc.bind(supabase) as unknown as (name: string) => Promise<{ data: unknown; error: { message: string } | null }>;
      const { data, error } = await rpc("platform_admin_list_platform_staff");
      if (error) setErrorMessage(error.message);
      else setPlatformStaff((data ?? []) as PlatformStaff[]);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "تعذر تحميل فريق المنصة.");
    } finally {
      setPlatformStaffLoading(false);
    }
  }

  async function setPlatformSupportRole(email: string, enabled: boolean) {
    if (!isPlatformAdmin) return;
    setSaving(true);
    setErrorMessage("");
    setSuccessMessage("");
    const rpc = rpcCall;
    const { error } = await rpc("platform_admin_set_platform_support_role", {
      _email: email,
      _enabled: enabled,
    });
    setSaving(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setPlatformStaffEmail("");
    setSuccessMessage(enabled
      ? tr("تم منح صلاحية دعم المنصة.", "Platform support access granted.")
      : tr("تم إلغاء صلاحية دعم المنصة.", "Platform support access revoked."));
    await loadPlatformStaff();
  }

  async function loadTenantSubscriptionHistory(tenantId: string) {
    setSubscriptionHistory([]);
    setSubscriptionPeriodAudit([]);
    setSubscriptionHistoryLoading(true);
    const [historyResult, auditResult] = await Promise.all([
      supabase
        .from("subscription_history")
        .select("id,subscription_id,event,from_status,to_status,plan_id,note,created_by,created_at,plan:subscription_plans(name_ar)")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("audit_logs")
        .select("id,summary,details,created_at")
        .eq("entity_type", "tenant")
        .eq("entity_id", tenantId)
        .eq("action", "tenant.subscription_updated")
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    if (historyResult.error) {
      setErrorMessage(historyResult.error.message);
    } else {
      setSubscriptionHistory((historyResult.data ?? []) as unknown as SubscriptionHistoryEntry[]);
    }
    if (auditResult.error) {
      setErrorMessage(auditResult.error.message);
    } else {
      setSubscriptionPeriodAudit((auditResult.data ?? []) as unknown as SubscriptionPeriodAudit[]);
    }
    setSubscriptionHistoryLoading(false);
  }

  async function loadTenantProfile(tenantId: string) {
    setProfileLoading(true);
    const { data, error } = await supabase.from("tenants")
      .select("id,name,phone,city,currency,locale,timezone,target_food_cost_percent,vat_percent,prices_include_vat")
      .eq("id", tenantId).maybeSingle();
    if (error || !data) {
      setErrorMessage(error?.message ?? tr("تعذر تحميل بيانات الكافيه.", "Could not load cafe profile."));
      setProfileDraft(null);
    } else {
      const row = data as unknown as {
        name: string; phone: string | null; city: string | null; currency: string;
        locale: string; timezone: string; target_food_cost_percent: number;
        vat_percent: number; prices_include_vat: boolean;
      };
      setProfileDraft({
        name: row.name ?? "", phone: row.phone ?? "", city: row.city ?? "",
        currency: row.currency ?? "EGP", locale: row.locale ?? "ar",
        timezone: row.timezone ?? "Africa/Cairo",
        targetFoodCostPercent: String(row.target_food_cost_percent ?? 30),
        vatPercent: String(row.vat_percent ?? 0),
        pricesIncludeVat: !!row.prices_include_vat, reason: "",
      });
    }
    setProfileLoading(false);
  }

  async function saveTenantProfile() {
    if (!selectedTenant || !profileDraft) return;
    if (profileDraft.reason.trim().length < 5) {
      setErrorMessage(tr("اكتب سبب التعديل (5 أحرف على الأقل).", "Enter a reason (at least 5 characters)."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const rpc = rpcCall;
    const { error } = await rpc("platform_admin_update_tenant_profile", {
      _tenant_id: selectedTenant.id,
      _name: profileDraft.name.trim(),
      _phone: profileDraft.phone.trim() || null,
      _city: profileDraft.city.trim() || null,
      _currency: profileDraft.currency.trim().toUpperCase(),
      _locale: profileDraft.locale,
      _timezone: profileDraft.timezone.trim(),
      _target_food_cost_percent: Number(profileDraft.targetFoodCostPercent),
      _vat_percent: Number(profileDraft.vatPercent),
      _prices_include_vat: profileDraft.pricesIncludeVat,
      _reason: profileDraft.reason.trim(),
    });
    setSaving(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setSelectedTenant({...selectedTenant,name:profileDraft.name.trim(),phone:profileDraft.phone.trim() || null,city:profileDraft.city.trim() || null});
    setProfileEditing(false);
    setSuccessMessage(tr("تم تحديث بيانات الكافيه وتسجيل القيم قبل وبعد.", "Cafe profile updated and before/after values audited."));
    await Promise.all([loadTenantProfile(selectedTenant.id),loadTenantDirectory(directoryPage)]);
  }

  async function loadTenantBranches(tenantId: string) {
    const { data, error } = await supabase.functions.invoke("platform-user-admin", {
      body: { action: "list_branches", tenant_id: tenantId },
    });
    if (error) {
      setTenantBranches([]);
      setErrorMessage(error.message);
      return;
    }
    if (data?.error) {
      setTenantBranches([]);
      setErrorMessage(String(data.error));
      return;
    }
    setTenantBranches((data?.branches ?? []) as TenantBranch[]);
  }

  async function createOrLinkTenantMember() {
    if (!selectedTenant || !memberCreateDraft) return;
    if (memberCreateDraft.reason.trim().length < 5) {
      setErrorMessage(tr("اكتب سبب الإضافة (5 أحرف على الأقل).", "Enter a reason (at least 5 characters)."));
      return;
    }
    if (!memberCreateDraft.displayName.trim() || !memberCreateDraft.phone.trim()) {
      setErrorMessage(tr("الاسم ورقم الموبايل مطلوبان.", "Name and mobile number are required."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const { data, error } = await supabase.functions.invoke("platform-user-admin", {
      body: {
        action: "create_or_link", tenant_id: selectedTenant.id,
        phone: memberCreateDraft.phone.trim(),
        display_name: memberCreateDraft.displayName.trim(),
        password: memberCreateDraft.password,
        role: memberCreateDraft.role,
        branch_id: memberCreateDraft.branchId || null,
        reason: memberCreateDraft.reason.trim(),
      },
    });
    setSaving(false);
    if (error || data?.error) {
      setErrorMessage(await edgeFunctionErrorMessage(error, data, tr("تعذر إنشاء المستخدم.", "Could not create user.")));
      return;
    }
    const createdMembershipId = typeof data?.membership_id === "string" ? data.membership_id : null;
    const accountCreated = Boolean(data?.account_created);
    let sectionsApplied = false;
    if (accountCreated && createdMembershipId) {
      const { error: sectionsError } = await rpcCall("platform_admin_update_tenant_member", {
        _membership_id: createdMembershipId,
        _role: memberCreateDraft.role,
        _branch_id: memberCreateDraft.branchId || null,
        _modules: ROLE_DEFAULT_MODULES[memberCreateDraft.role] ?? [],
        _is_active: true,
        _reason: memberCreateDraft.reason.trim(),
      });
      if (sectionsError) {
        setMemberCreateDraft(null);
        setErrorMessage(tr(
          "تم إنشاء الحساب، لكن تعذر فتح أقسام الدور تلقائيًا. افتح «تعديل الصلاحيات» واضبطها يدويًا.",
          "Account created, but the role's sections could not be opened automatically. Open Edit permissions and set them manually.",
        ));
        await loadTenantMembers(selectedTenant.id);
        return;
      }
      sectionsApplied = true;
    }
    setMemberCreateDraft(null);
    setSuccessMessage(accountCreated
      ? tr(
        sectionsApplied
          ? "تم إنشاء الحساب وربطه بالكافيه، وفتح له أقسام دوره تلقائيًا. يمكن استخدام الرقم وكلمة المرور لتسجيل الدخول."
          : "تم إنشاء حساب برقم الموبايل وربطه بالكافيه. يمكن استخدام الرقم وكلمة المرور لتسجيل الدخول.",
        sectionsApplied
          ? "Phone-based account created, linked, and given its role's sections. The user can sign in with the phone and password."
          : "Phone-based account created and linked. The user can sign in with the phone and password.",
      )
      : tr("الحساب موجود بالفعل؛ تمت إضافته أو إعادة تفعيل عضويته في هذا الكافيه.", "Existing account linked or its membership restored for this cafe."));
    await loadTenantMembers(selectedTenant.id);
  }

  async function resetTenantMemberPassword() {
    if (!selectedTenant || !memberResetDraft) return;
    if (memberResetDraft.password.length < 8 || memberResetDraft.reason.trim().length < 5) {
      setErrorMessage(tr("كلمة المرور 8 أحرف على الأقل وسبب الإجراء 5 أحرف على الأقل.", "Password must be at least 8 characters and reason at least 5."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const { data, error } = await supabase.functions.invoke("platform-user-admin", {
      body: {
        action: "reset_password", tenant_id: selectedTenant.id,
        user_id: memberResetDraft.userId, password: memberResetDraft.password,
        reason: memberResetDraft.reason.trim(),
      },
    });
    setSaving(false);
    if (error || data?.error) {
      setErrorMessage(await edgeFunctionErrorMessage(error, data, tr("تعذر تغيير كلمة المرور.", "Could not reset password.")));
      return;
    }
    setMemberResetDraft(null);
    setSuccessMessage(tr("تم تغيير كلمة المرور وتسجيل الإجراء. سلّم كلمة المرور الجديدة للمستخدم بأمان.", "Password reset and audited. Share the new password with the user securely."));
  }

  async function loadTenantMembers(tenantId: string) {
    setMembersLoading(true);
    const rpc = rpcCall;
    const { data, error } = await rpc("platform_admin_list_tenant_members", { _tenant_id: tenantId });
    if (error) {
      setErrorMessage(error.message);
      setTenantMembers([]);
    } else {
      setTenantMembers((data ?? []) as TenantMember[]);
    }
    setMembersLoading(false);
  }

  function openMemberEditor(member: TenantMember) {
    setMemberDraft({
      membershipId: member.membership_id, userId: member.user_id,
      email: member.email, displayName: member.display_name,
      role: member.role, branchId: member.branch_id,
      modules: Array.isArray(member.modules) ? member.modules.filter((item): item is string => typeof item === "string") : [], isActive: member.is_active, reason: "",
    });
    setErrorMessage("");
    setSuccessMessage("");
  }

  async function saveTenantMember() {
    if (!memberDraft || !selectedTenant) return;
    if (memberDraft.reason.trim().length < 5) {
      setErrorMessage(tr("اكتب سبب التعديل (5 أحرف على الأقل).", "Enter a reason (at least 5 characters)."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const rpc = rpcCall;
    const { error } = await rpc("platform_admin_update_tenant_member", {
      _membership_id: memberDraft.membershipId,
      _role: memberDraft.role,
      _branch_id: memberDraft.branchId,
      _modules: memberDraft.modules,
      _is_active: memberDraft.isActive,
      _reason: memberDraft.reason.trim(),
    });
    setSaving(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setMemberDraft(null);
    setSuccessMessage(tr("تم تحديث صلاحيات المستخدم وتسجيل العملية.", "User permissions updated and audited."));
    await loadTenantMembers(selectedTenant.id);
  }

  async function loadExpiring() {
    if (!isPlatformAdmin) {
      setExpiring([]);
      return;
    }
    const { data, error } = await rpcCall("platform_admin_expiring_subscriptions", { _days: 7 });
    if (!error) setExpiring((data ?? []) as unknown as ExpiringSubscription[]);
  }

  // Opening a cafe for a customer who is standing in front of you: the cafe, its
  // owner's login and a trial subscription in one call. The password comes back
  // once and is shown until the panel is closed.
  async function createCafe() {
    if (!createDraft) return;
    if (!createDraft.name.trim() || !createDraft.ownerName.trim() || !createDraft.ownerEmail.trim() || !createDraft.ownerPhone.trim()) {
      setErrorMessage(tr("اكمل اسم الكافيه واسم المالك والإيميل والموبايل.", "Fill in the cafe name, owner name, email and mobile."));
      return;
    }
    if (createDraft.reason.trim().length < 5) {
      setErrorMessage(tr("اكتب سبب إنشاء الكافيه (5 أحرف على الأقل).", "Enter a reason for creating the cafe (at least 5 characters)."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const { data, error } = await rpcCall("platform_admin_create_cafe", {
      _name: createDraft.name.trim(),
      _owner_name: createDraft.ownerName.trim(),
      _owner_email: createDraft.ownerEmail.trim(),
      _owner_phone: createDraft.ownerPhone.trim(),
      _plan_id: createDraft.planId || null,
      _trial_days: Number(createDraft.trialDays || 14),
      _reason: createDraft.reason.trim(),
    });
    if (error) {
      setErrorMessage(error.message);
    } else {
      const result = data as unknown as { tenant_name: string; owner_email: string; password: string; trial_ends_at: string | null };
      setCreatedCafe({
        name: result.tenant_name, email: result.owner_email, password: result.password,
        trialEnd: result.trial_ends_at,
      });
      setCreateDraft(null);
      setSuccessMessage(tr(`تم إنشاء ${result.tenant_name} وحساب صاحبه جاهز للدخول.`, `${result.tenant_name} was created and its owner account is ready to sign in.`));
      await loadDashboard();
      await loadSubscriptions(1);
      await loadExpiring();
      await loadTenantDirectory(1, search, statusFilter);
    }
    setSaving(false);
  }

  async function deleteTenant() {
    if (!deleteDraft) return;
    if (deleteDraft.confirmName.trim().toLowerCase() !== deleteDraft.tenant.name.trim().toLowerCase()) {
      setErrorMessage(tr("اسم الكافيه غير مطابق.", "The cafe name does not match."));
      return;
    }
    if (deleteDraft.reason.trim().length < 5) {
      setErrorMessage(tr("اكتب سبب الحذف (5 أحرف على الأقل).", "Enter a deletion reason (at least 5 characters)."));
      return;
    }
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const { data, error } = await rpcCall("platform_admin_delete_tenant", {
      _tenant_id: deleteDraft.tenant.id,
      _confirm_name: deleteDraft.confirmName.trim(),
      _reason: deleteDraft.reason.trim(),
    });
    if (error) {
      setErrorMessage(error.message);
    } else {
      const rows = (data as unknown as { deleted_rows?: number })?.deleted_rows ?? 0;
      setSuccessMessage(tr(`تم حذف ${deleteDraft.tenant.name} نهائيًا (${rows} صف).`, `${deleteDraft.tenant.name} was deleted permanently (${rows} rows).`));
      setDeleteDraft(null);
      setSelectedTenant(null);
      await loadDashboard();
      await loadSubscriptions(1);
      await loadExpiring();
      await loadTenantDirectory(1, search, statusFilter);
    }
    setSaving(false);
  }

  async function archiveTenant(archive: boolean) {
    if (!selectedTenant || !isPlatformAdmin) return;
    if (archiveReason.trim().length < 5) {
      setErrorMessage(tr("اكتب سبب الأرشفة أو الاستعادة (5 أحرف على الأقل).", "Enter an archive/restore reason (at least 5 characters)."));
      return;
    }
    // The app's own dialog instead of the browser's: the reason already typed and
    // the consequence are shown together, in the same look as the rest of the app.
    setArchiveConfirm(archive);
  }

  async function applyArchive() {
    if (!selectedTenant || archiveConfirm === null) return;
    const archive = archiveConfirm;
    setArchiveConfirm(null);
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const { error } = await supabase.rpc("platform_admin_archive_tenant", {
      _tenant_id: selectedTenant.id, _archive: archive, _reason: archiveReason.trim(),
    });
    setSaving(false);
    if (error) { setErrorMessage(error.message); return; }
    setSelectedTenant({ ...selectedTenant, is_archived: archive, archived_at: archive ? new Date().toISOString() : null, archive_reason: archive ? archiveReason.trim() : null });
    setArchiveReason("");
    setSuccessMessage(archive ? tr("تمت أرشفة الكافيه دون حذف بياناته.", "Cafe archived; no data was deleted.") : tr("تمت استعادة الكافيه.", "Cafe restored."));
    await Promise.all([loadTenantDirectory(directoryPage), loadDashboard()]);
  }

  // Exports reuse the cafe app's helper: a byte-order mark so Excel reads Arabic,
  // and Cairo wall-clock dates so the file matches what the console shows.
  const PLATFORM_TIME_ZONE = "Africa/Cairo";

  function stamp(iso: string | null | undefined): string {
    if (!iso) return "";
    const { date, time } = localDateTime(iso, PLATFORM_TIME_ZONE);
    return `${date} ${time}`;
  }

  function exportTenantsCsv() {
    const rows = directoryTenants.map((tenant) => {
      const sub = (tenant.latest_subscription ?? latestByTenant.get(tenant.id) ?? null) as
        | { status?: string | null; current_period_end?: string | null; trial_ends_at?: string | null; plan_name?: string | null }
        | null;
      return [
        tenant.name,
        tenant.phone ?? "",
        tenant.city ?? "",
        statusText(tenant.status, true),
        stamp(tenant.created_at),
        sub?.plan_name ?? "",
        sub?.status ? statusText(sub.status, true) : "",
        stamp(sub?.current_period_end ?? sub?.trial_ends_at ?? null),
      ];
    });
    csvDownload(
      `cafes-${new Date().toISOString().slice(0, 10)}.csv`,
      ["الكافيه", "الهاتف", "المدينة", "الحالة", "تاريخ التسجيل", "الباقة", "حالة الاشتراك", "نهاية الفترة"],
      rows,
    );
  }

  function exportSubscriptionsCsv() {
    const rows = subscriptions.map((sub) => [
      sub.tenant?.name ?? "",
      sub.plan?.name_ar ?? "",
      statusText(sub.status, true),
      stamp(sub.current_period_start),
      stamp(sub.current_period_end ?? sub.trial_ends_at),
      money2(sub.custom_price_egp ?? sub.plan?.price_egp ?? 0),
      sub.billing_period_days,
    ]);
    csvDownload(
      `subscriptions-${new Date().toISOString().slice(0, 10)}.csv`,
      ["الكافيه", "الباقة", "الحالة", "بداية الفترة", "نهاية الفترة", "السعر (ج.م)", "مدة الفترة (أيام)"],
      rows,
    );
  }

  function exportAuditCsv() {
    const rows = activity.map((entry) => {
      const { date, time } = localDateTime(entry.created_at, PLATFORM_TIME_ZONE);
      return [
        date,
        time,
        auditActionLabel(entry, true),
        auditEntityLabel(entry.entity_type, true),
        entry.tenant_name ?? "",
        entry.actor_email ?? entry.actor_id ?? "",
        entry.summary ?? "",
      ];
    });
    csvDownload(
      `audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
      ["التاريخ", "الوقت", "النوع", "الكيان", "الكافيه", "المنفذ", "الملخص"],
      rows,
    );
  }

  async function startSupportSession(destination: "app" | "settings" = "app") {
    if (!selectedTenant || selectedTenant.is_archived || supportReason.trim().length < 5) return;
    setSaving(true); setErrorMessage(""); setSuccessMessage(""); setPendingSupportDestination(destination);
    const { data, error } = await supabase.rpc("platform_admin_start_support_session", {
      _tenant_id: selectedTenant.id,
      _reason: supportReason.trim(),
      _duration_minutes: Number(supportDuration),
    });
    setSaving(false);
    if (error) {
      setErrorMessage(error.message);
      // The database refuses a second session while one is still open. Show which cafe
      // holds it and offer to end it, instead of leaving the admin with a dead end.
      if (error.message.includes("جلسة الدعم الحالية")) await loadOpenSupportSession();
      return;
    }
    setOpenSupportSession(null);
    const supportUrl = new URL("/support", IS_CONTROL_APP ? CAFE_APP_ORIGIN : window.location.origin);
    supportUrl.searchParams.set("session", String(data));
    supportUrl.searchParams.set("destination", destination);
    window.location.assign(supportUrl.toString());
  }

  async function loadOpenSupportSession() {
    const { data } = await (supabase as unknown as {
      from: (table: string) => any;
    })
      .from("platform_support_sessions")
      .select("id, expires_at, tenant:tenants(name)")
      .is("ended_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const row = data as { id: string; expires_at: string; tenant: { name: string } | null } | null;
    setOpenSupportSession(row ? { id: row.id, tenantName: row.tenant?.name ?? "كافيه", expiresAt: row.expires_at } : null);
  }

  async function endOpenSupportSessionAndRetry() {
    if (!openSupportSession) return;
    setEndingSupportSession(true);
    const { error } = await supabase.rpc("platform_admin_end_support_session", {
      _session_id: openSupportSession.id,
      _reason: "closed_from_control_centre",
    });
    setEndingSupportSession(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setOpenSupportSession(null);
    setErrorMessage("");
    await startSupportSession(pendingSupportDestination);
  }

  async function savePlan() {
    if (!planDraft) return;
    setSaving(true); setErrorMessage(""); setSuccessMessage("");
    const rpc = rpcCall;
    const nullableNumber = (value: string) => value.trim() === "" ? null : Number(value);
    const { error } = await rpc("platform_admin_upsert_plan", {
      _plan_id: planDraft.id, _code: planDraft.code, _name_ar: planDraft.name_ar,
      _price_egp: Number(planDraft.price_egp), _billing_period_days: Number(planDraft.billing_period_days),
      _max_branches: nullableNumber(planDraft.max_branches), _max_users: nullableNumber(planDraft.max_users),
      _trial_days: Number(planDraft.trial_days), _features: planDraft.features,
      _is_active: planDraft.is_active, _is_public: planDraft.is_public,
      _sort_order: Number(planDraft.sort_order), _description: planDraft.description,
      _grace_period_days: Number(planDraft.grace_period_days),
      _max_products: nullableNumber(planDraft.max_products),
      _max_orders_per_month: nullableNumber(planDraft.max_orders_per_month),
    });
    if (error) setErrorMessage(error.message);
    else {
      setPlanDraft(null);
      setSuccessMessage(tr("تم حفظ الباقة وتسجيل التعديل.", "Plan saved and change recorded."));
      await loadDashboard();
    }
    setSaving(false);
  }

  async function switchPlatformAccount() {
    const { error } = await authService.signOut();
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    await navigate({
      to: "/auth",
      search: { redirect: "/admin" },
      replace: true,
    });
  }

  if (!isPlatformAdmin && !isPlatformSupport) {
    return (
      <main className="min-h-screen bg-background p-5 text-foreground" dir={ar ? "rtl" : "ltr"}>
        <div className="mx-auto max-w-xl pt-16">
          <Card className="border-destructive/30">
            <CardHeader className="items-center text-center">
              <ShieldAlert className="mb-2 size-10 text-destructive" />
              <CardTitle>{tr("غير مصرح بالدخول", "Access denied")}</CardTitle>
              <CardDescription>{tr("هذه المساحة مخصصة لإدارة منصة CAFE OS.", "This area is restricted to CAFE OS platform administrators.")}</CardDescription>
            </CardHeader>
            <CardContent className="text-center">
              <div className="mx-auto mb-4 max-w-md rounded-lg border bg-muted/40 p-3 text-start text-xs">
                <p className="mb-2 font-semibold">{tr("بيانات تشخيص الدخول", "Sign-in diagnostics")}</p>
                <p>الحساب الفعلي: {platformRoleDebug.activeEmail ?? "غير متاح"}</p>
                <p>الحساب الموروث: {platformRoleDebug.inheritedEmail ?? "غير متاح"}</p>
                <p>معرّف الحساب الفعلي: …{platformRoleDebug.activeUserIdSuffix ?? "—"}</p>
                <p>معرّف الحساب الموروث: …{platformRoleDebug.inheritedUserIdSuffix ?? "—"}</p>
                <p>الأدوار المقروءة: {platformRoleDebug.roles.join(", ") || "لا توجد أدوار مقروءة"}</p>
                {platformRoleDebug.error && <p className="mt-2 break-words text-destructive">خطأ القراءة: {platformRoleDebug.error}</p>}
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={switchPlatformAccount}>
                  {tr("تبديل الحساب وتسجيل دخول السوبر أدمن", "Switch account and sign in as platform admin")}
                </Button>
                <Button variant="outline" asChild>
                  <Link to="/app">{tr("العودة إلى لوحة الكافيه", "Back to cafe")}</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  const navItems: { id: TabId; label: string; en: string; icon: typeof LayoutDashboard }[] = [
    { id: "overview", label: "نظرة عامة", en: "Overview", icon: LayoutDashboard },
    { id: "cafes", label: "الكافيهات", en: "Cafes", icon: Store },
    { id: "subscriptions", label: "الاشتراكات", en: "Subscriptions", icon: CreditCard },
    { id: "plans", label: "الباقات والأسعار", en: "Plans & pricing", icon: Wallet },
    { id: "commercial", label: "المركز التجاري", en: "Commercial center", icon: CreditCard },
    { id: "analytics", label: "التحليلات", en: "Analytics", icon: Activity },
    { id: "activity", label: "سجل الإدارة", en: "Admin activity", icon: ShieldCheck },
    { id: "team", label: "فريق المنصة", en: "Platform team", icon: ShieldCheck },
  ];
  const visibleNavItems = isPlatformAdmin ? navItems : navItems.filter((item) => ["overview", "cafes", "activity"].includes(item.id));

  return (
    <main dir={ar ? "rtl" : "ltr"} className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-[1600px] p-3 sm:p-5 lg:p-8">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-500">
              <ShieldCheck className="size-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-amber-500">
                CAFE OS <span className="h-1 w-1 rounded-full bg-amber-500" /> {tr("مركز التحكم", "CONTROL CENTER")}
              </div>
              <h1 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{tr("مركز قيادة المنصة", "Platform Command Center")}</h1>
              <p className="mt-1 text-xs text-muted-foreground sm:text-sm">{tr("إدارة الكافيهات والاشتراكات وأداء المنصة من مكان واحد.", "Manage cafes, subscriptions and platform performance in one place.")}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={toggleLanguage} className="gap-2">
              <Languages className="size-4" /> {ar ? "English" : "العربية"}
            </Button>
            <Button type="button" variant="outline" size="icon" onClick={toggleTheme} aria-label={tr("تغيير المظهر", "Toggle theme")}>
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadDashboard()} disabled={loading} className="gap-2">
              <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
              <span className="hidden sm:inline">{tr("تحديث", "Refresh")}</span>
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void switchPlatformAccount()} className="gap-2">
              <LogOut className="size-4" />
              <span>{tr("تسجيل الخروج", "Sign out")}</span>
            </Button>
          </div>
        </header>

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/20 bg-gradient-to-r from-amber-500/10 via-card to-card p-4">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-amber-500/15 p-2.5 text-amber-500"><Globe2 className="size-5" /></div>
            <div>
              <p className="text-sm font-semibold">{tr("إدارة مركزية مستقلة", "Independent platform administration")}</p>
              <p className="text-xs text-muted-foreground">{tr("صلاحيات المالك منفصلة عن صلاحيات أصحاب الكافيهات.", "Platform-owner permissions are separate from cafe-owner permissions.")}</p>
            </div>
          </div>
          <Badge variant="outline" className="border-amber-500/40 text-amber-600 dark:text-amber-400">
            <ShieldCheck className="me-1 size-3" /> {tr("دخول إداري موثق", "Verified admin session")}
          </Badge>
        </div>

        <nav className="mb-6 flex gap-2 overflow-x-auto rounded-2xl border bg-card/70 p-2">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button key={item.id} type="button" onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${active ? "bg-amber-500 text-black shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                <Icon className="size-4" /> {ar ? item.label : item.en}
              </button>
            );
          })}
        </nav>

        {errorMessage && (
          <div role="alert" className="mb-5 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
            {errorMessage}
          </div>
        )}
        {successMessage && (
          <div role="status" className="mb-5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm text-emerald-700 dark:text-emerald-300">
            {successMessage}
          </div>
        )}

        {tab === "overview" && (
          <div className="space-y-6">
            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric title={tr("إجمالي الكافيهات", "Total cafes")} value={numberLabel(metrics.total, locale)} hint={tr("كل الحسابات المسجلة", "All registered tenants")} icon={<Store />} />
              <Metric title={tr("الكافيهات النشطة", "Active cafes")} value={numberLabel(metrics.active, locale)} hint={tr("حالة الحساب نشط", "Tenant status is active")} icon={<Building2 />} accent />
              {isPlatformAdmin && <>
                <Metric title={tr("فترات تجريبية", "Trial subscriptions")} value={numberLabel(metrics.trial, locale)} hint={tr("اشتراكات تجريبية حاليًا", "Currently in trial")} icon={<CalendarDays />} />
                <Metric title={tr("تحتاج متابعة", "Needs attention")} value={numberLabel(metrics.attention, locale)} hint={tr("متأخرة أو موقوفة أو منتهية", "Past due, suspended or expired")} icon={<Activity />} warning />
              </>}
            </section>

            <section className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
              <Card className="overflow-hidden">
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                  <div><CardTitle>{tr("أحدث الكافيهات", "Recently added cafes")}</CardTitle><CardDescription>{tr("آخر الحسابات التي انضمت للمنصة.", "The latest tenants registered on the platform.")}</CardDescription></div>
                  <Button variant="ghost" size="sm" onClick={() => setTab("cafes")}>{tr("عرض الكل", "View all")} <ChevronLeft className="ms-1 size-4" /></Button>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {loading ? <LoadingLine text={tr("جارٍ تحميل الكافيهات...", "Loading cafes...")} /> : tenants.slice(0, 6).map((tenant) => (
                      <button key={tenant.id} type="button" onClick={() => { setSelectedTenant(tenant); setTab("cafes"); }}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-start transition-colors hover:bg-muted/60">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground"><Store className="size-4" /></div>
                          <div className="min-w-0"><p className="truncate text-sm font-semibold">{tenant.name}</p><p className="truncate text-xs text-muted-foreground">{tenant.city || tr("مدينة غير محددة", "City not set")} · {dateLabel(tenant.created_at, locale)}</p></div>
                        </div>
                        <Badge variant={statusTone(tenant.effective_status ?? tenant.status)}>{statusText(tenant.effective_status ?? tenant.status, ar)}</Badge>
                      </button>
                    ))}
                    {!loading && tenants.length === 0 && <Empty text={tr("لا توجد كافيهات مسجلة بعد.", "No cafes registered yet.")} />}
                  </div>
                </CardContent>
              </Card>

              <div className="space-y-4">
                {isPlatformAdmin && <Card>
                  <CardHeader><CardTitle>{tr("ملخص الاشتراكات", "Subscription snapshot")}</CardTitle><CardDescription>{tr("توزيع الحالات المسجلة حاليًا.", "Current subscription status distribution.")}</CardDescription></CardHeader>
                  <CardContent className="space-y-4">
                    {(["active", "trialing", "past_due", "suspended", "expired"] as const).map((status) => {
                      const count = subscriptions.filter((item) => item.status === status).length;
                      const percent = subscriptions.length ? Math.round(count / subscriptions.length * 100) : 0;
                      return <div key={status} className="space-y-1.5">
                        <div className="flex items-center justify-between text-sm"><span>{statusText(status, ar)}</span><span className="tabular-nums text-muted-foreground">{numberLabel(count, locale)}</span></div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-amber-500" style={{ width: `${percent}%` }} /></div>
                      </div>;
                    })}
                    {!subscriptions.length && <Empty text={tr("لا توجد بيانات اشتراكات.", "No subscription data.")} />}
                  </CardContent>
                </Card>}
                <Card>
                  <CardContent className="flex items-center gap-4 p-5">
                    <div className="rounded-xl bg-emerald-500/10 p-3 text-emerald-500"><ArrowUpRight className="size-5" /></div>
                    <div><p className="text-xs text-muted-foreground">{tr("كافيهات انضمت هذا الشهر", "New cafes this month")}</p><p className="mt-1 text-2xl font-bold tabular-nums">{numberLabel(newTenants, locale)}</p></div>
                  </CardContent>
                </Card>
              </div>
            </section>

            {isPlatformAdmin && expiring.length > 0 && (
              <section className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{tr("اشتراكات هتنتهي خلال ٧ أيام", "Subscriptions ending within 7 days")}</p>
                    <p className="text-xs text-muted-foreground">{tr("فيه تنبيه على تليجرام قبل الانتهاء بيوم، والكافيه بيقف لوحده بعد تاريخ الانتهاء.", "A Telegram notice goes out a day before each one ends, and the cafe stops on its own after the end date.")}</p>
                  </div>
                  <Badge variant="outline">{numberLabel(expiring.length, locale)}</Badge>
                </div>
                <div className="space-y-2">
                  {expiring.map((row) => (
                    <button key={row.tenant_id} type="button" onClick={() => { const found = tenants.find((tenant) => tenant.id === row.tenant_id); if (found) { setSelectedTenant(found); setTab("cafes"); } }}
                      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border bg-background p-3 text-start hover:bg-muted/60">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{row.name}</p>
                        <p className="text-xs text-muted-foreground">{row.is_trial ? tr("فترة تجريبية", "Trial") : tr("اشتراك مدفوع", "Paid subscription")} · {row.plan_name ?? "—"} · {row.phone ?? "—"}</p>
                      </div>
                      <div className="text-end">
                        <p className="text-xs text-muted-foreground">{tr("ينتهي", "Ends")} {dateLabel(row.ends_at, locale)}</p>
                        <Badge variant={row.days_left <= 1 ? "destructive" : "secondary"}>{row.days_left <= 0 ? tr("بينتهي النهاردة", "Ends today") : tr(`باقي ${row.days_left} يوم`, `${row.days_left} days left`)}</Badge>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="grid gap-4 lg:grid-cols-3">
              {isPlatformAdmin && <>
                <InfoTile icon={<Wallet />} title={tr("الباقات المتاحة", "Available plans")} value={numberLabel(metrics.plans, locale)} note={tr("باقات مفعلة للبيع", "Plans enabled for sale")} />
              </>}
              <InfoTile icon={<Activity />} title={tr("أحداث الإدارة", "Admin events")} value={numberLabel(activity.length, locale)} note={tr("آخر الأحداث العامة المسجلة", "Latest platform-level audit events")} />
            </section>
          </div>
        )}

        {tab === "cafes" && (
          <div className="space-y-4">
            <section className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-xl font-bold">{tr("إدارة الكافيهات", "Cafe management")}</h2><p className="mt-1 text-sm text-muted-foreground">{tr("بحث ومراجعة حسابات جميع الكافيهات المسجلة.", "Search and review all registered cafe accounts.")}</p></div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{numberLabel(directoryTotal, locale)} {tr("نتيجة", "results")}</Badge>
                {isPlatformAdmin && <Button size="sm" onClick={() => { setCreateDraft({ name: "", ownerName: "", ownerEmail: "", ownerPhone: "", planId: plans.find((plan) => plan.is_active)?.id ?? plans[0]?.id ?? "", trialDays: "14", reason: "" }); setCreatedCafe(null); setSuccessMessage(""); setErrorMessage(""); }} disabled={!!createDraft}><Plus className="me-1 size-4" />{tr("إنشاء كافيه", "Create cafe")}</Button>}
                <Button size="sm" variant="outline" onClick={exportTenantsCsv} disabled={!directoryTenants.length}>{tr("تصدير CSV", "Export CSV")}</Button>
              </div>
            </section>

            {createdCafe && (
              <Card className="border-emerald-500/40 bg-emerald-500/5">
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div>
                    <CardTitle>{tr("حساب صاحب الكافيه جاهز", "The owner's account is ready")}</CardTitle>
                    <CardDescription>{tr("دي كلمة المرور المؤقتة وهتظهر مرة واحدة بس. ابعت البيانات دي لصاحب الكافيه يدخل بيها من صفحة الدخول.", "This temporary password is shown once. Send these details to the owner so they can sign in from the login page.")}</CardDescription>
                  </div>
                  <Button size="icon" variant="ghost" onClick={() => setCreatedCafe(null)} aria-label={tr("إغلاق", "Close")}><X className="size-4" /></Button>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border bg-background p-3"><p className="text-xs text-muted-foreground">{tr("الكافيه", "Cafe")}</p><p className="font-semibold">{createdCafe.name}</p></div>
                    <div className="rounded-lg border bg-background p-3"><p className="text-xs text-muted-foreground">{tr("البريد الإلكتروني للدخول", "Login email")}</p><p className="font-semibold" dir="ltr">{createdCafe.email}</p></div>
                    <div className="rounded-lg border bg-background p-3"><p className="text-xs text-muted-foreground">{tr("كلمة المرور المؤقتة", "Temporary password")}</p><p className="font-mono text-lg font-semibold" dir="ltr">{createdCafe.password}</p></div>
                    <div className="rounded-lg border bg-background p-3"><p className="text-xs text-muted-foreground">{tr("التجربة تنتهي", "Trial ends")}</p><p className="font-semibold">{dateLabel(createdCafe.trialEnd, locale)}</p></div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(`${createdCafe.email} / ${createdCafe.password}`); }}>{tr("نسخ البيانات", "Copy details")}</Button>
                  <p className="text-xs text-muted-foreground">{tr("لو الكلمة ضاعت، افتح الكافيه من القايمة واستخدم «تغيير كلمة المرور» على حساب المالك.", "If it is lost, open the cafe from the list and use Reset password on the owner account.")}</p>
                </CardContent>
              </Card>
            )}

            {createDraft && (
              <Card className="border-amber-500/40">
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div>
                    <CardTitle>{tr("إنشاء كافيه جديد", "Create a new cafe")}</CardTitle>
                    <CardDescription>{tr("بينشئ الكافيه وفرعه الرئيسي وحساب صاحبه وباقة تجريبية في خطوة واحدة.", "Creates the cafe, its main branch, the owner's account and a trial subscription in one step.")}</CardDescription>
                  </div>
                  <Button size="icon" variant="ghost" onClick={() => setCreateDraft(null)} aria-label={tr("إغلاق", "Close")}><X className="size-4" /></Button>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="space-y-1 text-sm">{tr("اسم الكافيه", "Cafe name")}<Input value={createDraft.name} onChange={(event) => setCreateDraft({ ...createDraft, name: event.target.value })} /></label>
                  <label className="space-y-1 text-sm">{tr("اسم صاحب الكافيه", "Owner name")}<Input value={createDraft.ownerName} onChange={(event) => setCreateDraft({ ...createDraft, ownerName: event.target.value })} /></label>
                  <label className="space-y-1 text-sm">{tr("بريد صاحب الكافيه (للدخول)", "Owner email (for sign-in)")}<Input dir="ltr" type="email" value={createDraft.ownerEmail} onChange={(event) => setCreateDraft({ ...createDraft, ownerEmail: event.target.value })} placeholder="owner@example.com" /></label>
                  <label className="space-y-1 text-sm">{tr("موبايل صاحب الكافيه", "Owner mobile")}<Input dir="ltr" value={createDraft.ownerPhone} onChange={(event) => setCreateDraft({ ...createDraft, ownerPhone: event.target.value })} placeholder="01012345678" /></label>
                  <label className="space-y-1 text-sm">{tr("الباقة", "Plan")}<select value={createDraft.planId} onChange={(event) => setCreateDraft({ ...createDraft, planId: event.target.value })} className="h-10 w-full rounded-md border bg-background px-3">{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name_ar} · {moneyLabel(Number(plan.price_egp), locale)}</option>)}</select></label>
                  <label className="space-y-1 text-sm">{tr("مدة التجربة بالأيام", "Trial length in days")}<input type="number" min="1" max="365" value={createDraft.trialDays} onChange={(event) => setCreateDraft({ ...createDraft, trialDays: event.target.value })} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                  <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("سبب إنشاء الكافيه (إلزامي)", "Reason for creating the cafe (required)")}<Input value={createDraft.reason} onChange={(event) => setCreateDraft({ ...createDraft, reason: event.target.value })} placeholder={tr("مثال: كافيه جاي من فيسبوك واتفقنا على التجربة", "Example: cafe came from Facebook, agreed on a trial")} /></label>
                  <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3">
                    <Button onClick={() => void createCafe()} disabled={saving || createDraft.reason.trim().length < 5}><Plus className="me-2 size-4" />{saving ? tr("جارٍ الإنشاء...", "Creating...") : tr("إنشاء الكافيه والحساب", "Create cafe and account")}</Button>
                    <Button variant="outline" onClick={() => setCreateDraft(null)}>{tr("إلغاء", "Cancel")}</Button>
                    <p className="w-full text-xs text-muted-foreground">{tr("كلمة المرور بتتولد تلقائيًا وتظهر مرة واحدة بعد الإنشاء. الكافيه بيبدأ تجربة على الباقة المختارة، وبيقف لوحده بعد انتهائها.", "The password is generated automatically and shown once after creation. The cafe starts on a trial of the chosen plan and stops on its own when it ends.")}</p>
                  </div>
                </CardContent>
              </Card>
            )}
            <Card>
              <CardContent className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row">
                  <div className="relative min-w-0 flex-1"><Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("ابحث بالاسم أو الهاتف أو المدينة...", "Search name, phone or city...")} className="ps-9" /></div>
                  {isPlatformAdmin && (
                    <Button size="sm" variant={idleOnly ? "default" : "outline"} onClick={() => setIdleOnly((current) => !current)}>
                      {tr("متوقف عن الاستخدام", "Not using it")}
                    </Button>
                  )}
                  <div className="flex items-center gap-2"><Filter className="size-4 text-muted-foreground" /><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="all">{tr("كل الحالات", "All statuses")}</option><option value="active">{statusText("active", ar)}</option><option value="trial">{statusText("trial", ar)}</option><option value="expired">{statusText("expired", ar)}</option><option value="suspended">{statusText("suspended", ar)}</option><option value="cancelled">{statusText("cancelled", ar)}</option>{isPlatformAdmin && <option value="archived">{statusText("archived", ar)}</option>}</select></div>
                </div>
              </CardContent>
            </Card>
            {selectedTenant && (
              <Card className="border-amber-500/30">
                <CardHeader className="flex flex-row items-start justify-between">
                  <div><CardTitle>{selectedTenant.name}</CardTitle><CardDescription>{tr("ملف الكافيه", "Cafe profile")} · {selectedTenant.id}</CardDescription></div>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedTenant(null)}>{tr("إغلاق", "Close")}</Button>
                </CardHeader>
                {isPlatformAdmin && <CardContent className="border-t space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={selectedTenant.is_archived ? "secondary" : "default"}>{selectedTenant.is_archived ? tr("مؤرشف", "Archived") : tr("نشط في الدليل", "Visible in directory")}</Badge>
                    <Badge variant={statusTone(selectedTenant.effective_status ?? selectedTenant.status)}>{tr("الحالة الفعلية", "Actual state")}: {statusText(selectedTenant.effective_status ?? selectedTenant.status, ar)}</Badge>
                    {selectedTenant.period_end && <span className="text-xs text-muted-foreground">{tr("ينتهي", "Ends")} {dateLabel(selectedTenant.period_end, locale)}</span>}
                    {selectedTenant.is_archived && selectedTenant.archived_at && <span className="text-xs text-muted-foreground">{tr("تاريخ الأرشفة:", "Archived:")} {dateLabel(selectedTenant.archived_at, locale)}</span>}
                    {selectedTenant.is_archived && selectedTenant.archive_reason && <span className="text-xs text-muted-foreground">{tr("السبب:", "Reason:")} {selectedTenant.archive_reason}</span>}
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input value={archiveReason} onChange={e=>setArchiveReason(e.target.value)} placeholder={tr("سبب الأرشفة أو الاستعادة (إلزامي)", "Archive or restore reason (required)")} />
                    {selectedTenant.is_archived
                      ? <Button type="button" variant="outline" onClick={()=>void archiveTenant(false)} disabled={saving || archiveReason.trim().length<5}>{tr("استعادة الكافيه", "Restore cafe")}</Button>
                      : <Button type="button" variant="destructive" onClick={()=>void archiveTenant(true)} disabled={saving || archiveReason.trim().length<5}>{tr("أرشفة الكافيه", "Archive cafe")}</Button>}
                  </div>
                  <p className="text-xs text-muted-foreground">{tr("الأرشفة لا تحذف بيانات المبيعات أو المخزون أو الفواتير؛ ويمكن استعادة الكافيه لاحقًا. كل إجراء يُسجل في سجل الإدارة.", "Archiving does not delete sales, inventory or billing data. The cafe can be restored later. Every action is recorded in the admin audit log.")}</p>
                  {archiveConfirm !== null && (
                    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true">
                      <div className="w-full max-w-md rounded-xl border bg-background p-5 shadow-lg">
                        <h3 className="text-lg font-bold">
                          {archiveConfirm ? tr("أرشفة الكافيه", "Archive cafe") : tr("استعادة الكافيه", "Restore cafe")}
                        </h3>
                        <p className="mt-2 text-sm text-muted-foreground">
                          {archiveConfirm
                            ? tr("سيتم إخفاء الكافيه من التشغيل العادي مع الاحتفاظ بكل بياناته. هل تريد المتابعة؟", "This cafe will be hidden from normal operations while all data is retained. Continue?")
                            : tr("سيتم استعادة الكافيه من الأرشيف. هل تريد المتابعة؟", "Restore this cafe from the archive?")}
                        </p>
                        <p className="mt-2 text-xs text-muted-foreground">{tr("السبب المسجل", "Recorded reason")}: {archiveReason.trim()}</p>
                        <div className="mt-4 flex justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setArchiveConfirm(null)}>{tr("إلغاء", "Cancel")}</Button>
                          <Button size="sm" variant={archiveConfirm ? "destructive" : "default"} onClick={() => void applyArchive()} disabled={saving}>{tr("تأكيد", "Confirm")}</Button>
                        </div>
                      </div>
                    </div>
                  )}
                  {deleteDraft && deleteDraft.tenant.id === selectedTenant.id && (
                    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true">
                      <div className="w-full max-w-lg rounded-xl border border-destructive/40 bg-background p-5 shadow-lg">
                        <h3 className="text-lg font-bold text-destructive">{tr("حذف نهائي", "Delete permanently")}: {deleteDraft.tenant.name}</h3>
                        <p className="mt-2 text-sm text-muted-foreground">{tr("الحذف بيمسح الكافيه وكل بياناته: المبيعات والمخزون والفواتير وسجل الاشتراكات وحسابات الدخول اللي بتخصه. مفيش رجوع ومفيش استعادة. لو عايز توقفه بس، اقفل الرسالة واستخدم الأرشفة.", "This removes the cafe and every row of its data: sales, stock, invoices, subscription history and the login accounts that belong to it. There is no undo and no restore. If you only want to stop it, close this and use archive instead.")}</p>
                        <div className="mt-3 space-y-2 text-sm">
                          <label className="block space-y-1">{tr("اكتب اسم الكافيه لتأكيد الحذف", "Type the cafe name to confirm")}<Input value={deleteDraft.confirmName} onChange={(event) => setDeleteDraft({ ...deleteDraft, confirmName: event.target.value })} placeholder={deleteDraft.tenant.name} /></label>
                          <label className="block space-y-1">{tr("سبب الحذف (إلزامي)", "Reason for deletion (required)")}<Input value={deleteDraft.reason} onChange={(event) => setDeleteDraft({ ...deleteDraft, reason: event.target.value })} placeholder={tr("مثال: حساب تجريبي انتهى", "Example: test account no longer needed")} /></label>
                          <p className="text-xs text-muted-foreground">{tr("لو الكافيه عليه فواتير مدفوعة وهو لسه شغال، الحذف هيترفض. أوقفه أو أرشفه الأول.", "A running cafe that still has paid invoices will be refused. Stop or archive it first.")}</p>
                        </div>
                        <div className="mt-4 flex justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setDeleteDraft(null)} disabled={saving}>{tr("إلغاء", "Cancel")}</Button>
                          <Button size="sm" variant="destructive" onClick={() => void deleteTenant()} disabled={saving || deleteDraft.reason.trim().length < 5 || deleteDraft.confirmName.trim().toLowerCase() !== deleteDraft.tenant.name.trim().toLowerCase()}>{saving ? tr("جارٍ الحذف...", "Deleting...") : tr("حذف نهائي", "Delete permanently")}</Button>
                        </div>
                      </div>
                    </div>
                  )}
                </CardContent>}
                {isPlatformAdmin && (
                  <CardContent className="border-t">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-destructive">{tr("حذف الكافيه نهائيًا", "Delete this cafe permanently")}</div>
                        <p className="text-xs text-muted-foreground">{tr("بيمسح الكافيه وكل صفوفه وحسابات الدخول اللي بتخصه، ومفيش رجوع. لو عايز توقفه بس استخدم الأرشفة فوق. كافيه لسه شغال وعليه فواتير مدفوعة، الحذف هيترفض.", "Removes the cafe, every row of its data and its login accounts. No undo. Use archive above if you only want to stop it. A running cafe with paid invoices is refused.")}</p>
                      </div>
                      <Button type="button" size="sm" variant="destructive" onClick={() => { setDeleteDraft({ tenant: selectedTenant, confirmName: "", reason: "" }); setErrorMessage(""); setSuccessMessage(""); }}>{tr("حذف نهائي", "Delete permanently")}</Button>
                    </div>
                  </CardContent>
                )}
                <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Detail label={tr("الهاتف", "Phone")} value={selectedTenant.phone || "—"} />                  <Detail label={tr("المدينة", "City")} value={selectedTenant.city || "—"} />
                  <Detail label={tr("تاريخ التسجيل", "Registered")} value={dateLabel(selectedTenant.created_at, locale)} />
                  <Detail label={tr("الحالة", "Status")} value={statusText(selectedTenant.status, ar)} />
                  {isPlatformAdmin && <>
                  <Detail label={tr("عدد الفروع", "Branches")} value={numberLabel(tenantBranches.length, locale) + " · " + numberLabel(tenantBranches.filter((branch) => branch.is_active).length, locale) + " " + tr("نشط", "active")} />
                  <Detail label={tr("عدد المستخدمين", "Staff accounts")} value={numberLabel(tenantMembers.length, locale)} />
                  <Detail label={tr("الباقة الحالية", "Current plan")} value={selectedTenant.latest_subscription?.plan_name ?? latestByTenant.get(selectedTenant.id)?.plan?.name_ar ?? "—"} />
                  <Detail label={tr("حالة الاشتراك", "Subscription status")} value={statusText(selectedTenant.latest_subscription?.status ?? latestByTenant.get(selectedTenant.id)?.status ?? "—", ar)} />
                  <Detail label={tr("أول سجل اشتراك", "First subscription record")} value={dateLabel(selectedTenant.first_subscription_at ?? [...subscriptions].filter(s => s.tenant_id === selectedTenant.id).sort((a,b) => a.created_at.localeCompare(b.created_at))[0]?.created_at, locale)} />
                  <Detail label={tr("المدة منذ أول سجل", "Time since first record")} value={(() => { const firstAt = selectedTenant.first_subscription_at ?? [...subscriptions].filter(s => s.tenant_id === selectedTenant.id).sort((a,b) => a.created_at.localeCompare(b.created_at))[0]?.created_at; const days = firstAt ? daysBetween(firstAt) : null; return days === null ? "—" : tr(`${days} يوم`, `${days} days`); })()} />
                  <Detail label={tr("تاريخ بداية الفترة الحالية", "Current period start")} value={dateLabel(selectedTenant.latest_subscription?.current_period_start ?? latestByTenant.get(selectedTenant.id)?.current_period_start, locale)} />
                  <Detail label={tr("تاريخ نهاية الفترة الحالية", "Current period end")} value={dateLabel(selectedTenant.latest_subscription?.current_period_end ?? selectedTenant.latest_subscription?.trial_ends_at ?? latestByTenant.get(selectedTenant.id)?.current_period_end ?? latestByTenant.get(selectedTenant.id)?.trial_ends_at, locale)} />
                  {selectedTenant.admin_suspension_reason && <Detail label={tr("سبب الإيقاف الإداري", "Administrative suspension reason")} value={selectedTenant.admin_suspension_reason} />}
                  </>}
                </CardContent>
                {isPlatformAdmin && (
                  <CardContent className="border-t">
                    <TenantUsage ar={ar} locale={locale} money={(value) => moneyLabel(value, locale)} tenantId={selectedTenant.id} />
                  </CardContent>
                )}
                {isPlatformAdmin && (
                <CardContent className="border-t space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{tr("السجل الزمني للاشتراك", "Subscription timeline")}</div>
                      <p className="text-xs text-muted-foreground">{tr("آخر 100 تغيير مسجل على اشتراكات هذا الكافيه.", "The latest 100 recorded subscription events for this cafe.")}</p>
                    </div>
                    <Badge variant="outline">{subscriptionHistory.length}</Badge>
                  </div>
                  {subscriptionHistoryLoading ? <LoadingLine text={tr("جارٍ تحميل سجل الاشتراك...", "Loading subscription history...")} /> : subscriptionHistory.length === 0 ? <Empty text={tr("لا يوجد سجل اشتراكات مسجل حتى الآن.", "No subscription history has been recorded yet.")} /> : (
                    <div className="space-y-2">
                      {subscriptionHistory.map((entry) => (
                        <div key={entry.id} className="rounded-lg border p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{auditActionLabel({ event: entry.event, action: entry.event } as unknown as AuditEntry, ar)}</span>
                            <time className="text-xs text-muted-foreground">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.created_at))}</time>
                          </div>
                          <div className="mt-1 text-sm text-muted-foreground">
                            {tr("الحالة:", "Status:")} {entry.from_status ? statusText(entry.from_status, ar) : "—"} ← {entry.to_status ? statusText(entry.to_status, ar) : "—"}
                            {entry.plan?.name_ar ? " · " + tr("الباقة:", "Plan:") + " " + entry.plan.name_ar : ""}
                          </div>
                          {entry.note && <p className="mt-2 text-xs">{tr("السبب:", "Reason:")} {entry.note}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                  {subscriptionPeriodAudit.length > 0 && (
                    <div className="space-y-2 border-t pt-3">
                      <div className="font-medium">{tr("تاريخ الفترات قبل وبعد التعديل", "Subscription periods before and after each change")}</div>
                      {subscriptionPeriodAudit.map((entry) => {
                        const before = entry.details?.before?.subscription;
                        const after = entry.details?.after;
                        return (
                          <div key={entry.id} className="rounded-lg border p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-sm font-medium">{entry.summary || tr("تعديل فترة الاشتراك", "Subscription period update")}</span>
                              <time className="text-xs text-muted-foreground">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.created_at))}</time>
                            </div>
                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                              <div className="rounded-md bg-muted/50 p-2 text-xs">
                                <div className="mb-1 text-muted-foreground">{tr("قبل التعديل", "Before")}</div>
                                {dateLabel(before?.current_period_start, locale)} — {dateLabel(before?.current_period_end, locale)}
                              </div>
                              <div className="rounded-md bg-muted/50 p-2 text-xs">
                                <div className="mb-1 text-muted-foreground">{tr("بعد التعديل", "After")}</div>
                                {dateLabel(after?.period_start, locale)} — {dateLabel(after?.period_end ?? after?.trial_ends_at, locale)}
                              </div>
                            </div>
                            {entry.details?.reason && <p className="mt-2 text-xs">{tr("السبب:", "Reason:")} {entry.details.reason}</p>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
                )}
                {isPlatformAdmin && (
                <CardContent className="border-t space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div><div className="font-semibold">{tr("تعديل بيانات الكافيه", "Edit cafe profile")}</div><p className="text-xs text-muted-foreground">{tr("بيانات النشاط والعملة والضريبة وإعدادات التكلفة.", "Business details, currency, VAT and cost settings.")}</p></div>
                    <Button size="sm" variant="outline" onClick={()=>setProfileEditing(!profileEditing)} disabled={profileLoading || !profileDraft}><Pencil className="me-1 size-3" />{profileEditing ? tr("إغلاق التعديل", "Close editor") : tr("تعديل البيانات", "Edit profile")}</Button>
                  </div>
                  {profileLoading && <LoadingLine text={tr("جارٍ تحميل بيانات الكافيه...", "Loading cafe profile...")} />}
                  {profileEditing && profileDraft && (
                    <div className="space-y-3 rounded-lg border p-3">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <label className="space-y-1 text-sm">{tr("اسم الكافيه", "Cafe name")}<Input value={profileDraft.name} onChange={e=>setProfileDraft({...profileDraft,name:e.target.value})} /></label>
                        <label className="space-y-1 text-sm">{tr("الهاتف", "Phone")}<Input value={profileDraft.phone} onChange={e=>setProfileDraft({...profileDraft,phone:e.target.value})} /></label>
                        <label className="space-y-1 text-sm">{tr("المدينة", "City")}<Input value={profileDraft.city} onChange={e=>setProfileDraft({...profileDraft,city:e.target.value})} /></label>
                        <label className="space-y-1 text-sm">{tr("العملة", "Currency")}<Input value={profileDraft.currency} maxLength={3} onChange={e=>setProfileDraft({...profileDraft,currency:e.target.value.toUpperCase()})} /></label>
                        <label className="space-y-1 text-sm">{tr("لغة النظام", "System language")}<select value={profileDraft.locale} onChange={e=>setProfileDraft({...profileDraft,locale:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3"><option value="ar">العربية</option><option value="en">English</option></select></label>
                        <label className="space-y-1 text-sm">{tr("المنطقة الزمنية", "Timezone")}<Input value={profileDraft.timezone} onChange={e=>setProfileDraft({...profileDraft,timezone:e.target.value})} /></label>
                        <label className="space-y-1 text-sm">{tr("الهدف المستهدف لتكلفة المواد %", "Target food cost %")}<Input inputMode="decimal" type="number" min="0" max="100" value={profileDraft.targetFoodCostPercent} onChange={e=>setProfileDraft({...profileDraft,targetFoodCostPercent:e.target.value})} /></label>
                        <label className="space-y-1 text-sm">{tr("ضريبة القيمة المضافة %", "VAT %")}<Input inputMode="decimal" type="number" min="0" max="100" value={profileDraft.vatPercent} onChange={e=>setProfileDraft({...profileDraft,vatPercent:e.target.value})} /></label>
                        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={profileDraft.pricesIncludeVat} onChange={e=>setProfileDraft({...profileDraft,pricesIncludeVat:e.target.checked})} />{tr("أسعار البيع تشمل الضريبة", "Selling prices include VAT")}</label>
                      </div>
                      <Input value={profileDraft.reason} onChange={e=>setProfileDraft({...profileDraft,reason:e.target.value})} placeholder={tr("سبب التعديل (مطلوب)", "Reason for change (required)")} />
                      <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={()=>setProfileEditing(false)}>{tr("إلغاء", "Cancel")}</Button><Button size="sm" onClick={()=>void saveTenantProfile()} disabled={saving || !profileDraft.name.trim() || profileDraft.reason.trim().length<5}><Save className="me-1 size-3" />{tr("حفظ بيانات الكافيه", "Save cafe profile")}</Button></div>
                    </div>
                  )}
                </CardContent>
                )}
                <CardContent className="border-t">
                  <div className="mb-2 font-semibold">{tr("جلسة دعم آمنة", "Secure support session")}</div>
                  <p className="mb-3 text-xs text-muted-foreground">{selectedTenant.is_archived ? tr("الكافيه مؤرشف. استعده أولًا قبل بدء جلسة دعم أو إدارة فروع.", "This cafe is archived. Restore it before starting a support session or managing branches.") : tr("تفتح نظام الكافيه الفعلي بصلاحيات تشغيل إدارية محددة المدة. يتم تسجيل السبب وكل العمليات باسم موظف المنصة الذي بدأ الجلسة، دون انتحال هوية صاحب الكافيه.", "Opens the actual cafe system with time-limited operational admin access. The reason and operations are audited under the platform staff identity; no owner impersonation.")}</p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input value={supportReason} onChange={e=>setSupportReason(e.target.value)} placeholder={tr("سبب الدخول للدعم (5 أحرف على الأقل)", "Support reason (at least 5 characters)")} className="min-w-0 flex-1" />
                    <select value={supportDuration} onChange={e=>setSupportDuration(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm"><option value="15">15 {tr("دقيقة", "minutes")}</option><option value="20">20 {tr("دقيقة", "minutes")}</option><option value="30">30 {tr("دقيقة", "minutes")}</option><option value="45">45 {tr("دقيقة", "minutes")}</option><option value="60">60 {tr("دقيقة", "minutes")}</option></select>
                    <Button onClick={()=>void startSupportSession()} disabled={saving || !!selectedTenant.is_archived || supportReason.trim().length < 5}>{tr("فتح نظام الكافيه", "Open cafe system")}</Button>
                    {isPlatformAdmin && <Button type="button" variant="outline" onClick={()=>void startSupportSession("settings")} disabled={saving || !!selectedTenant.is_archived || supportReason.trim().length < 5}>{tr("إدارة الفروع", "Manage branches")}</Button>}
                  </div>
                  {openSupportSession && (
                    <div className="mt-3 rounded-lg border-2 border-destructive/40 bg-destructive/5 p-3 text-sm">
                      <p className="font-bold">{tr("فيه جلسة دعم مفتوحة على", "An open support session is running on")} {openSupportSession.tenantName}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {tr("باقي", "Left")} {Math.max(1, Math.round((new Date(openSupportSession.expiresAt).getTime() - Date.now()) / 60000))} {tr("دقيقة. اقفلها الأول قبل ما تفتح جلسة جديدة.", "minutes. End it before opening a new one.")}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="destructive" disabled={endingSupportSession} onClick={() => void endOpenSupportSessionAndRetry()}>
                          {endingSupportSession ? tr("جارٍ إنهاء الجلسة...", "Ending the session...") : tr("إنهاء الجلسة وفتح جلسة جديدة", "End it and open the new session")}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setOpenSupportSession(null)}>{tr("إغلاق", "Dismiss")}</Button>
                      </div>
                    </div>
                  )}
                </CardContent>
                {isPlatformAdmin && (
                <CardContent className="border-t space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{tr("إدارة المستخدمين والصلاحيات", "Users & permissions")}</div>
                      <p className="text-xs text-muted-foreground">{tr("إدارة عضويات هذا الكافيه دون تغيير هوية المستخدم أو الدخول بدلًا منه.", "Manage this cafe's memberships without impersonating the user.")}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{tenantMembers.length} {tr("مستخدم", "users")}</Badge>
                      <Button size="sm" onClick={()=>{setMemberCreateDraft({phone:"",displayName:"",password:"",role:"cashier",branchId:"",reason:""});setMemberDraft(null);setMemberResetDraft(null);}}><Plus className="me-1 size-3" />{tr("إضافة مستخدم", "Add user")}</Button>
                    </div>
                  </div>
                  {membersLoading ? <LoadingLine text={tr("جارٍ تحميل المستخدمين...", "Loading users...")} /> : tenantMembers.length === 0 ? <Empty text={tr("لا يوجد مستخدمون مرتبطون بهذا الكافيه.", "No users are linked to this cafe.")} /> : (
                    <div className="space-y-2">
                      {tenantMembers.map((member) => (
                        <div key={member.membership_id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                          <div className="min-w-0">
                            <div className="font-medium">{member.display_name || member.phone || member.email || member.user_id}</div>
                            <div className="text-xs text-muted-foreground">{member.phone || member.email || member.user_id} · {MEMBER_ROLE_LABELS[member.role] ?? member.role} · {member.branch_name || tr("كل الفروع", "All branches")}</div>
                            <div className="mt-1 flex flex-wrap gap-2 text-xs">
                              <Badge variant={member.is_active ? "default" : "destructive"}>{member.is_active ? tr("نشط", "Active") : tr("معطل", "Disabled")}</Badge>
                              <span className="text-muted-foreground">{tr("آخر دخول", "Last sign-in")}: {dateLabel(member.last_sign_in_at, locale)}</span>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="outline" onClick={() => {openMemberEditor(member);setMemberResetDraft(null);setMemberCreateDraft(null);}}><Pencil className="me-1 size-3" />{tr("تعديل الصلاحيات", "Edit permissions")}</Button>
                            <Button size="sm" variant="outline" onClick={() => {setMemberResetDraft({userId:member.user_id,displayName:member.display_name || member.phone || member.email || member.user_id,password:"",reason:""});setMemberDraft(null);setMemberCreateDraft(null);}}>{tr("تغيير كلمة المرور", "Reset password")}</Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {memberCreateDraft && (
                    <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                      <div className="font-semibold">{tr("إنشاء حساب أو ربط مستخدم موجود", "Create account or link existing user")}</div>
                      <p className="text-xs text-muted-foreground">{tr("استخدم رقم الموبايل المصري كاسم دخول. لو الرقم مرتبط بحساب موظف سابق، سيتم ربطه بالكافيه الحالي دون إنشاء حساب مكرر.", "Use an Egyptian mobile number as the login. If it already belongs to a staff account, that account will be linked instead of duplicated.")}</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="space-y-1 text-sm">{tr("اسم الموظف", "Staff name")}<Input value={memberCreateDraft.displayName} onChange={e=>setMemberCreateDraft({...memberCreateDraft,displayName:e.target.value})} placeholder={tr("الاسم الكامل","Full name")} /></label>
                        <label className="space-y-1 text-sm">{tr("رقم الموبايل", "Mobile number")}<Input dir="ltr" value={memberCreateDraft.phone} onChange={e=>setMemberCreateDraft({...memberCreateDraft,phone:e.target.value})} placeholder="01012345678" /></label>
                        <label className="space-y-1 text-sm">{tr("كلمة المرور الأولية", "Initial password")}<Input type="password" value={memberCreateDraft.password} onChange={e=>setMemberCreateDraft({...memberCreateDraft,password:e.target.value})} placeholder={tr("8 أحرف على الأقل للحساب الجديد","At least 8 characters for a new account")} /></label>
                        <label className="space-y-1 text-sm">{tr("الدور", "Role")}
                          <select value={memberCreateDraft.role} onChange={e=>setMemberCreateDraft({...memberCreateDraft,role:e.target.value as TenantMember["role"]})} className="h-10 w-full rounded-md border bg-background px-3">
                            <option value="owner">Owner</option><option value="manager">Manager</option><option value="cashier">Cashier</option><option value="barista">Barista</option><option value="captain">كابتن</option><option value="shisha">Shisha worker</option><option value="inventory_manager">Inventory manager</option>
                          </select>
                        </label>
                        <label className="space-y-1 text-sm">{tr("الفرع", "Branch")}
                          <select value={memberCreateDraft.branchId} onChange={e=>setMemberCreateDraft({...memberCreateDraft,branchId:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3">
                            <option value="">{tr("كل الفروع", "All branches")}</option>
                            {tenantBranches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}{!branch.is_active ? tr(" (غير نشط)", " (inactive)") : ""}</option>)}
                          </select>
                        </label>
                      </div>
                      <Input value={memberCreateDraft.reason} onChange={e=>setMemberCreateDraft({...memberCreateDraft,reason:e.target.value})} placeholder={tr("سبب الإضافة أو الربط (مطلوب)", "Reason for adding or linking (required)")} />
                      {errorMessage && <p className="text-sm font-bold text-destructive">{errorMessage}</p>}
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={()=>setMemberCreateDraft(null)}>{tr("إلغاء","Cancel")}</Button>
                        <Button size="sm" onClick={()=>void createOrLinkTenantMember()} disabled={saving || memberCreateDraft.reason.trim().length<5 || !memberCreateDraft.phone.trim() || !memberCreateDraft.displayName.trim()}><Plus className="me-1 size-3" />{tr("إنشاء / ربط المستخدم","Create / link user")}</Button>
                      </div>
                    </div>
                  )}
                  {memberResetDraft && (
                    <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                      <div className="font-semibold">{tr("تغيير كلمة مرور", "Reset password")}: {memberResetDraft.displayName}</div>
                      <label className="block space-y-1 text-sm">{tr("كلمة المرور الجديدة", "New password")}<Input type="password" value={memberResetDraft.password} onChange={e=>setMemberResetDraft({...memberResetDraft,password:e.target.value})} placeholder={tr("8 أحرف على الأقل","At least 8 characters")} /></label>
                      <Input value={memberResetDraft.reason} onChange={e=>setMemberResetDraft({...memberResetDraft,reason:e.target.value})} placeholder={tr("سبب تغيير كلمة المرور (مطلوب)","Reason for password reset (required)")} />
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={()=>setMemberResetDraft(null)}>{tr("إلغاء","Cancel")}</Button>
                        <Button size="sm" onClick={()=>void resetTenantMemberPassword()} disabled={saving || memberResetDraft.password.length<8 || memberResetDraft.reason.trim().length<5}><Save className="me-1 size-3" />{tr("تأكيد التغيير","Confirm reset")}</Button>
                      </div>
                    </div>
                  )}
                  {memberDraft && (
                    <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                      <div className="font-medium">{tr("تعديل عضوية المستخدم", "Edit user membership")}: {memberDraft.displayName || memberDraft.email || memberDraft.userId}</div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="space-y-1 text-sm">{tr("الدور", "Role")}
                          <select value={memberDraft.role} onChange={e => setMemberDraft({...memberDraft,role:e.target.value as TenantMember["role"]})} className="h-10 w-full rounded-md border bg-background px-3">
                            <option value="owner">Owner</option><option value="manager">Manager</option><option value="cashier">Cashier</option><option value="barista">Barista</option><option value="captain">كابتن</option><option value="shisha">Shisha worker</option><option value="inventory_manager">Inventory manager</option>
                          </select>
                        </label>
                        <label className="space-y-1 text-sm">{tr("الفرع", "Branch")}
                          <select value={memberDraft.branchId ?? ""} onChange={e=>setMemberDraft({...memberDraft,branchId:e.target.value || null})} className="h-10 w-full rounded-md border bg-background px-3">
                            <option value="">{tr("كل الفروع", "All branches")}</option>
                            {tenantBranches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}{!branch.is_active ? tr(" (غير نشط)", " (inactive)") : ""}</option>)}
                          </select>
                        </label>
                        <label className="flex items-center gap-2 pt-6 text-sm">
                          <input type="checkbox" checked={memberDraft.isActive} onChange={e=>setMemberDraft({...memberDraft,isActive:e.target.checked})} />
                          {tr("حساب نشط", "Active membership")}
                        </label>
                      </div>
                      <div>
                        <div className="mb-2 text-sm font-medium">{tr("الوحدات المسموح بها", "Allowed modules")}</div>
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {PLAN_FEATURES.map(([key,label]) => (
                            <label key={key} className="flex items-center gap-2 text-sm">
                              <input type="checkbox" checked={(Array.isArray(memberDraft.modules) ? memberDraft.modules : []).includes(key)} onChange={e=>setMemberDraft({...memberDraft,modules:e.target.checked ? [...(Array.isArray(memberDraft.modules) ? memberDraft.modules : []),key] : (Array.isArray(memberDraft.modules) ? memberDraft.modules : []).filter(item=>item!==key)})} />
                              {tr(label, key.replaceAll("_"," "))}
                            </label>
                          ))}
                        </div>
                      </div>
                      <Input value={memberDraft.reason} onChange={e=>setMemberDraft({...memberDraft,reason:e.target.value})} placeholder={tr("سبب التعديل (مطلوب)", "Reason for change (required)")} />
                      {errorMessage && <p className="text-sm font-bold text-destructive">{errorMessage}</p>}
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={()=>setMemberDraft(null)}>{tr("إلغاء", "Cancel")}</Button>
                        <Button size="sm" onClick={()=>void saveTenantMember()} disabled={saving || memberDraft.reason.trim().length<5}><Save className="me-1 size-3" />{tr("حفظ الصلاحيات", "Save permissions")}</Button>
                      </div>
                    </div>
                  )}
                </CardContent>
                )}
              </Card>
            )}
            <Card>
              <CardContent className="p-0">
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader><TableRow><TableHead>{tr("الكافيه", "Cafe")}</TableHead><TableHead>{tr("المدينة", "City")}</TableHead><TableHead>{tr("الحالة", "Status")}</TableHead><TableHead>{tr("تاريخ التسجيل", "Registered")}</TableHead><TableHead>{tr("آخر نشاط", "Last activity")}</TableHead>{isPlatformAdmin && <TableHead>{tr("الاشتراك", "Subscription")}</TableHead>}<TableHead /></TableRow></TableHeader>
                    <TableBody>
                      {directoryLoading ? <TableRow><TableCell colSpan={isPlatformAdmin ? 7 : 6}><LoadingLine text={tr("جارٍ التحميل...", "Loading...")} /></TableCell></TableRow> : filteredTenants.map((tenant) => {
                        const sub = tenant.latest_subscription ?? latestByTenant.get(tenant.id);
                        return <TableRow key={tenant.id}>
                          <TableCell><div className="font-semibold">{tenant.name}</div><div className="text-xs text-muted-foreground">{tenant.phone || "—"}</div></TableCell>
                          <TableCell>{tenant.city || "—"}</TableCell>
                          <TableCell><Badge variant={statusTone(tenant.effective_status ?? tenant.status)}>{statusText(tenant.effective_status ?? tenant.status, ar)}</Badge></TableCell>
                          <TableCell className="whitespace-nowrap">{dateLabel(tenant.created_at, locale)}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {tenantActivityOf(tenant.id)?.last_activity
                              ? <>{dateLabel(tenantActivityOf(tenant.id)?.last_activity ?? null, locale)}<div className="text-muted-foreground">{tenantActivityOf(tenant.id)?.orders_in_window ?? 0} {tr("أوردر / ٣٠ يوم", "orders / 30d")}</div></>
                              : <Badge variant="destructive">{tr("مفيش أوردر", "No orders")}</Badge>}
                          </TableCell>
                          {isPlatformAdmin && <TableCell><div>{tenant.effective_status === "expired" ? statusText("expired", ar) : sub ? statusText(sub.status, ar) : "—"}</div><div className="text-xs text-muted-foreground">{dateLabel(sub?.current_period_end ?? sub?.trial_ends_at, locale)}</div></TableCell>}
                          <TableCell><Button size="sm" variant="outline" onClick={() => setSelectedTenant(tenant)}>{tr("التفاصيل", "Details")} <ChevronLeft className="ms-1 size-3" /></Button></TableCell>
                        </TableRow>;
                      })}
                      {!directoryLoading && filteredTenants.length === 0 && <TableRow><TableCell colSpan={isPlatformAdmin ? 7 : 6}><Empty text={tr("لا توجد نتائج مطابقة.", "No matching results.")} /></TableCell></TableRow>}
                    </TableBody>
                  </Table>
                </div>
                <div className="space-y-3 p-3 md:hidden">
                  {directoryLoading ? <LoadingLine text={tr("جارٍ التحميل...", "Loading...")} /> : filteredTenants.map((tenant) => {
                    const sub = latestByTenant.get(tenant.id);
                    return <button key={tenant.id} type="button" onClick={() => setSelectedTenant(tenant)} className="w-full rounded-xl border p-3 text-start">
                      <div className="flex items-start justify-between gap-2"><span className="font-semibold">{tenant.name}</span><Badge variant={statusTone(tenant.effective_status ?? tenant.status)}>{statusText(tenant.effective_status ?? tenant.status, ar)}</Badge></div>
                      <p className="mt-1 text-xs text-muted-foreground">{tenant.city || "—"} · {tenant.phone || "—"}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{tr("آخر نشاط", "Last activity")}: {tenantActivityOf(tenant.id)?.last_activity ? dateLabel(tenantActivityOf(tenant.id)?.last_activity ?? null, locale) : tr("مفيش أوردر", "No orders")}</p>
                      {isPlatformAdmin && <p className="mt-2 text-xs">{tr("الاشتراك:", "Subscription:")} {tenant.effective_status === "expired" ? statusText("expired", ar) : sub ? statusText(sub.status, ar) : "—"} · {dateLabel(sub?.current_period_end ?? sub?.trial_ends_at, locale)}</p>}
                    </button>;
                  })}
                  {!directoryLoading && filteredTenants.length === 0 && <Empty text={tr("لا توجد نتائج مطابقة.", "No matching results.")} />}
                </div>
              </CardContent>
            </Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{tr("يعرض 50 كافيه في الصفحة من إجمالي النتائج المطابقة.","Showing 50 cafes per page from all matching results.")}</p>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={directoryPage<=1 || directoryLoading} onClick={()=>void loadTenantDirectory(directoryPage-1)}>{tr("السابق","Previous")}</Button>
                <span className="min-w-20 text-center text-xs tabular-nums">{directoryPage} / {Math.max(1,Math.ceil(directoryTotal/50))}</span>
                <Button size="sm" variant="outline" disabled={directoryPage>=Math.ceil(directoryTotal/50) || directoryLoading} onClick={()=>void loadTenantDirectory(directoryPage+1)}>{tr("التالي","Next")}</Button>
              </div>
            </div>
          </div>
        )}

        {tab === "subscriptions" && (
          <div className="space-y-4">
            {isPlatformAdmin && (
              <PlatformCollections
                ar={ar}
                locale={locale}
                money={(value) => moneyLabel(value, locale)}
                onOpenCafe={(tenantId) => { const found = tenants.find((tenant) => tenant.id === tenantId); if (found) { setSelectedTenant(found); setTab("cafes"); } }}
                onRenew={(tenantId) => {
                  const item = subscriptions.find((sub) => sub.tenant_id === tenantId);
                  if (item) { openSubscriptionEditor(item); window.scrollTo({ top: 0, behavior: "smooth" }); }
                  else openActivation(tenantId);
                }}
              />
            )}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><h2 className="text-xl font-bold">{tr("الاشتراكات والتحكم", "Subscriptions & control")}</h2><p className="mt-1 text-sm text-muted-foreground">{tr("تعديل الباقة والحالة والمدد والتجديد والإيقاف من إجراء واحد موثق.", "Manage plan, status, periods, renewals and suspension through one audited action.")}</p></div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{numberLabel(subscriptionTotal,locale)} {tr("اشتراك", "subscriptions")}</Badge>
                <Button size="sm" variant="outline" onClick={exportSubscriptionsCsv} disabled={!subscriptions.length}>{tr("تصدير CSV", "Export CSV")}</Button>
              </div>
            </div>
            {isPlatformAdmin && (
              <Card className="border-primary/40">
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div>
                    <CardTitle>{tr("تفعيل اشتراك لكافيه", "Activate a cafe subscription")}</CardTitle>
                    <CardDescription>{tr("اختر الكافيه والباقة والمدة، وسجّل المبلغ المدفوع. الاشتراك ينتهي في التاريخ اللي تحدده ويتوقف لوحده بعده.", "Pick the cafe, the plan and the duration, then record what was paid. The subscription ends on the date you set and stops on its own after it.")}</CardDescription>
                  </div>
                  {!activation && <Button size="sm" onClick={() => openActivation()} disabled={!activatableTenants.length}><Plus className="me-2 size-4" />{tr("تفعيل اشتراك", "Activate subscription")}</Button>}
                </CardHeader>
                {activation ? (
                  <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <label className="space-y-1 text-sm">{tr("الكافيه", "Cafe")}<select value={activation.tenantId} onChange={e => setActivation({...activation,tenantId:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3"><option value="">{tr("اختر الكافيه", "Select cafe")}</option>{activatableTenants.map(t=><option key={t.id} value={t.id}>{t.name}{t.phone ? ` · ${t.phone}` : ""}</option>)}</select></label>
                    <label className="space-y-1 text-sm">{tr("الباقة", "Plan")}<select value={activation.planId} onChange={e => { const nextPlan = plans.find(p => p.id === e.target.value); const days = String(nextPlan?.billing_period_days ?? activation.billingPeriodDays); setActivation({...activation,planId:e.target.value,billingPeriodDays:days,periodEnd:periodEndFrom(activation.periodStart || dateInput(new Date().toISOString()), days),amountPaid:activation.customPrice.trim() === "" && nextPlan ? String(nextPlan.price_egp) : activation.amountPaid}); }} className="h-10 w-full rounded-md border bg-background px-3">{plans.map(p=><option key={p.id} value={p.id}>{p.name_ar} · {moneyLabel(Number(p.price_egp),locale)}</option>)}</select></label>
                    <label className="space-y-1 text-sm">{tr("بداية الاشتراك", "Start date")}<input type="date" value={activation.periodStart} onChange={e => setActivation({...activation,periodStart:e.target.value,periodEnd:periodEndFrom(e.target.value, activation.billingPeriodDays) || activation.periodEnd})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("المدة بالأيام", "Duration in days")}<input type="number" min="1" max="3650" value={activation.billingPeriodDays} onChange={e => setActivation({...activation,billingPeriodDays:e.target.value,periodEnd:periodEndFrom(activation.periodStart || dateInput(new Date().toISOString()), e.target.value) || activation.periodEnd})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("ينتهي في", "Ends on")}<input type="date" value={activation.periodEnd} onChange={e => setActivation({...activation,periodEnd:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /><span className="block text-xs text-muted-foreground">{tr("الكافيه يشتغل لحد آخر اليوم ده وبعدها يتوقف لوحده.", "The cafe works through the end of this day, then stops on its own.")}</span></label>
                    <label className="space-y-1 text-sm">{tr("سعر خاص للكافيه (اختياري)", "Cafe-specific price (optional)")}<input type="number" min="0" step="0.01" value={activation.customPrice} onChange={e => setActivation({...activation,customPrice:e.target.value,amountPaid:e.target.value === "" ? activation.amountPaid : e.target.value})} placeholder={tr("اتركه فارغًا لاستخدام سعر الباقة", "Leave blank to use the plan price")} className="h-10 w-full rounded-md border bg-background px-3" /><span className="block text-xs text-muted-foreground">{tr("السعر الخاص يخص هذا الكافيه فقط ولا يغيّر سعر الباقة.", "The override applies to this cafe only and never changes the plan price.")}</span></label>
                    <label className="space-y-1 text-sm">{tr("المبلغ المدفوع (جنيه)", "Amount paid (EGP)")}<input type="number" min="0" step="0.01" value={activation.amountPaid} onChange={e => setActivation({...activation,amountPaid:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /><span className="block text-xs text-muted-foreground">{tr("اتركه فاضي لو المبلغ لسه ما اتحصلش.", "Leave it empty when nothing has been collected yet.")}</span></label>
                    <label className="space-y-1 text-sm">{tr("تاريخ الدفع", "Payment date")}<input type="date" value={activation.paidAt} onChange={e => setActivation({...activation,paidAt:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("طريقة الدفع", "Payment method")}<select value={activation.paymentMethod} onChange={e => setActivation({...activation,paymentMethod:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3"><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="wallet">محفظة</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label>
                    <label className="space-y-1 text-sm">{tr("مرجع الدفع (اختياري)", "Payment reference (optional)")}<input value={activation.reference} onChange={e => setActivation({...activation,reference:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" placeholder={tr("رقم تحويل أو إيصال", "Transfer or receipt number")} /></label>
                    <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("سبب التفعيل (إلزامي)", "Reason for activation (required)")}<textarea value={activation.reason} onChange={e => setActivation({...activation,reason:e.target.value})} rows={2} className="w-full rounded-md border bg-background p-3" placeholder={tr("مثال: اشتراك سنوي مدفوع كاش", "Example: annual plan paid in cash")} /></label>
                    <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3">
                      <Button onClick={() => void saveActivation()} disabled={saving || !activation.tenantId || !activation.planId || !activation.periodEnd || !activation.reason.trim()}><Save className="me-2 size-4" />{saving ? tr("جارٍ التفعيل...", "Activating...") : tr("تفعيل الاشتراك", "Activate subscription")}</Button>
                      <Button variant="outline" onClick={() => setActivation(null)}>{tr("إلغاء", "Cancel")}</Button>
                      <p className="w-full text-xs text-muted-foreground">{tr("التفعيل يسجّل الاشتراك والتحصيل في سجل الإدارة، والكافيه يتوقف تلقائيًا بعد تاريخ الانتهاء.", "Activation records the subscription and the payment in the admin log, and the cafe stops on its own after the end date.")}</p>
                    </div>
                  </CardContent>
                ) : (
                  <CardContent className="space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground">{tr(`كافيهات من غير اشتراك (${activatableTenants.length})`, `Cafes without a subscription (${activatableTenants.length})`)}</p>
                    {activatableTenants.length
                      ? <div className="flex flex-wrap gap-2">{activatableTenants.map(t=><Button key={t.id} size="sm" variant="outline" onClick={() => openActivation(t.id)}><Plus className="me-1 size-3" />{t.name} · {statusText(t.status, ar)}</Button>)}</div>
                      : <p className="text-sm text-muted-foreground">{tr("كل الكافيهات عندها اشتراك مسجل.", "Every cafe already has a subscription on record.")}</p>}
                  </CardContent>
                )}
              </Card>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input value={subscriptionSearch} onChange={e=>setSubscriptionSearch(e.target.value)} placeholder={tr("ابحث باسم الكافيه أو الهاتف أو الباقة...", "Search cafe, phone or plan...")} className="flex-1" />
              <select value={subscriptionStatusFilter} onChange={e=>setSubscriptionStatusFilter(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm"><option value="all">{tr("كل الحالات","All statuses")}</option><option value="trialing">{tr("تجريبي","Trial")}</option><option value="active">{tr("نشط","Active")}</option><option value="past_due">{tr("متأخر","Past due")}</option><option value="paused">{tr("متوقف مؤقتًا","Paused")}</option><option value="suspended">{tr("موقوف","Suspended")}</option><option value="expired">{tr("منتهي","Expired")}</option><option value="cancelled">{tr("ملغي","Cancelled")}</option></select>
            </div>
            {subscriptionDraft && (
              <Card className="border-amber-500/40">
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div><CardTitle>{tr("إدارة اشتراك الكافيه", "Manage cafe subscription")}</CardTitle><CardDescription>{tenants.find(t => t.id === subscriptionDraft.tenantId)?.name ?? subscriptionDraft.tenantId}</CardDescription></div>
                  <Button size="icon" variant="ghost" onClick={() => setSubscriptionDraft(null)} aria-label={tr("إغلاق", "Close")}><X className="size-4" /></Button>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="space-y-1 text-sm">{tr("حالة الكافيه", "Cafe access status")}<select value={subscriptionDraft.tenantStatus} onChange={e => setSubscriptionDraft({...subscriptionDraft,tenantStatus:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3"><option value="trial">تجريبي</option><option value="active">نشط</option><option value="suspended">موقوف إداريًا</option><option value="cancelled">ملغي</option></select></label>
                  <label className="space-y-1 text-sm">{tr("حالة الاشتراك", "Subscription status")}<select value={subscriptionDraft.status} onChange={e => setSubscriptionDraft({...subscriptionDraft,status:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3"><option value="trialing">تجريبي</option><option value="active">نشط</option><option value="past_due">متأخر</option><option value="paused">متوقف مؤقتًا</option><option value="suspended">موقوف</option><option value="expired">منتهي</option><option value="cancelled">ملغي</option></select></label>
                  <label className="space-y-1 text-sm">{tr("الباقة", "Plan")}<select value={subscriptionDraft.planId} onChange={e => { const nextPlan = plans.find(p => p.id === e.target.value); const days = String(nextPlan?.billing_period_days ?? subscriptionDraft.billingPeriodDays); setSubscriptionDraft({...subscriptionDraft,planId:e.target.value,billingPeriodDays:days,periodEnd:periodEndFrom(subscriptionDraft.periodStart || dateInput(new Date().toISOString()), days)}); }} className="h-10 w-full rounded-md border bg-background px-3">{plans.map(p=><option key={p.id} value={p.id}>{p.name_ar} · {moneyLabel(Number(p.price_egp),locale)}</option>)}</select></label>
                  <label className="space-y-1 text-sm">{tr("بداية الفترة", "Period start")}<input type="date" value={subscriptionDraft.periodStart} onChange={e => setSubscriptionDraft({...subscriptionDraft,periodStart:e.target.value,periodEnd:periodEndFrom(e.target.value, subscriptionDraft.billingPeriodDays) || subscriptionDraft.periodEnd})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                  <label className="space-y-1 text-sm">{tr("نهاية الفترة", "Period end")}<input type="date" value={subscriptionDraft.periodEnd} onChange={e => setSubscriptionDraft({...subscriptionDraft,periodEnd:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                  <label className="space-y-1 text-sm">{tr("نهاية التجربة", "Trial end")}<input type="date" value={subscriptionDraft.trialEndsAt} onChange={e => setSubscriptionDraft({...subscriptionDraft,trialEndsAt:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                  <label className="space-y-1 text-sm">{tr("مدة الفترة بالأيام", "Period length in days")}<input type="number" min="1" max="3650" value={subscriptionDraft.billingPeriodDays} onChange={e => { const days = e.target.value; setSubscriptionDraft({...subscriptionDraft,billingPeriodDays:days,periodEnd:periodEndFrom(subscriptionDraft.periodStart || dateInput(new Date().toISOString()), days) || subscriptionDraft.periodEnd}); }} className="h-10 w-full rounded-md border bg-background px-3" /><span className="block text-xs text-muted-foreground">{tr("تغيير المدة يحدّث تاريخ الانتهاء تلقائيًا، ويمكنك تعديله يدويًا.", "Changing duration recalculates the end date; you can still override it manually.")}</span></label>
                  <label className="space-y-1 text-sm">{tr("سعر خاص للكافيه (0 لفترة مجانية)", "Cafe-specific price (0 for free period)")}<input type="number" min="0" step="0.01" value={subscriptionDraft.customPrice} onChange={e => setSubscriptionDraft({...subscriptionDraft,customPrice:e.target.value})} placeholder={tr("اتركه فارغًا لاستخدام سعر الباقة", "Leave blank to use plan price")} className="h-10 w-full rounded-md border bg-background px-3" /><span className="block text-xs text-muted-foreground">{tr("السعر الخاص يخص هذا الكافيه فقط ولا يغيّر السعر الأساسي.", "This override applies only to this cafe and never changes the plan price.")}</span></label>
                  <label className="space-y-1 text-sm">{tr("المبلغ المدفوع (جنيه)", "Amount collected (EGP)")}<input type="number" min="0" step="0.01" value={subscriptionDraft.amountPaid} onChange={e => setSubscriptionDraft({...subscriptionDraft,amountPaid:e.target.value})} placeholder={tr("0 لو مفيش تحصيل", "0 when nothing was collected")} className="h-10 w-full rounded-md border bg-background px-3" /><span className="block text-xs text-muted-foreground">{tr("المبلغ ده بيتسجل فاتورة تحصيل في المركز التجاري في نفس الخطوة.", "This amount becomes a billing record in the commercial center in the same step.")}</span></label>
                  <label className="space-y-1 text-sm">{tr("طريقة الدفع", "Payment method")}<select value={subscriptionDraft.paymentMethod} onChange={e => setSubscriptionDraft({...subscriptionDraft,paymentMethod:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3"><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="wallet">محفظة</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label>
                  <label className="space-y-1 text-sm">{tr("مرجع الدفع (اختياري)", "Payment reference (optional)")}<input value={subscriptionDraft.reference} onChange={e => setSubscriptionDraft({...subscriptionDraft,reference:e.target.value})} placeholder={tr("رقم تحويل أو إيصال", "Transfer or receipt number")} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                  <label className="space-y-1 text-sm">{tr("تاريخ التحصيل", "Collected on")}<input type="date" value={subscriptionDraft.paidAt} onChange={e => setSubscriptionDraft({...subscriptionDraft,paidAt:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                  <div className="rounded-xl border bg-muted/30 p-3 text-sm sm:col-span-2 lg:col-span-3">
                    {(() => { const plan = plans.find(p => p.id === subscriptionDraft.planId); const currentSub = subscriptions.find(item => item.tenant_id === subscriptionDraft.tenantId); const samePlan = currentSub?.plan?.id === subscriptionDraft.planId; const base = Number(samePlan ? currentSub?.plan_snapshot?.price_egp ?? plan?.price_egp ?? 0 : plan?.price_egp ?? 0); const effective = subscriptionDraft.customPrice.trim() === "" ? base : Number(subscriptionDraft.customPrice); return <div className="flex flex-wrap items-center justify-between gap-3"><div className="space-y-1"><p>{tr("السعر الأساسي للباقة:", "Plan base price:")} <strong>{moneyLabel(base, locale)}</strong></p><p>{tr("السعر المطبق على الكافيه:", "Effective cafe price:")} <strong>{moneyLabel(Number.isFinite(effective) ? effective : 0, locale)}</strong></p></div><Button type="button" size="sm" variant="outline" disabled={subscriptionDraft.customPrice === ""} onClick={() => setSubscriptionDraft({...subscriptionDraft,customPrice:""})}>{tr("إلغاء الاستثناء واستخدام السعر الأساسي", "Clear override and use base price")}</Button></div>; })()}
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <p className="mb-2 text-xs font-semibold text-muted-foreground">{tr("تجديد سريع من نهاية الفترة الحالية", "Quick renewal from current period end")}</p>
                    <div className="flex flex-wrap gap-2">{[30,60,90,180,300,365,730].map(days=><Button key={days} type="button" size="sm" variant="outline" onClick={() => { const today = dateInput(new Date().toISOString()); const nextStart = subscriptionDraft.periodEnd && subscriptionDraft.periodEnd >= today ? addDays(subscriptionDraft.periodEnd, 1) : today; setSubscriptionDraft({...subscriptionDraft,tenantStatus:"active",status:"active",periodStart:nextStart,periodEnd:periodEndFrom(nextStart, String(days)),billingPeriodDays:String(days),trialEndsAt:"",amountPaid: subscriptionDraft.amountPaid !== "" ? subscriptionDraft.amountPaid : String(Number(subscriptionDraft.customPrice !== "" ? subscriptionDraft.customPrice : (plans.find(p => p.id === subscriptionDraft.planId)?.price_egp ?? 0)))}); }}>{days} {tr("يوم", "days")}</Button>)}</div>
                  </div>
                  <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("سبب التعديل (إلزامي)", "Reason for change (required)")}<textarea value={subscriptionDraft.reason} onChange={e => setSubscriptionDraft({...subscriptionDraft,reason:e.target.value})} rows={2} className="w-full rounded-md border bg-background p-3" placeholder={tr("مثال: تجديد 90 يومًا بناءً على اتفاق العميل", "Example: 90-day renewal per customer agreement")} /></label>
                  <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3">
                    <Button onClick={() => void saveSubscription()} disabled={saving || !subscriptionDraft.reason.trim()}><Save className="me-2 size-4" />{saving ? tr("جارٍ الحفظ...", "Saving...") : tr("حفظ وتطبيق", "Save & apply")}</Button>
                    <Button type="button" variant="outline" onClick={() => void refreshSubscriptionSnapshot()} disabled={saving || !subscriptionDraft.reason.trim() || subscriptionDraft.planId !== (subscriptions.find(item => item.tenant_id === subscriptionDraft.tenantId)?.plan?.id ?? "")}>{tr("تطبيق إعدادات الباقة الحالية على الاشتراك", "Apply current plan settings to subscription")}</Button>
                    <Button variant="outline" onClick={() => setSubscriptionDraft(null)}>{tr("إلغاء", "Cancel")}</Button>
                    <p className="w-full text-xs text-muted-foreground">{tr("تعديل الباقة لا يغيّر إعدادات المشتركين الحاليين تلقائيًا. استخدم الزر الثاني عند رغبتك في تطبيق التغييرات صراحةً؛ مع تسجيل السبب.", "Editing a plan does not automatically change existing subscribers. Use the second action to explicitly apply current settings, with an audited reason.")}</p>
                  </div>
                </CardContent>
              </Card>
            )}
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader><TableRow><TableHead>{tr("الكافيه", "Cafe")}</TableHead><TableHead>{tr("الباقة", "Plan")}</TableHead><TableHead>{tr("الحالة", "Status")}</TableHead><TableHead>{tr("بداية الفترة", "Period start")}</TableHead><TableHead>{tr("نهاية الفترة", "Period end")}</TableHead><TableHead>{tr("منذ إنشاء السجل", "Record age")}</TableHead><TableHead>{tr("الإجراء", "Action")}</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {loading || subscriptionsLoading ? <TableRow><TableCell colSpan={7}><LoadingLine text={tr("جارٍ تحميل الاشتراكات...", "Loading subscriptions...")} /></TableCell></TableRow> : subscriptions.map((item) => {
                        const end = item.current_period_end ?? item.trial_ends_at;
                        const daysLeft = end ? Math.ceil((new Date(end).getTime() - Date.now()) / 86400000) : null;
                        const age = daysBetween(item.created_at);
                        return <TableRow key={item.id}>
                          <TableCell className="font-semibold">{item.tenant?.name ?? "—"}</TableCell>
                          <TableCell>{item.plan?.name_ar ?? "—"}<div className="text-xs text-muted-foreground">{item.plan ? moneyLabel(Number(item.custom_price_egp ?? item.plan_snapshot?.price_egp ?? item.plan.price_egp), locale) + " / " + item.billing_period_days + " " + tr("يوم", "days") : "—"}</div></TableCell>
                          <TableCell><Badge variant={statusTone(item.status)}>{statusText(item.status, ar)}</Badge></TableCell>
                          <TableCell className="whitespace-nowrap">{dateLabel(item.current_period_start ?? item.created_at, locale)}</TableCell>
                          <TableCell className="whitespace-nowrap"><div>{dateLabel(end, locale)}</div><div className={`text-xs ${daysLeft !== null && daysLeft < 8 ? "text-destructive" : "text-muted-foreground"}`}>{daysLeft === null ? "—" : daysLeft < 0 ? tr("منتهي", "Expired") : tr(`متبقي ${daysLeft} يوم`, `${daysLeft} days left`)}</div></TableCell>
                          <TableCell>{age === null ? "—" : tr(`${age} يوم`, `${age} days`)}</TableCell>
                          <TableCell><Button size="sm" variant="outline" onClick={() => openSubscriptionEditor(item)}><Pencil className="me-1 size-3" />{tr("إدارة", "Manage")}</Button></TableCell>
                        </TableRow>;
                      })}
                      {!loading && !subscriptionsLoading && subscriptions.length === 0 && <TableRow><TableCell colSpan={7}><Empty text={tr("لا توجد اشتراكات مطابقة.", "No matching subscriptions.")} /></TableCell></TableRow>}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
            <div className="flex items-center justify-center gap-3">
              <Button size="sm" variant="outline" disabled={subscriptionPage<=1 || subscriptionsLoading} onClick={()=>void loadSubscriptions(subscriptionPage-1)}>{tr("السابق","Previous")}</Button>
              <span className="text-xs tabular-nums">{subscriptionPage} / {Math.max(1,Math.ceil(subscriptionTotal/50))}</span>
              <Button size="sm" variant="outline" disabled={subscriptionPage>=Math.ceil(subscriptionTotal/50) || subscriptionsLoading} onClick={()=>void loadSubscriptions(subscriptionPage+1)}>{tr("التالي","Next")}</Button>
            </div>
          </div>
        )}

        {tab === "plans" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-xl font-bold">{tr("إدارة الباقات والأسعار", "Plans & pricing")}</h2><p className="mt-1 text-sm text-muted-foreground">{tr("أسعار ومدد وحدود وميزات قابلة للتعديل.", "Edit prices, durations, limits and features.")}</p></div>
              <Button onClick={() => openPlanEditor()}><Plus className="me-2 size-4" />{tr("إنشاء باقة", "Create plan")}</Button>
            </div>
            {planDraft && (
              <Card className="border-amber-500/40">
                <CardHeader className="flex flex-row items-start justify-between gap-3"><div><CardTitle>{planDraft.id ? tr("تعديل الباقة", "Edit plan") : tr("باقة جديدة", "New plan")}</CardTitle><CardDescription>{tr("مدة مخصصة حتى 3650 يومًا مع حدود وميزات مستقلة.", "Custom duration up to 3650 days, with independent limits and features.")}</CardDescription></div><Button size="icon" variant="ghost" onClick={() => setPlanDraft(null)}><X className="size-4" /></Button></CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="space-y-1 text-sm">{tr("اسم الباقة", "Plan name")}<input value={planDraft.name_ar} onChange={e=>setPlanDraft({...planDraft,name_ar:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("الكود", "Code")}<input value={planDraft.code} onChange={e=>setPlanDraft({...planDraft,code:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("السعر الأساسي للمدة المحددة (جنيه)", "Base price for this billing period (EGP)")}<input type="number" min="0" step="0.01" value={planDraft.price_egp} onChange={e=>setPlanDraft({...planDraft,price_egp:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /><span className="block text-xs text-muted-foreground">{tr("هذا هو السعر الافتراضي لكل كافيه مشترك في الباقة؛ الاستثناءات تُحدد من إدارة اشتراك الكافيه.", "This is the default price for every cafe on this plan; per-cafe overrides are set in subscription management.")}</span></label>
                    <label className="space-y-1 text-sm">{tr("مدة الباقة بالأيام", "Duration (days)")}<input type="number" min="1" max="3650" value={planDraft.billing_period_days} onChange={e=>setPlanDraft({...planDraft,billing_period_days:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("عدد الفروع (فارغ = بلا حد)", "Branches (blank = unlimited)")}<input type="number" min="1" value={planDraft.max_branches} onChange={e=>setPlanDraft({...planDraft,max_branches:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("عدد المستخدمين", "Users")}<input type="number" min="1" value={planDraft.max_users} onChange={e=>setPlanDraft({...planDraft,max_users:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("عدد المنتجات", "Products")}<input type="number" min="1" value={planDraft.max_products} onChange={e=>setPlanDraft({...planDraft,max_products:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("الطلبات شهريًا", "Orders per month")}<input type="number" min="1" value={planDraft.max_orders_per_month} onChange={e=>setPlanDraft({...planDraft,max_orders_per_month:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("أيام التجربة", "Trial days")}<input type="number" min="0" max="365" value={planDraft.trial_days} onChange={e=>setPlanDraft({...planDraft,trial_days:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("مهلة السماح", "Grace period")}<input type="number" min="0" max="365" value={planDraft.grace_period_days} onChange={e=>setPlanDraft({...planDraft,grace_period_days:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm">{tr("ترتيب العرض", "Display order")}<input type="number" value={planDraft.sort_order} onChange={e=>setPlanDraft({...planDraft,sort_order:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                    <label className="space-y-1 text-sm sm:col-span-2">{tr("وصف الباقة", "Description")}<input value={planDraft.description} onChange={e=>setPlanDraft({...planDraft,description:e.target.value})} className="h-10 w-full rounded-md border bg-background px-3" /></label>
                  </div>
                  <div className="flex flex-wrap gap-4 text-sm">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={planDraft.is_active} onChange={e=>setPlanDraft({...planDraft,is_active:e.target.checked})} />{tr("الباقة مفعلة", "Plan active")}</label>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={planDraft.is_public} onChange={e=>setPlanDraft({...planDraft,is_public:e.target.checked})} />{tr("تظهر في التسجيل", "Show on signup")}</label>
                  </div>
                  <div><p className="mb-2 text-sm font-semibold">{tr("الميزات المتاحة", "Feature switches")}</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{(featureCatalog.length ? featureCatalog.filter((feature) => feature.is_active) : PLAN_FEATURES.map(([key,label]) => ({feature_key:key,label_ar:label}))).map((feature)=><label key={feature.feature_key} className="flex items-center gap-2 rounded-lg border p-3 text-sm"><input type="checkbox" checked={!!planDraft.features[feature.feature_key]} onChange={e=>setPlanDraft({...planDraft,features:{...planDraft.features,[feature.feature_key]:e.target.checked}})} />{ar ? feature.label_ar : feature.feature_key.replaceAll("_"," ")}</label>)}</div></div>
                  <div className="flex flex-wrap gap-2"><Button onClick={() => void savePlan()} disabled={saving || !planDraft.code.trim() || !planDraft.name_ar.trim()}><Save className="me-2 size-4" />{saving ? tr("جارٍ الحفظ...", "Saving...") : tr("حفظ الباقة", "Save plan")}</Button><Button variant="outline" onClick={()=>setPlanDraft(null)}>{tr("إلغاء", "Cancel")}</Button></div>
                </CardContent>
              </Card>
            )}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {plans.map(plan => <Card key={plan.id}><CardHeader className="pb-3"><div className="flex items-start justify-between gap-2"><div><CardTitle>{plan.name_ar}</CardTitle><CardDescription>{plan.code} · {plan.billing_period_days} {tr("يوم", "days")}</CardDescription></div><Badge variant={plan.is_active ? "default" : "secondary"}>{plan.is_active ? tr("نشطة", "Active") : tr("مخفية", "Inactive")}</Badge></div></CardHeader><CardContent className="space-y-3"><p className="text-2xl font-bold tabular-nums">{moneyLabel(Number(plan.price_egp),locale)}</p><div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground"><span>{tr("الفروع", "Branches")}: {plan.max_branches ?? "∞"}</span><span>{tr("المستخدمون", "Users")}: {plan.max_users ?? "∞"}</span><span>{tr("التجربة", "Trial")}: {plan.trial_days}</span><span>{tr("السماح", "Grace")}: {plan.grace_period_days}</span></div><p className="text-xs text-muted-foreground">{(Array.isArray(plan.features) ? plan.features : Object.entries(plan.features ?? {}).filter(([,v])=>v).map(([k])=>k)).join(" · ") || tr("لا توجد ميزات محددة", "No feature flags")}</p><Button variant="outline" className="w-full" onClick={()=>openPlanEditor(plan)}><Pencil className="me-2 size-4" />{tr("تعديل الباقة", "Edit plan")}</Button></CardContent></Card>)}
              {!plans.length && <Empty text={tr("لا توجد باقات بعد.", "No plans yet.")} />}
            </div>
          </div>
        )}

        {tab === "commercial" && (
          <CommercialControlCenter
            ar={ar}
            locale={locale}
            money={(value) => moneyLabel(value, locale)}
            tenants={tenants.map((tenant) => ({ id: tenant.id, name: tenant.name }))}
            plans={plans.map((plan) => ({ id: plan.id, name_ar: plan.name_ar }))}
            onFeaturesChanged={() => void loadDashboard()}
          />
        )}

        {tab === "analytics" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-xl font-bold">{tr("تحليلات المنصة", "Platform analytics")}</h2><p className="mt-1 text-sm text-muted-foreground">{tr("ترتيب الكافيهات بناءً على الطلبات المكتملة والنشاط الفعلي، دون كشف تفاصيل العملاء.", "Rank cafes by completed orders and operational activity without exposing customer details.")}</p></div>
              <div className="flex items-center gap-2">
                <select value={analyticsDays} onChange={e=>setAnalyticsDays(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm"><option value="7">{tr("آخر 7 أيام", "Last 7 days")}</option><option value="30">{tr("آخر 30 يومًا", "Last 30 days")}</option><option value="90">{tr("آخر 90 يومًا", "Last 90 days")}</option><option value="365">{tr("آخر سنة", "Last year")}</option></select>
                <Button variant="outline" size="icon" onClick={()=>void loadAnalytics()} disabled={analyticsLoading} aria-label={tr("تحديث", "Refresh")}><RefreshCw className="size-4" /></Button>
              </div>
            </div>
            {analyticsError && <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{analyticsError}</div>}
            {analyticsLoading && <div className="py-8 text-center text-sm text-muted-foreground">{tr("جارٍ تجميع بيانات المنصة...", "Aggregating platform data...")}</div>}
            {analyticsData && !analyticsLoading && (
              <>
                <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <Metric title={tr("الكافيهات في المقارنة", "Cafes compared")} value={numberLabel(analyticsData.totals.cafes,locale)} hint={tr("باستبعاد الحسابات التجريبية والملغاة", "Demo and cancelled accounts excluded")} icon={<Building2 />} />
                  <Metric title={tr("الطلبات المكتملة", "Completed orders")} value={numberLabel(analyticsData.totals.completed_orders,locale)} hint={tr("خلال الفترة المحددة", "Within selected period")} icon={<CheckCircle2 />} />
                  <Metric title={tr("قيمة الطلبات المكتملة", "Completed order value")} value={moneyLabel(Number(analyticsData.totals.completed_order_value),locale)} hint={tr("إجمالي قيمة الطلبات المكتملة", "Total value of completed orders")} icon={<Wallet />} accent />
                  <Metric title={tr("متوسط قيمة الطلب", "Average order value")} value={moneyLabel(analyticsData.totals.completed_orders ? Number(analyticsData.totals.completed_order_value) / analyticsData.totals.completed_orders : 0,locale)} hint={tr("قيمة الطلبات المكتملة ÷ عددها", "Completed order value divided by count")} icon={<CreditCard />} />
                  <Metric title={tr("إجمالي النشاط", "Total order activity")} value={numberLabel(analyticsData.totals.order_activity,locale)} hint={tr("يشمل كل حالات الطلبات", "Includes all order statuses")} icon={<Activity />} />
                </section>
                <div className="grid gap-3 xl:grid-cols-2">
                  <RankingCard title={tr("الأعلى مبيعًا", "Top sales")} rows={analyticsData.top_sales} metric="sales" locale={locale} empty={tr("لا توجد طلبات مكتملة في الفترة.", "No completed orders in this period.")} />
                  <RankingCard title={tr("الأقل مبيعًا", "Lowest sales")} rows={analyticsData.lowest_sales} metric="sales" locale={locale} empty={tr("لا توجد بيانات.", "No data.")} />
                  <RankingCard title={tr("الأكثر نشاطًا", "Most active")} rows={analyticsData.most_active} metric="orders" locale={locale} empty={tr("لا توجد بيانات.", "No data.")} />
                  <RankingCard title={tr("الأقل نشاطًا", "Least active")} rows={analyticsData.least_active} metric="orders" locale={locale} empty={tr("لا توجد بيانات.", "No data.")} />
                </div>
                <Card>
                  <CardHeader><CardTitle>{tr("توزيع حالات الطلبات", "Order status breakdown")}</CardTitle><CardDescription>{tr("جميع الطلبات المسجلة خلال الفترة المختارة.", "All orders recorded in the selected period.")}</CardDescription></CardHeader>
                  <CardContent className="flex flex-wrap gap-2">
                    {Object.entries(analyticsData.status_breakdown).map(([status,count])=><Badge key={status} variant="secondary">{status}: {numberLabel(Number(count),locale)}</Badge>)}
                    {!Object.keys(analyticsData.status_breakdown).length && <p className="text-sm text-muted-foreground">{tr("لا توجد طلبات في الفترة.", "No orders in this period.")}</p>}
                  </CardContent>
                </Card>
              </>
            )}
            {!analyticsData && !analyticsLoading && !analyticsError && <Empty text={tr("لا توجد بيانات تحليلات بعد.", "No analytics data yet.")} />}
          </div>
        )}



        {tab === "team" && isPlatformAdmin && (
          <div className="space-y-4">
            <div>
              <h2 className="text-xl font-bold">{tr("فريق منصة CAFE OS", "CAFE OS platform team")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{tr("مالك المنصة يحتفظ بكامل الصلاحيات. موظف الدعم بياخد دليل الكافيهات وجلسات دعم مؤقتة وسجل جلساته.", "The platform owner keeps full access. Support staff get the cafe directory, time-limited support sessions and their own audit history.")}</p>
            </div>
            <PlatformTeam
              ar={ar}
              locale={locale}
              staff={platformStaff.map((member) => ({ user_id: member.user_id, email: member.email ?? null, role: member.role, created_at: member.created_at }))}
              loading={platformStaffLoading}
              onChanged={async () => { await loadPlatformStaff(); }}
            />
          </div>
        )}


        {tab === "activity" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><h2 className="text-xl font-bold">{tr("سجل الإدارة الشامل", "Platform-wide audit log")}</h2><p className="mt-1 text-sm text-muted-foreground">{tr("كل العمليات الإدارية والتشغيلية مع اسم الكافيه والمنفذ والتوقيت.", "Platform and operational events with cafe, actor and timestamp.")}</p></div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{numberLabel(auditTotal,locale)} {tr("حدث", "events")}</Badge>
                <Button size="sm" variant="outline" onClick={exportAuditCsv} disabled={!activity.length}>{tr("تصدير CSV", "Export CSV")}</Button>
              </div>
            </div>
            <Input value={auditSearch} onChange={e=>setAuditSearch(e.target.value)} placeholder={tr("ابحث باسم الكافيه أو المنفذ أو نوع العملية...", "Search cafe, actor or action...")} />
            <Card><CardContent className="space-y-0 p-4">
              {loading ? <LoadingLine text={tr("جارٍ تحميل السجل...", "Loading audit log...")} /> : activity.length === 0 ? <Empty text={tr("لا توجد أحداث مطابقة.", "No matching audit events.")} /> : activity.map((entry) => (
                <div key={entry.id} className="flex items-start justify-between gap-3 border-b py-4 last:border-0">
                  <div className="flex min-w-0 items-start gap-3"><div className="rounded-lg bg-muted p-2"><Activity className="size-4 text-amber-500" /></div><div className="min-w-0"><p className="font-medium">{entry.summary || auditActionLabel(entry, ar)}</p><p className="mt-1 text-xs text-muted-foreground">{auditActionLabel(entry, ar)}{entry.entity_type ? " · " + auditEntityLabel(entry.entity_type, ar) : ""} · {entry.tenant_name || tr("إجراء على المنصة", "Platform action")}</p><p className="mt-1 text-xs text-muted-foreground">{entry.actor_email || entry.actor_id || "—"}</p>{entry.details?.reason && <p className="mt-1 text-xs text-muted-foreground">{tr("السبب", "Reason")}: {String(entry.details.reason)}</p>}{entry.details && <details className="mt-2 text-xs"><summary className="cursor-pointer text-amber-600">{tr("تفاصيل التغيير والقيم قبل/بعد", "Change details and before/after values")}</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2">{JSON.stringify(entry.details,null,2)}</pre></details>}</div></div>
                  <time className="shrink-0 text-xs text-muted-foreground">{dateLabel(entry.created_at, locale)}</time>
                </div>
              ))}
              <div className="mt-4 flex items-center justify-center gap-3">
                <Button size="sm" variant="outline" disabled={auditPage<=1} onClick={()=>void loadAuditEvents(auditPage-1)}>{tr("السابق","Previous")}</Button>
                <span className="text-xs tabular-nums">{auditPage} / {Math.max(1,Math.ceil(auditTotal/50))}</span>
                <Button size="sm" variant="outline" disabled={auditPage>=Math.ceil(auditTotal/50)} onClick={()=>void loadAuditEvents(auditPage+1)}>{tr("التالي","Next")}</Button>
              </div>
            </CardContent></Card>
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-muted-foreground">{tr("قاعدة الخصوصية: لا نعرض تفاصيل التعديل لصاحب الكافيه، لكن نحتفظ داخليًا بهوية المسؤول والتوقيت والقيم قبل/بعد لأغراض الأمان والمراجعة.", "Privacy rule: cafe owners do not see admin-change details, but the platform retains the administrator identity, timestamp and before/after values for security and review.")}</div>
          </div>
        )}

        <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-xs text-muted-foreground">
          <span>CAFE OS · {tr("مركز التحكم المركزي", "Platform command center")}</span>
          <span className="flex items-center gap-2"><ShieldCheck className="size-3" /> {tr("جلسة إدارية موثقة", "Authenticated admin session")} · {user.email ?? ""}</span>
        </footer>
      </div>
    </main>
  );
}

function Metric({ title, value, hint, icon, accent, warning }: { title: string; value: string; hint: string; icon: ReactNode; accent?: boolean; warning?: boolean }) {
  return <Card className="relative overflow-hidden"><CardContent className="flex items-start justify-between gap-3 p-4 sm:p-5"><div className="min-w-0"><p className="text-sm text-muted-foreground">{title}</p><p className="mt-2 text-3xl font-bold tabular-nums tracking-tight">{value}</p><p className="mt-1 text-xs text-muted-foreground">{hint}</p></div><div className={`rounded-xl p-3 ${warning ? "bg-destructive/10 text-destructive" : accent ? "bg-emerald-500/10 text-emerald-500" : "bg-amber-500/10 text-amber-500"}`}>{icon}</div></CardContent></Card>;
}
function InfoTile({ icon, title, value, note }: { icon: ReactNode; title: string; value: string; note: string }) {
  return <Card><CardContent className="flex items-center gap-3 p-4"><div className="rounded-xl bg-muted p-3 text-amber-500">{icon}</div><div className="min-w-0"><p className="text-xs text-muted-foreground">{title}</p><p className="text-xl font-bold tabular-nums">{value}</p><p className="text-xs text-muted-foreground">{note}</p></div></CardContent></Card>;
}
function Detail({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-words text-sm font-semibold">{value}</p></div>;
}
function RankingCard({ title, rows, metric, locale, empty }: {
  title: string; rows: CafeAnalyticsRow[]; metric: "sales" | "orders"; locale: string; empty: string;
}) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {rows.map((row,index)=><div key={row.tenant_id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
          <div className="min-w-0"><p className="truncate text-sm font-semibold">{index+1}. {row.name}</p><p className="mt-1 text-xs text-muted-foreground">{row.tenant_status} · {row.last_activity ? dateLabel(row.last_activity,locale) : "—"}</p></div>
          <div className="shrink-0 text-end"><p className="text-sm font-bold tabular-nums">{metric === "sales" ? moneyLabel(Number(row.completed_order_value),locale) : numberLabel(Number(row.activity_count),locale)}</p><p className="text-xs text-muted-foreground">{metric === "sales" ? numberLabel(Number(row.completed_orders),locale)+" "+(locale==="ar-EG"?"طلب مكتمل":"completed")+" · "+(locale==="ar-EG"?"متوسط ":"AOV ")+moneyLabel(row.completed_orders ? Number(row.completed_order_value)/Number(row.completed_orders) : 0,locale) : "orders"}</p></div>
        </div>)}
        {!rows.length && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{empty}</p>}
      </CardContent>
    </Card>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{text}</div>;
}
function LoadingLine({ text }: { text: string }) {
  return <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"><RefreshCw className="size-4 animate-spin" /> {text}</div>;
}
