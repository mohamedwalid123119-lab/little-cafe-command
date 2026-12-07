
import { createFileRoute, getRouteApi, useRouterState } from "@tanstack/react-router";
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ModulePage } from "@/components/module-page";
import { useAppPreferences } from "@/components/app-preferences";
import { q } from "@/lib/queries";
import { canEditInventory, type TenantRole } from "@/lib/permissions";
import { supabase } from "@/integrations/supabase/client";
import { PurchaseInvoicesPanel } from "@/components/inventory/purchase-invoices";

export const Route = createFileRoute("/_authenticated/app/inventory")({
  head: () => ({
    meta: [{ title: "Inventory — CAFE OS" }],
  }),
  component: InventoryHomePage,
});

const authRoute = getRouteApi("/_authenticated");

type IngredientForm = {
  name: string;
  kind: "raw" | "packaging";
  group_name: string;
  purchase_unit: string;
  purchase_quantity: string;
  purchase_price: string;
  reorder_level: string;
  sku: string;
  notes: string;
};

const emptyForm: IngredientForm = {
  name: "",
  kind: "raw",
  group_name: "",
  purchase_unit: "g",
  purchase_quantity: "1",
  purchase_price: "0",
  reorder_level: "",
  sku: "",
  notes: "",
};

const categories = {
  ar: {
    title: "إدارة المخزون",
    description: "مخزن مركزي واحد لكل فروع الكافيه، مع أرصدة وحركات وتكلفة شراء موحدة.",
    add: "إضافة خامة جديدة",
    active: "الخامات النشطة",
    low: "خامات وصلت لحد التنبيه",
    branch: "فرع تسجيل العملية",
    noBranch: "لا يوجد فرع",
    chooseBranch: "اختيار الفرع",
    edit: "تعديل بيانات الخامة",
    close: "إغلاق",
    name: "اسم الخامة",
    kind: "نوع الصنف",
    raw: "خامة / مكون وصفة",
    packaging: "مواد تعبئة وتغليف",
    group: "المجموعة",
    sku: "كود الصنف (اختياري)",
    unit: "وحدة الشراء",
    quantity: "كمية مرجعية لحساب التكلفة",
    price: "قيمة الشراء المرجعية",
    reorder: "حد التنبيه",
    reorderHint: "اتركه فارغًا لإلغاء التنبيه",
    reorderNote: "الحد يُسجل بوحدة الأساس: جرام أو مللي أو قطعة.",
    notes: "ملاحظات",
    optionalNotes: "ملاحظات اختيارية عن الخامة",
    costInfo: "تنبيه مهم: الكمية والسعر هنا مرجع افتراضي للخامة قبل أول فاتورة شراء فقط. بعد أول استلام، تكلفة الشراء الفعلية تصبح المعتمدة للوصفات والأرباح. حفظ الخامة لا ينشئ فاتورة ولا يضيف رصيدًا للمخزون.",
    saving: "جارٍ الحفظ...",
    saveChanges: "حفظ التعديلات",
    addIngredient: "إضافة الخامة",
    movement: "تسجيل حركة مخزون يدوية",
    ingredient: "الخامة",
    chooseIngredient: "اختار الخامة",
    movementType: "نوع الحركة",
    addStock: "إضافة رصيد",
    removeStock: "طلب هالك/تالف (يتطلب موافقة)",
    amount: "الكمية",
    reason: "سبب التسوية (اختياري)",
    currentBalance: "الرصيد الحالي:",
    recordMovement: "تسجيل الحركة",
    balances: "أرصدة الخامات",
    search: "ابحث بالاسم أو المجموعة أو الكود...",
    loading: "جارٍ تحميل المخزون...",
    noResults: "لا توجد خامات مطابقة للبحث.",
    tableIngredient: "الخامة",
    tableKind: "النوع",
    tableGroup: "المجموعة",
    balance: "الرصيد",
    threshold: "حد التنبيه",
    unitCost: "تكلفة وحدة الأساس",
    costMismatch: "تنبيه: تكلفة الشراء الفعلية تختلف عن المرجع بأكثر من 20%.",
    costFromInvoices: "محسوبة من فواتير الشراء المستلمة.",
    referenceIgnored: "الخامة لها فواتير شراء مستلمة، فالتكلفة تأتي من الفواتير وليس من سعر المرجع. تعديل السعر أو الكمية هنا لا يغيّر التكلفة المستخدمة في الريسيبية.",
    status: "الحالة",
    actions: "الإجراءات",
    packagingShort: "تعبئة وتغليف",
    rawShort: "خامة",
    stopped: "موقوفة",
    lowStock: "مخزون منخفض",
    available: "متاح",
    editButton: "تعديل",
    deactivate: "إيقاف",
    activate: "تفعيل",
    noCafe: "لا يوجد كافيه مرتبط بحسابك حتى الآن.",
    noBranchMessage: "لا يوجد فرع مسجل لهذا الكافيه. أضف فرعًا أولًا.",
    nameRequired: "اكتب اسم الخامة.",
    unitRequired: "اختر وحدة الشراء.",
    quantityInvalid: "كمية الشراء يجب أن تكون أكبر من صفر.",
    priceInvalid: "سعر الشراء غير صحيح.",
    reorderInvalid: "حد التنبيه يجب أن يكون صفرًا أو أكبر.",
    saved: "تم حفظ بيانات الخامة بنجاح.",
    saveFailed: "تعذر حفظ بيانات الخامة.",
    statusFailed: "تعذر تغيير حالة الخامة.",
    statusNotChanged: "لم يتم تغيير حالة الخامة.",
    permissionFailed: "لم يتم تعديل الخامة. تحقق من الصلاحيات.",
    addNotConfirmed: "لم يتم تأكيد إضافة الخامة.",
    chooseBoth: "اختار الفرع والخامة أولاً.",
    inactiveMovement: "لا يمكن تسجيل حركة لخامة موقوفة.",
    amountInvalid: "اكتب كمية صحيحة أكبر من صفر.",
    insufficient: "الكمية المطلوبة أكبر من الرصيد المتاح.",
    movementSaved: "تم تسجيل حركة المخزون بنجاح.",
    movementFailed: "تعذر تسجيل الحركة.",
    movementNotConfirmed: "لم يتم تأكيد تسجيل حركة المخزون.",
    defaultNote: "تسوية مخزون يدوية",
    example: "مثال: بن اسبريسو",
    groupExample: "مثال: القهوة أو الألبان",
    emptyReorder: "اتركه فارغًا لإلغاء التنبيه",
    enterQuantity: "اكتب الكمية",
  },
  en: {
    title: "Inventory Management",
    description: "One shared warehouse across all cafe branches, with unified balances, costs and movements.",
    add: "Add New Ingredient",
    active: "Active Ingredients",
    low: "Ingredients at Reorder Level",
    branch: "Operation Branch",
    noBranch: "No Branch",
    chooseBranch: "Select Branch",
    edit: "Edit Ingredient",
    close: "Close",
    name: "Ingredient Name",
    kind: "Item Type",
    raw: "Raw Material / Recipe Ingredient",
    packaging: "Packaging Materials",
    group: "Group",
    sku: "Item Code (Optional)",
    unit: "Purchase Unit",
    quantity: "Reference Quantity for Costing",
    price: "Reference Purchase Value",
    reorder: "Reorder Alert Level",
    reorderHint: "Leave empty to disable the alert",
    reorderNote: "The threshold uses the base unit: gram, milliliter or piece.",
    notes: "Notes",
    optionalNotes: "Optional ingredient notes",
    costInfo: "Important: these quantity and price fields are only a default estimate before the first purchase invoice. After the first receipt, actual purchase costs drive recipe and profit calculations. Saving an ingredient does not create an invoice or add stock.",
    saving: "Saving...",
    saveChanges: "Save Changes",
    addIngredient: "Add Ingredient",
    movement: "Manual Stock Movement",
    ingredient: "Ingredient",
    chooseIngredient: "Select Ingredient",
    movementType: "Movement Type",
    addStock: "Add Stock",
    removeStock: "Remove Stock",
    amount: "Quantity",
    reason: "Adjustment reason (optional)",
    currentBalance: "Current Balance:",
    recordMovement: "Record Movement",
    balances: "Ingredient Balances",
    search: "Search by name, group or code...",
    loading: "Loading inventory...",
    noResults: "No matching ingredients found.",
    tableIngredient: "Ingredient",
    tableKind: "Type",
    tableGroup: "Group",
    balance: "Balance",
    threshold: "Alert Level",
    unitCost: "Base Unit Cost",
    costMismatch: "Warning: actual purchase cost differs from the reference by more than 20%.",
    costFromInvoices: "Calculated from received purchase invoices.",
    referenceIgnored: "This ingredient has received purchase invoices, so its cost comes from those invoices and not from the reference price. Changing the price or quantity here does not change the cost used in recipes.",
    status: "Status",
    actions: "Actions",
    packagingShort: "Packaging",
    rawShort: "Raw Material",
    stopped: "Inactive",
    lowStock: "Low Stock",
    available: "Available",
    editButton: "Edit",
    deactivate: "Deactivate",
    activate: "Activate",
    noCafe: "No cafe is linked to your account yet.",
    noBranchMessage: "No branch is registered for this cafe. Add a branch first.",
    nameRequired: "Enter the ingredient name.",
    unitRequired: "Select a purchase unit.",
    quantityInvalid: "Purchase quantity must be greater than zero.",
    priceInvalid: "Invalid purchase price.",
    reorderInvalid: "Alert level must be zero or greater.",
    saved: "Ingredient details saved successfully.",
    saveFailed: "Unable to save ingredient details.",
    statusFailed: "Unable to change ingredient status.",
    statusNotChanged: "Ingredient status was not changed.",
    permissionFailed: "Ingredient was not updated. Check your permissions.",
    addNotConfirmed: "Ingredient creation was not confirmed.",
    chooseBoth: "Select a branch and ingredient first.",
    inactiveMovement: "Cannot record a movement for an inactive ingredient.",
    amountInvalid: "Enter a valid quantity greater than zero.",
    insufficient: "Requested quantity exceeds available stock.",
    movementSaved: "Stock movement recorded successfully.",
    movementFailed: "Unable to record stock movement.",
    movementNotConfirmed: "Stock movement was not confirmed.",
    defaultNote: "Manual stock adjustment",
    example: "Example: Espresso beans",
    groupExample: "Example: Coffee or Dairy",
    emptyReorder: "Leave empty to disable the alert",
    enterQuantity: "Enter quantity",
  },
};

type InventorySection = "overview" | "items" | "receiving" | "movements" | "stocktake" | "waste";

// The stocktake and ingredient tables stay real tables on a phone: the first
// column is pinned, the rest scrolls sideways, and the type is tightened at that
// width so more columns fit before anything has to scroll.
const stackedCell = "max-sm:p-1.5 max-sm:text-xs";
const stackedLabel = "hidden";
const stackedRow = "border-t";
const pinnedCell = "max-sm:sticky max-sm:start-0 max-sm:z-10 max-sm:bg-card";
const pinnedHead = "max-sm:sticky max-sm:start-0 max-sm:z-20 max-sm:bg-muted";

function ScrollArea({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setMore(element.scrollWidth - element.clientWidth - Math.abs(element.scrollLeft) > 4);
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    return () => {
      element.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, []);
  return (
    <div className={`relative ${className}`}>
      <div
        ref={ref}
        className="overflow-x-auto [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/40 [&::-webkit-scrollbar-track]:bg-transparent"
      >
        {children}
      </div>
      {more && (
        <div aria-hidden className="pointer-events-none absolute inset-y-0 end-0 w-8 bg-gradient-to-r from-card to-transparent rtl:bg-gradient-to-l" />
      )}
    </div>
  );
}

function InventoryHomePage() { return <InventoryPage section="overview" />; }

export function InventoryPage({ section }: { section: InventorySection }) {
  const { user } = authRoute.useRouteContext();
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const membership = memberships[0];
  const { language } = useAppPreferences();
  const isArabic = language === "ar";

  if (!membership) {
    return (
      <ModulePage module="inventory">
        {isArabic
          ? "لا يوجد كافيه مرتبط بحسابك حتى الآن."
          : "No cafe is linked to your account yet."}
      </ModulePage>
    );
  }

  return (
    <Inventory
      tenantId={membership.tenant_id}
      assignedBranch={membership.branch_id ?? ""}
      role={membership.role}
      isArabic={isArabic}
      section={section}
    />
  );
}

function Inventory({
  tenantId,
  assignedBranch,
  role,
  isArabic,
  section,
}: {
  tenantId: string;
  assignedBranch: string;
  role: string;
  isArabic: boolean;
  section: InventorySection;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const t = isArabic ? categories.ar : categories.en;
  const locale = isArabic ? "ar-EG" : "en-US";
  const isApprover = role === "owner" || role === "manager";
  // Barista and any role outside inventory management gets a read-only stock view:
  // no cost columns, no add/edit, no movements, no stocktake, no waste, no receiving.
  const canEdit = canEditInventory(role as TenantRole);
  const queryClient = useQueryClient();

  const { data: ingredients = [], isLoading: ingredientsLoading } = useQuery({
    ...q.ingredients(tenantId),
    enabled: Boolean(tenantId),
  });

  const { data: branches = [] } = useQuery({
    ...q.branches(tenantId),
    enabled: Boolean(tenantId),
  });

  const { data: units = [] } = useQuery(q.units());

  const [branchChoice, setBranchChoice] = useState("");
  const branchId =
    assignedBranch ||
    branchChoice ||
    branches.find((branch) => branch.is_main)?.id ||
    branches[0]?.id ||
    "";

  const { data: stock = [], isLoading: stockLoading } = useQuery({
    queryKey: ["inventory-stock", tenantId, branchId],
    enabled: Boolean(tenantId && branchId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("v_ingredient_stock")
        .select("ingredient_id, quantity")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId);

      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: adjustmentRequests = [] } = useQuery({
    queryKey: ["inventory-adjustment-requests", tenantId, branchId],
    enabled: Boolean(tenantId && branchId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("inventory_adjustment_requests")
        .select("*, ingredient:ingredients(name, base_unit)")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: stocktakes = [] } = useQuery({
    queryKey: ["inventory-stocktakes", tenantId, branchId],
    enabled: Boolean(tenantId && branchId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("inventory_stocktakes")
        .select("*, items:inventory_stocktake_items(*, ingredient:ingredients(name, base_unit))")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return data ?? [];
    },
  });
  const [search, setSearch] = useState("");
  const [selectedIngredient, setSelectedIngredient] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [note, setNote] = useState("");
  const [stocktakeIngredientChoice, setStocktakeIngredientChoice] = useState("all");
  const [stocktakeSearch, setStocktakeSearch] = useState("");
  const [stocktakeSort, setStocktakeSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "name", dir: "asc" });
  const [selectedStocktakeId, setSelectedStocktakeId] = useState("");
  const [message, setMessage] = useState("");

  const [showIngredientForm, setShowIngredientForm] = useState(false);
  const [editingIngredient, setEditingIngredient] = useState<string | null>(null);
  const [form, setForm] = useState<IngredientForm>(emptyForm);
  const [formMessage, setFormMessage] = useState("");

  const selectedStocktake = stocktakes.find((item: any) => item.id === selectedStocktakeId) ?? stocktakes[0];

  const stockMap = useMemo(
    () => new Map(stock.map((item) => [item.ingredient_id, Number(item.quantity)])),
    [stock],
  );

  const activeIngredients = ingredients.filter((item) => item.is_active);

  const filteredIngredients = ingredients.filter((ingredient) =>
    `${ingredient.name} ${ingredient.group_name ?? ""} ${ingredient.sku ?? ""}`
      .toLowerCase()
      .includes(search.toLowerCase().trim()),
  );

  const selected = ingredients.find((item) => item.id === selectedIngredient);
  const selectedBalance = selected ? stockMap.get(selected.id) ?? 0 : 0;

  const unitName = (code: string) => {
    const unit = units.find((item) => item.code === code);
    if (!unit) return code;
    return isArabic ? unit.name_ar : unit.name_en || unit.name_ar;
  };

  const purchasePreview = useMemo(() => {
    const purchaseUnit = units.find((item) => item.code === form.purchase_unit);
    if (!purchaseUnit) return null;
    const quantity = Number(form.purchase_quantity);
    const price = Number(form.purchase_price);
    if (!Number.isFinite(quantity) || quantity <= 0) return null;
    const baseCode =
      purchaseUnit.dimension === "mass" ? "g" : purchaseUnit.dimension === "volume" ? "ml" : "pcs";
    const baseUnit = units.find((item) => item.code === baseCode);
    if (!baseUnit) return null;
    const baseQuantity = Number(
      ((quantity * Number(purchaseUnit.factor_to_base)) / Number(baseUnit.factor_to_base)).toFixed(3),
    );
    if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) return null;
    return {
      baseLabel: `${baseQuantity.toLocaleString(locale)} ${unitName(baseUnit.code)}`,
      baseUnitName: unitName(baseUnit.code),
      costLabel:
        Number.isFinite(price) && price > 0
          ? Number((price / baseQuantity).toFixed(6)).toLocaleString(locale)
          : "",
    };
  }, [units, form.purchase_unit, form.purchase_quantity, form.purchase_price, locale]);

  const stocktakeRows = useMemo(() => {
    const items = ((selectedStocktake?.items ?? []) as any[]).map((item) => {
      const ingredient = ingredients.find((entry) => entry.id === item.ingredient_id);
      const bookQuantity = Number(item.expected_quantity ?? 0);
      const liveQuantity = Number(stockMap.get(item.ingredient_id) ?? 0);
      const costPerBase = Number(ingredient?.cost_per_base_unit ?? 0);
      return {
        id: item.id as string,
        name: (item.ingredient?.name ?? ingredient?.name ?? (isArabic ? "صنف" : "Ingredient")) as string,
        purchaseUnit: ingredient ? unitName(ingredient.purchase_unit) : "—",
        bookQuantity,
        liveQuantity,
        unitPrice: Number(ingredient?.purchase_price ?? 0),
        costPerBase,
        value: liveQuantity * costPerBase,
        countedQuantity: Number(item.counted_quantity ?? 0),
        variance: Number(item.variance ?? 0),
        baseUnit: unitName(ingredient?.base_unit ?? item.ingredient?.base_unit ?? ""),
      };
    });

    const term = stocktakeSearch.trim().toLowerCase();
    const filtered = term ? items.filter((row) => row.name.toLowerCase().includes(term)) : items;
    const sorted = [...filtered].sort((left, right) => {
      const key = stocktakeSort.key as keyof typeof left;
      const a = left[key];
      const b = right[key];
      const result = typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b), "ar");
      return stocktakeSort.dir === "asc" ? result : -result;
    });

    return {
      rows: sorted,
      totalValue: filtered.reduce((sum, row) => sum + row.value, 0),
      totalItems: items.length,
    };
  }, [selectedStocktake, ingredients, stockMap, stocktakeSearch, stocktakeSort, isArabic]);

  const invalidateInventory = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["ingredients", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["inventory-stock", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["costing", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["recent-price-changes", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["inventory-adjustment-requests", tenantId, branchId] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
    ]);
  };

  const ingredientMutation = useMutation({
    mutationFn: async () => {
      const name = form.name.trim();
      const quantity = Number(form.purchase_quantity);
      const price = Number(form.purchase_price);
      const reorder =
        form.reorder_level.trim() === "" ? null : Number(form.reorder_level);

      if (!name) throw new Error(t.nameRequired);
      if (!form.purchase_unit) throw new Error(t.unitRequired);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new Error(t.quantityInvalid);
      }
      if (!Number.isFinite(price) || price < 0) {
        throw new Error(t.priceInvalid);
      }
      if (reorder !== null && (!Number.isFinite(reorder) || reorder < 0)) {
        throw new Error(t.reorderInvalid);
      }

      const payload = {
        name,
        kind: form.kind,
        group_name: form.group_name.trim() || null,
        purchase_unit: form.purchase_unit,
        purchase_quantity: quantity,
        purchase_price: price,
        reorder_level: reorder,
        sku: form.sku.trim() || null,
        notes: form.notes.trim() || null,
      };

      if (editingIngredient) {
        const { data, error } = await supabase
          .from("ingredients")
          .update(payload)
          .eq("id", editingIngredient)
          .eq("tenant_id", tenantId)
          .select("id")
          .maybeSingle();

        if (error) throw error;
        if (!data) throw new Error(t.permissionFailed);
      } else {
        const { data, error } = await supabase
          .from("ingredients")
          .insert({ ...payload, tenant_id: tenantId })
          .select("id")
          .single();

        if (error) throw error;
        if (!data) throw new Error(t.addNotConfirmed);
      }
    },
    onSuccess: async () => {
      setFormMessage(t.saved);
      setForm(emptyForm);
      setEditingIngredient(null);
      setShowIngredientForm(false);
      await invalidateInventory();
    },
    onError: (error: Error) => {
      setFormMessage(error.message || t.saveFailed);
    },
  });

  const statusMutation = useMutation({
    mutationFn: async (ingredient: (typeof ingredients)[number]) => {
      const { data, error } = await supabase
        .from("ingredients")
        .update({ is_active: !ingredient.is_active })
        .eq("id", ingredient.id)
        .eq("tenant_id", tenantId)
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error(t.statusNotChanged);
    },
    onSuccess: invalidateInventory,
    onError: (error: Error) => {
      setFormMessage(error.message || t.statusFailed);
    },
  });

  const movementMutation = useMutation({
    mutationFn: async () => {
      if (!selected || !branchId) throw new Error(t.chooseBoth);
      if (!selected.is_active) throw new Error(t.inactiveMovement);

      const value = Number(amount);
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(t.amountInvalid);
      }
      if (direction === "remove" && value > selectedBalance) {
        throw new Error(t.insufficient);
      }

      if (direction === "remove") {
        if (note.trim().length < 3) throw new Error(isArabic ? "اكتب سبب الهالك أو التالف (3 أحرف على الأقل)." : "Enter a waste/damage reason (at least 3 characters).");
        const { data, error } = await (supabase as any)
          .from("inventory_adjustment_requests")
          .insert({
            tenant_id: tenantId,
            branch_id: branchId,
            ingredient_id: selected.id,
            request_type: "waste",
            quantity: value,
            unit_cost: Number(selected.cost_per_base_unit ?? 0),
            reason: note.trim(),
          })
          .select("id")
          .single();
        if (error) throw error;
        if (!data) throw new Error(t.movementNotConfirmed);
      } else {
        const { data, error } = await supabase
          .from("inventory_movements")
          .insert({
            tenant_id: tenantId,
            branch_id: branchId,
            ingredient_id: selected.id,
            movement_type: "adjustment",
            quantity: value,
            unit_cost: Number(selected.cost_per_base_unit ?? 0),
            notes: note.trim() || t.defaultNote,
          })
          .select("id")
          .single();
        if (error) throw error;
        if (!data) throw new Error(t.movementNotConfirmed);
      }
    },
    onSuccess: async () => {
      setMessage(direction === "remove" ? (isArabic ? "تم إرسال طلب الهالك/التالف للموافقة. لم يتم خصم الكمية بعد." : "Waste/damage request sent for approval. Stock has not been deducted yet.") : t.movementSaved);
      setAmount("");
      setNote("");
      await invalidateInventory();
    },
    onError: (error: Error) => {
      setMessage(error.message || t.movementFailed);
    },
  });

  const reviewAdjustmentMutation = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      if (!isApprover) throw new Error(isArabic ? "الاعتماد متاح للمالك أو المدير فقط." : "Only the owner or manager can review requests.");
      const { error } = await (supabase as any).rpc("review_inventory_adjustment_request", {
        _request: id,
        _approve: approve,
        _review_notes: null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage(isArabic ? "تمت مراجعة طلب المخزون." : "Inventory request reviewed.");
      await invalidateInventory();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const createStocktakeMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await (supabase as any).rpc("create_inventory_stocktake", {
        _tenant: tenantId,
        _branch: branchId,
        _ingredient: stocktakeIngredientChoice === "all" ? null : stocktakeIngredientChoice,
        _notes: null,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async (id: string) => {
      setSelectedStocktakeId(id);
      await queryClient.invalidateQueries({ queryKey: ["inventory-stocktakes", tenantId, branchId] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const updateStocktakeCountMutation = useMutation({
    mutationFn: async ({ id, quantity }: { id: string; quantity: number }) => {
      if (!Number.isFinite(quantity) || quantity < 0) throw new Error(isArabic ? "الكمية الفعلية يجب ألا تكون سالبة." : "Counted quantity cannot be negative.");
      const { error } = await (supabase as any).from("inventory_stocktake_items")
        .update({ counted_quantity: quantity })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["inventory-stocktakes", tenantId, branchId] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const submitStocktakeMutation = useMutation({
    mutationFn: async () => {
      if (!selectedStocktake) throw new Error(isArabic ? "اختار عملية الجرد." : "Select a stocktake.");
      const { error } = await (supabase as any).rpc("submit_inventory_stocktake", { _stocktake: selectedStocktake.id });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage(isArabic ? "تم إرسال الجرد للمراجعة والاعتماد." : "Stocktake submitted for review.");
      await queryClient.invalidateQueries({ queryKey: ["inventory-stocktakes", tenantId, branchId] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const reviewStocktakeMutation = useMutation({
    mutationFn: async (approve: boolean) => {
      if (!selectedStocktake || !isApprover) throw new Error(isArabic ? "اعتماد الجرد متاح للمالك أو المدير فقط." : "Only the owner or manager can review stocktakes.");
      const { error } = await (supabase as any).rpc("review_inventory_stocktake", {
        _stocktake: selectedStocktake.id,
        _approve: approve,
        _review_notes: null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage(isArabic ? "تمت مراجعة الجرد وتحديث المخزون." : "Stocktake reviewed and inventory updated.");
      await invalidateInventory();
      await queryClient.invalidateQueries({ queryKey: ["inventory-stocktakes", tenantId, branchId] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  function openNewIngredient() {
    setEditingIngredient(null);
    setForm(emptyForm);
    setFormMessage("");
    setShowIngredientForm(true);
  }

  function openEditIngredient(ingredient: (typeof ingredients)[number]) {
    setEditingIngredient(ingredient.id);
    setForm({
      name: ingredient.name,
      kind: ingredient.kind,
      group_name: ingredient.group_name ?? "",
      purchase_unit: ingredient.purchase_unit,
      purchase_quantity: String(ingredient.purchase_quantity),
      purchase_price: String(ingredient.purchase_price),
      reorder_level:
        ingredient.reorder_level === null
          ? ""
          : String(ingredient.reorder_level),
      sku: ingredient.sku ?? "",
      notes: ingredient.notes ?? "",
    });
    setFormMessage("");
    setShowIngredientForm(true);
  }

  const lowStockCount = activeIngredients.filter((item) => {
    const balance = stockMap.get(item.id) ?? 0;
    return item.reorder_level != null && balance <= Number(item.reorder_level);
  }).length;

  const totalIngredients = activeIngredients.length;

  const inputClass = "w-full rounded-lg border bg-background p-3";
  const labelClass = "mb-2 block text-sm font-medium";

  return (
    <ModulePage module="inventory" wide>
      <div className="space-y-6" dir={isArabic ? "rtl" : "ltr"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{t.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
          </div>
          <a
            href="/app/inventory-reports"
            className="rounded-lg border px-4 py-3 text-sm font-semibold"
          >
            تقارير المخزون
          </a>
          {canEdit && (
            <button
              type="button"
              onClick={openNewIngredient}
              className="rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground"
            >
              + {t.add}
            </button>
          )}
        </div>

        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="أقسام المخزون">
          {([
            ["/app/inventory", "الرئيسية"],
            ["/app/inventory-items", "الأصناف"],
            ...(canEdit
              ? [
                  ["/app/inventory-receiving", "الاستلام"],
                  ["/app/inventory-movements", "الحركات"],
                  ["/app/inventory-stocktake", "الجرد"],
                  ["/app/inventory-waste", "الهالك والتالف"],
                  ["/app/inventory-reports", "التقارير"],
                ]
              : []),
          ] as string[][]).map(([href, label]) => (
            <a key={href} href={href} aria-current={pathname === href ? "page" : undefined} className={`shrink-0 rounded-lg border px-3 py-2 text-sm font-semibold ${pathname === href ? "border-primary bg-primary/10 text-primary" : "bg-card"}`}>{label}</a>
          ))}
        </nav>

        <div id="inventory-overview" hidden={section !== "overview"} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{t.active}</p>
            <p className="mt-2 text-2xl font-bold">{totalIngredients}</p>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{t.low}</p>
            <p className="mt-2 text-2xl font-bold text-amber-600">{lowStockCount}</p>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{t.branch}</p>
            <p className="mt-2 text-lg font-semibold">
              {branches.find((branch) => branch.id === branchId)?.name ?? t.noBranch}
            </p>
          </div>
        </div>

        {!assignedBranch && branches.length > 1 && (
          <div className="rounded-xl border bg-card p-4">
            <label className={labelClass}>{t.chooseBranch}</label>
            <select
              value={branchId}
              onChange={(event) => setBranchChoice(event.target.value)}
              className={inputClass}
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>{branch.name}</option>
              ))}
            </select>
          </div>
        )}

        {!branchId ? (
          <div className="rounded-xl border bg-card p-5 text-sm">{t.noBranchMessage}</div>
        ) : (
          <>
            {section === "items" && showIngredientForm && (
              <section className="rounded-xl border bg-card p-4 sm:p-5">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h2 className="text-lg font-bold">
                    {editingIngredient ? t.edit : t.add}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setShowIngredientForm(false);
                      setEditingIngredient(null);
                      setFormMessage("");
                    }}
                    className="rounded-lg border px-3 py-2 text-sm"
                  >
                    {t.close}
                  </button>
                </div>

                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    setFormMessage("");
                    ingredientMutation.mutate();
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelClass}>{t.name} *</label>
                      <input
                        required
                        value={form.name}
                        onChange={(event) => setForm({ ...form, name: event.target.value })}
                        placeholder={t.example}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className={labelClass}>{t.kind} *</label>
                      <select
                        value={form.kind}
                        onChange={(event) => setForm({ ...form, kind: event.target.value as "raw" | "packaging" })}
                        className={inputClass}
                      >
                        <option value="raw">{t.raw}</option>
                        <option value="packaging">{t.packaging}</option>
                      </select>
                    </div>

                    <div>
                      <label className={labelClass}>{t.group}</label>
                      <input
                        value={form.group_name}
                        onChange={(event) => setForm({ ...form, group_name: event.target.value })}
                        placeholder={t.groupExample}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className={labelClass}>{t.sku}</label>
                      <input
                        value={form.sku}
                        onChange={(event) => setForm({ ...form, sku: event.target.value })}
                        placeholder="SKU"
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className={labelClass}>{t.unit} *</label>
                      <select
                        value={form.purchase_unit}
                        onChange={(event) => setForm({ ...form, purchase_unit: event.target.value })}
                        className={inputClass}
                      >
                        {units.map((unit) => (
                          <option key={unit.code} value={unit.code}>
                            {isArabic ? unit.name_ar : unit.name_en || unit.name_ar}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className={labelClass}>{t.quantity} *</label>
                      <input
                        required
                        type="number"
                        min="0.0001"
                        step="any"
                        value={form.purchase_quantity}
                        onChange={(event) => setForm({ ...form, purchase_quantity: event.target.value })}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className={labelClass}>{t.price} *</label>
                      <input
                        required
                        type="number"
                        min="0"
                        step="0.01"
                        value={form.purchase_price}
                        onChange={(event) => setForm({ ...form, purchase_price: event.target.value })}
                        className={inputClass}
                      />
                      {Boolean(
                        (ingredients.find((item) => item.id === editingIngredient) as any)
                          ?.has_received_purchase,
                      ) && (
                        <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                          {t.referenceIgnored}
                        </p>
                      )}
                    </div>

                    <div className="rounded-lg bg-muted/50 p-3 text-sm sm:col-span-2">
                      {purchasePreview ? (
                        <>
                          <p className="font-medium">
                            {isArabic
                              ? `هيتسجل في المخزون: ${purchasePreview.baseLabel}`
                              : `Will be stored in inventory as: ${purchasePreview.baseLabel}`}
                          </p>
                          {purchasePreview.costLabel && (
                            <p className="mt-1 text-muted-foreground">
                              {isArabic
                                ? `التكلفة: ${purchasePreview.costLabel} لكل ${purchasePreview.baseUnitName}`
                                : `Cost: ${purchasePreview.costLabel} per ${purchasePreview.baseUnitName}`}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="text-muted-foreground">
                          {isArabic
                            ? "اكتب الكمية والسعر لعرض التحويل لوحدة المخزون."
                            : "Enter the quantity and price to see the inventory conversion."}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className={labelClass}>
                        {t.reorder} (
                        {unitName(
                          units.find((unit) => unit.code === form.purchase_unit)?.dimension === "mass"
                            ? "g"
                            : units.find((unit) => unit.code === form.purchase_unit)?.dimension === "volume"
                              ? "ml"
                              : "pcs",
                        )}
                        )
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={form.reorder_level}
                        onChange={(event) => setForm({ ...form, reorder_level: event.target.value })}
                        placeholder={t.reorderHint}
                        className={inputClass}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">{t.reorderNote}</p>
                    </div>
                  </div>

                  <div>
                    <label className={labelClass}>{direction === "remove" ? (isArabic ? "سبب الهالك/التالف (إجباري)" : "Waste/damage reason (required)") : t.notes}</label>
                    <textarea
                      value={form.notes}
                      onChange={(event) => setForm({ ...form, notes: event.target.value })}
                      rows={2}
                      className={inputClass}
                      placeholder={t.optionalNotes}
                    />
                  </div>

                  <div className="rounded-lg bg-muted p-3 text-sm">{t.costInfo}</div>

                  {formMessage && (
                    <p className="rounded-lg bg-muted p-3 text-sm" role="status">{formMessage}</p>
                  )}

                  <button
                    type="submit"
                    disabled={ingredientMutation.isPending}
                    className="w-full rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:opacity-50 sm:w-auto"
                  >
                    {ingredientMutation.isPending
                      ? t.saving
                      : editingIngredient
                        ? t.saveChanges
                        : t.addIngredient}
                  </button>
                </form>
              </section>
            )}

            <section hidden={!canEdit || section !== "movements"} className="rounded-xl border bg-card p-4">
              <h2 id="inventory-movements" className="mb-4 scroll-mt-20 text-lg font-bold">{t.movement}</h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className={labelClass}>{t.ingredient}</label>
                  <select
                    value={selectedIngredient}
                    onChange={(event) => setSelectedIngredient(event.target.value)}
                    className={inputClass}
                  >
                    <option value="">{t.chooseIngredient}</option>
                    {activeIngredients.map((ingredient) => (
                      <option key={ingredient.id} value={ingredient.id}>{ingredient.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelClass}>{t.movementType}</label>
                  <select
                    value={direction}
                    onChange={(event) => setDirection(event.target.value as "add" | "remove")}
                    className={inputClass}
                  >
                    <option value="add">{t.addStock}</option>
                    <option value="remove">{t.removeStock}</option>
                  </select>
                </div>

                <div>
                  <label className={labelClass}>
                    {t.amount} {selected ? `(${unitName(selected.base_unit)})` : ""}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    placeholder={t.enterQuantity}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className={labelClass}>{direction === "remove" ? (isArabic ? "سبب الهالك/التالف (إجباري)" : "Waste/damage reason (required)") : t.notes}</label>
                  <input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={direction === "remove" ? (isArabic ? "اكتب سبب الهالك أو التلف..." : "Enter the waste/damage reason...") : t.reason}
                    className={inputClass}
                  />
                </div>
              </div>

              {selected && (
                <p className="mt-3 text-sm text-muted-foreground">
                  {t.currentBalance}{" "}
                  <strong>{selectedBalance.toLocaleString(locale)}</strong>{" "}
                  {unitName(selected.base_unit)}
                </p>
              )}

              {message && (
                <p className="mt-3 rounded-lg bg-muted p-3 text-sm" role="status">{message}</p>
              )}

              <button
                type="button"
                disabled={!selectedIngredient || !amount || !branchId || (direction === "remove" && note.trim().length < 3) || movementMutation.isPending}
                onClick={() => {
                  setMessage("");
                  movementMutation.mutate();
                }}
                className="mt-4 w-full rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {movementMutation.isPending ? t.saving : t.recordMovement}
              </button>
            </section>

            <section hidden={!canEdit || section !== "stocktake"} className="rounded-xl border bg-card p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 id="inventory-stocktake" className="scroll-mt-20 text-lg font-bold">{isArabic ? "الجرد ومراجعة الفروقات" : "Stocktaking & Variances"}</h2>
                <span className="text-xs text-muted-foreground">{isArabic ? "جرد شامل أو لصنف محدد" : "All items or one selected item"}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <select value={stocktakeIngredientChoice} onChange={(event) => setStocktakeIngredientChoice(event.target.value)} className="min-w-[180px] flex-1 rounded-lg border bg-background p-3">
                  <option value="all">{isArabic ? "كل الأصناف" : "All ingredients"}</option>
                  {activeIngredients.map((ingredient) => <option key={ingredient.id} value={ingredient.id}>{ingredient.name}</option>)}
                </select>
                <button type="button" disabled={createStocktakeMutation.isPending || !branchId} onClick={() => createStocktakeMutation.mutate()} className="rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                  {createStocktakeMutation.isPending ? (isArabic ? "جارٍ إنشاء الجرد..." : "Creating...") : (isArabic ? "بدء جرد جديد" : "Start Stocktake")}
                </button>
              </div>
              {stocktakes.length > 0 && (
                <div className="mt-3">
                  <label className={labelClass}>{isArabic ? "سجل عمليات الجرد" : "Stocktake History"}</label>
                  <select value={selectedStocktake?.id ?? ""} onChange={(event) => setSelectedStocktakeId(event.target.value)} className={inputClass}>
                    {stocktakes.map((item: any) => <option key={item.id} value={item.id}>{new Date(item.created_at).toLocaleString(locale)} · {item.status}</option>)}
                  </select>
                </div>
              )}
              {selectedStocktake && (
                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={stocktakeSearch}
                      onChange={(event) => setStocktakeSearch(event.target.value)}
                      placeholder={isArabic ? "ابحث باسم الصنف..." : "Search by ingredient..."}
                      className="min-w-[200px] flex-1 rounded-lg border bg-background p-3 text-sm"
                    />
                    <span className="text-xs text-muted-foreground">
                      {isArabic ? `${stocktakeRows.rows.length} من ${stocktakeRows.totalItems} صنف` : `${stocktakeRows.rows.length} of ${stocktakeRows.totalItems} items`}
                    </span>
                  </div>

                  <ScrollArea className="rounded-lg border">
                    <table className="w-full min-w-[900px] text-sm max-sm:text-xs">
                      <thead className="bg-muted/60">
                        <tr>
                          {([
                            ["name", isArabic ? "الصنف" : "Ingredient"],
                            ["purchaseUnit", isArabic ? "وحدة الشراء" : "Purchase unit"],
                            ["bookQuantity", isArabic ? "الكمية (وقت الجرد)" : "Quantity (at count)"],
                            ["liveQuantity", isArabic ? "الرصيد الحالي" : "Current balance"],
                            ["unitPrice", isArabic ? "سعر الوحدة" : "Unit price"],
                            ["costPerBase", isArabic ? "تكلفة الوحدة الأساسية" : "Base unit cost"],
                            ["value", isArabic ? "القيمة" : "Value"],
                            ["countedQuantity", isArabic ? "الكمية الفعلية" : "Counted"],
                            ["variance", isArabic ? "الفرق" : "Variance"],
                          ] as [string, string][]).map(([key, label]) => (
                            <th key={key} className={`whitespace-nowrap p-2 text-right ${key === "name" ? pinnedHead : ""}`}>
                              <button
                                type="button"
                                onClick={() => setStocktakeSort((current) => ({ key, dir: current.key === key && current.dir === "asc" ? "desc" : "asc" }))}
                                className="inline-flex items-center gap-1 font-bold"
                              >
                                {label}
                                <span className="text-[10px] text-muted-foreground">
                                  {stocktakeSort.key === key ? (stocktakeSort.dir === "asc" ? "▲" : "▼") : "↕"}
                                </span>
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {stocktakeRows.rows.map((row) => (
                          <tr key={row.id} className={stackedRow}>
                            <td className={`p-2 font-semibold ${stackedCell} ${pinnedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "الصنف" : "Ingredient"}</span>
                              <span>{row.name}</span>
                            </td>
                            <td className={`whitespace-nowrap p-2 text-muted-foreground ${stackedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "وحدة الشراء" : "Purchase unit"}</span>
                              <span>{row.purchaseUnit}</span>
                            </td>
                            <td className={`whitespace-nowrap p-2 text-muted-foreground ${stackedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "الكمية (وقت الجرد)" : "Quantity (at count)"}</span>
                              <span>
                                {row.bookQuantity.toLocaleString(locale)} <span className="text-xs">{row.baseUnit}</span>
                              </span>
                            </td>
                            <td className={`whitespace-nowrap p-2 font-semibold ${stackedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "الرصيد الحالي" : "Current balance"}</span>
                              <span>
                                {row.liveQuantity.toLocaleString(locale)} <span className="text-xs text-muted-foreground">{row.baseUnit}</span>
                              </span>
                            </td>
                            <td className={`whitespace-nowrap p-2 ${stackedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "سعر الوحدة" : "Unit price"}</span>
                              <span>{row.unitPrice.toLocaleString(locale)}</span>
                            </td>
                            <td className={`whitespace-nowrap p-2 ${stackedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "تكلفة الوحدة الأساسية" : "Base unit cost"}</span>
                              <span>{row.costPerBase.toLocaleString(locale, { maximumFractionDigits: 6 })}</span>
                            </td>
                            <td className={`whitespace-nowrap p-2 font-semibold ${stackedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "القيمة" : "Value"}</span>
                              <span>{row.value.toLocaleString(locale, { maximumFractionDigits: 2 })}</span>
                            </td>
                            <td className={`p-2 ${stackedCell}`}>
                              <span className={stackedLabel}>{isArabic ? "الكمية الفعلية" : "Counted"}</span>
                              <input
                                type="number"
                                min="0"
                                step="0.001"
                                defaultValue={row.countedQuantity}
                                disabled={selectedStocktake.status !== "draft"}
                                onBlur={(event) => {
                                  const value = Number(event.target.value);
                                  if (value !== row.countedQuantity) updateStocktakeCountMutation.mutate({ id: row.id, quantity: value });
                                }}
                                className="w-24 rounded-lg border bg-background p-1.5"
                              />
                            </td>
                            <td className={`whitespace-nowrap p-2 font-semibold max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-2 ${row.variance < 0 ? "text-red-600" : row.variance > 0 ? "text-emerald-600" : ""}`}>
                              <span className={stackedLabel}>{isArabic ? "الفرق" : "Variance"}</span>
                              <span>{row.variance.toLocaleString(locale)}</span>
                            </td>
                          </tr>
                        ))}
                        {stocktakeRows.rows.length === 0 && (
                          <tr>
                            <td colSpan={9} className="p-4 text-center text-muted-foreground">
                              {isArabic ? "لا توجد أصناف مطابقة." : "No matching items."}
                            </td>
                          </tr>
                        )}
                      </tbody>
                      <tfoot className="bg-muted/40">
                        <tr>
                          <td colSpan={6} className="p-2 font-bold">{isArabic ? "إجمالي قيمة المخزون الحالي" : "Total current stock value"}</td>
                          <td className="whitespace-nowrap p-2 font-bold">
                            <span>{stocktakeRows.totalValue.toLocaleString(locale, { maximumFractionDigits: 2 })}</span>
                          </td>
                          <td colSpan={2} />
                        </tr>
                      </tfoot>
                    </table>
                  </ScrollArea>
                                    {selectedStocktake.status === "draft" && (
                    <button type="button" disabled={submitStocktakeMutation.isPending} onClick={() => submitStocktakeMutation.mutate()} className="w-full rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50">
                      {isArabic ? "إرسال الجرد للاعتماد" : "Submit Stocktake for Approval"}
                    </button>
                  )}
                  {selectedStocktake.status === "submitted" && isApprover && (
                    <div className="flex gap-2">
                      <button type="button" disabled={reviewStocktakeMutation.isPending} onClick={() => reviewStocktakeMutation.mutate(true)} className="flex-1 rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50">{isArabic ? "اعتماد الفروقات" : "Approve Variances"}</button>
                      <button type="button" disabled={reviewStocktakeMutation.isPending} onClick={() => reviewStocktakeMutation.mutate(false)} className="flex-1 rounded-lg border p-3 font-semibold disabled:opacity-50">{isArabic ? "رفض الجرد" : "Reject Stocktake"}</button>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section hidden={!canEdit || section !== "waste"} className="rounded-xl border bg-card p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 id="inventory-waste" className="scroll-mt-20 text-lg font-bold">{isArabic ? "طلبات الهالك والتالف" : "Waste & Damage Requests"}</h2>
                <span className="text-xs text-muted-foreground">{isArabic ? "لا يتم الخصم قبل الاعتماد" : "No stock deduction before approval"}</span>
              </div>
              {adjustmentRequests.length === 0 ? (
                <p className="text-sm text-muted-foreground">{isArabic ? "لا توجد طلبات مخزون." : "No inventory requests."}</p>
              ) : (
                <div className="space-y-2">
                  {adjustmentRequests.map((request: any) => (
                    <div key={request.id} className="rounded-lg border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong>{request.ingredient?.name ?? (isArabic ? "صنف" : "Ingredient")}</strong>
                        <span className="text-xs text-muted-foreground">
                          {request.status === "pending" ? (isArabic ? "قيد الموافقة" : "Pending") : request.status === "approved" ? (isArabic ? "تمت الموافقة" : "Approved") : (isArabic ? "مرفوض" : "Rejected")}
                        </span>
                      </div>
                      <p className="mt-1 text-sm">{Number(request.quantity).toLocaleString(locale)} {unitName(request.ingredient?.base_unit ?? "")} · {request.reason}</p>
                      {request.status === "pending" && isApprover && (
                        <div className="mt-3 flex gap-2">
                          <button type="button" disabled={reviewAdjustmentMutation.isPending} onClick={() => reviewAdjustmentMutation.mutate({ id: request.id, approve: true })} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{isArabic ? "موافقة وخصم" : "Approve & Deduct"}</button>
                          <button type="button" disabled={reviewAdjustmentMutation.isPending} onClick={() => reviewAdjustmentMutation.mutate({ id: request.id, approve: false })} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">{isArabic ? "رفض" : "Reject"}</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section hidden={section !== "items"} className="overflow-hidden rounded-xl border bg-card">
              <div className="border-b p-4">
                <h2 id="inventory-items" className="scroll-mt-20 text-lg font-bold">{t.balances}</h2>
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t.search}
                  className={`mt-3 ${inputClass}`}
                />
              </div>

              {ingredientsLoading || stockLoading ? (
                <p className="p-6 text-center text-muted-foreground">{t.loading}</p>
              ) : filteredIngredients.length === 0 ? (
                <p className="p-6 text-center text-muted-foreground">{t.noResults}</p>
              ) : (
                <ScrollArea>
                  <table className="w-full min-w-[850px] text-sm max-sm:text-xs">
                    <thead className="bg-muted/50">
                      <tr>
                        <th className={`p-3 ${isArabic ? "text-right" : "text-left"} ${pinnedHead}`}>{t.tableIngredient}</th>
                        <th className={`p-3 ${isArabic ? "text-right" : "text-left"}`}>{t.tableKind}</th>
                        <th className={`p-3 ${isArabic ? "text-right" : "text-left"}`}>{t.tableGroup}</th>
                        <th className={`p-3 ${isArabic ? "text-right" : "text-left"}`}>{t.balance}</th>
                        <th className={`p-3 ${isArabic ? "text-right" : "text-left"}`}>{t.threshold}</th>
                        {canEdit && <th className={`p-3 ${isArabic ? "text-right" : "text-left"}`}>{t.unitCost}</th>}
                        <th className={`p-3 ${isArabic ? "text-right" : "text-left"}`}>{t.status}</th>
                        <th className={`p-3 ${isArabic ? "text-right" : "text-left"}`}>{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredIngredients.map((ingredient) => {
                        const balance = stockMap.get(ingredient.id) ?? 0;
                        const threshold = ingredient.reorder_level;
                        const isLow =
                          ingredient.is_active &&
                          threshold !== null &&
                          threshold !== undefined &&
                          balance <= Number(threshold);
                        const purchaseUnit = units.find((item) => item.code === ingredient.purchase_unit);
                        const baseUnit = units.find((item) => item.code === ingredient.base_unit);
                        const referenceCost =
                          purchaseUnit && baseUnit && Number(ingredient.purchase_quantity) > 0
                            ? Number(ingredient.purchase_price) /
                              (Number(ingredient.purchase_quantity) *
                                Number(purchaseUnit.factor_to_base) /
                                Number(baseUnit.factor_to_base))
                            : 0;
                        const actualCost = Number(ingredient.cost_per_base_unit ?? 0);
                        const costMismatch =
                          Boolean((ingredient as any).has_received_purchase) &&
                          referenceCost > 0 &&
                          Math.abs(actualCost - referenceCost) / referenceCost > 0.2;

                        return (
                          <tr key={ingredient.id} className={stackedRow}>
                            <td className={`p-3 font-medium ${stackedCell} ${pinnedCell}`}>
                              <span className={stackedLabel}>{t.tableIngredient}</span>
                              <span>{ingredient.name}</span>
                            </td>
                            <td className={`p-3 ${stackedCell}`}>
                              <span className={stackedLabel}>{t.tableKind}</span>
                              <span>{ingredient.kind === "packaging" ? t.packagingShort : t.rawShort}</span>
                            </td>
                            <td className={`p-3 text-muted-foreground ${stackedCell}`}>
                              <span className={stackedLabel}>{t.tableGroup}</span>
                              <span>{ingredient.group_name || "—"}</span>
                            </td>
                            <td className={`p-3 font-semibold ${stackedCell}`}>
                              <span className={stackedLabel}>{t.balance}</span>
                              <span>{balance.toLocaleString(locale)} {unitName(ingredient.base_unit)}</span>
                            </td>
                            <td className={`p-3 ${stackedCell}`}>
                              <span className={stackedLabel}>{t.threshold}</span>
                              <span>{threshold == null ? "—" : Number(threshold).toLocaleString(locale)}</span>
                            </td>
                            <td className={`p-3 ${stackedCell}`} hidden={!canEdit}>
                              <span className={stackedLabel}>{t.unitCost}</span>
                              <span>
                                {actualCost.toLocaleString(locale, {
                                  maximumFractionDigits: 8,
                                })}
                                {Boolean((ingredient as any).has_received_purchase) && (
                                  <span className="mt-1 block text-xs text-muted-foreground">
                                    {t.costFromInvoices}
                                  </span>
                                )}
                                {costMismatch && (
                                  <span className="mt-1 block text-xs font-medium text-amber-700">
                                    {t.costMismatch}
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className={`p-3 ${stackedCell}`}>
                              <span className={stackedLabel}>{t.status}</span>
                              <span>{!ingredient.is_active ? (
                                <span className="rounded-full bg-muted px-2 py-1 text-xs">{t.stopped}</span>
                              ) : isLow ? (
                                <span className="rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-800">{t.lowStock}</span>
                              ) : (
                                <span className="rounded-full bg-green-100 px-2 py-1 text-xs text-green-800">{t.available}</span>
                              )}</span>
                            </td>
                            <td className={`p-3 ${stackedCell}`} hidden={!canEdit}>
                              <div className="flex w-full flex-wrap gap-2 max-sm:justify-end">
                                <button
                                  type="button"
                                  onClick={() => openEditIngredient(ingredient)}
                                  className="rounded-lg border px-3 py-2 text-xs"
                                >
                                  {t.editButton}
                                </button>
                                <button
                                  type="button"
                                  disabled={statusMutation.isPending}
                                  onClick={() => {
                                    setFormMessage("");
                                    statusMutation.mutate(ingredient);
                                  }}
                                  className="rounded-lg border px-3 py-2 text-xs disabled:opacity-50"
                                >
                                  {ingredient.is_active ? t.deactivate : t.activate}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </ScrollArea>
              )}
            </section>
          </>
        )}
        <details id="inventory-receiving" open={section === "receiving"} hidden={!canEdit || section !== "receiving"} className="scroll-mt-20 overflow-hidden rounded-xl border bg-card">
          <summary className="cursor-pointer px-4 py-3 font-semibold">فواتير الشراء</summary>
          <div className="border-t p-4">
            <PurchaseInvoicesPanel />
          </div>
        </details>
      </div>
    </ModulePage>
  );
}
