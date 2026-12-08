
import { getRouteApi } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useAppPreferences } from "@/components/app-preferences";
import { q } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";
import { csvDownload, money2 } from "@/lib/csv";

const authRoute = getRouteApi("/_authenticated");

type CorrectionImpact = {
  changed?: boolean;
  consumed?: number;
  layer_remaining?: number;
  old_quantity?: number;
  new_quantity?: number;
  old_unit_cost?: number;
  new_unit_cost?: number;
  purchase_total?: number;
  recipes?: { recipe_id: string; name: string; before: number; after: number }[];
};

type CorrectionHistoryRow = {
  id: string;
  action: string;
  summary: string | null;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  created_at: string;
};

export function PurchaseInvoicesPanel() {
  const { user } = authRoute.useRouteContext();
  const { language } = useAppPreferences();
  const en = language === "en";
  const t = (ar: string, english: string) => en ? english : ar;
  const direction = en ? "ltr" : "rtl";
  const numberLocale = en ? "en-US" : "ar-EG";

  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const membership = memberships[0];
  const tenantId = membership?.tenant_id ?? "";
  const queryClient = useQueryClient();

  const { data: branches = [] } = useQuery({
    ...q.branches(tenantId),
    enabled: Boolean(tenantId),
  });
  const { data: ingredients = [] } = useQuery({
    ...q.ingredients(tenantId),
    enabled: Boolean(tenantId),
  });
  const { data: units = [] } = useQuery(q.units());

  const { data: suppliers = [] } = useQuery({
    queryKey: ["purchasing-suppliers", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("suppliers")
        .select("id, name")
        .eq("tenant_id", tenantId)
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const [branchChoice, setBranchChoice] = useState("");
  const branchId =
    membership?.branch_id ||
    branchChoice ||
    branches.find((b) => b.is_main)?.id ||
    branches[0]?.id ||
    "";

  const { data: purchases = [], isLoading } = useQuery({
    queryKey: ["purchases", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("purchases")
        .select("*, supplier:suppliers(name), branch:branches(name)")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const [selectedPurchaseId, setSelectedPurchaseId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [ingredientId, setIngredientId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("kg");
  const [confirmBigQuantity, setConfirmBigQuantity] = useState(false);
  const [totalPrice, setTotalPrice] = useState("");
  const [message, setMessage] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentSource, setPaymentSource] = useState("cash_session");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [cashSessionId, setCashSessionId] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([]);
  const [cancellationReason, setCancellationReason] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmReceive, setConfirmReceive] = useState(false);
  const [discountAmount, setDiscountAmount] = useState("0");
  const [taxAmount, setTaxAmount] = useState("0");
  const [returnType, setReturnType] = useState("return");
  const [returnReason, setReturnReason] = useState("");
  const [returnIngredientId, setReturnIngredientId] = useState("");
  const [returnQuantity, setReturnQuantity] = useState("");
  const [replacementIngredientId, setReplacementIngredientId] = useState("");
  const [replacementQuantity, setReplacementQuantity] = useState("");
  const [replacementUnitCost, setReplacementUnitCost] = useState("");
  const [correctionItemId, setCorrectionItemId] = useState<string | null>(null);
  const [correctionQuantity, setCorrectionQuantity] = useState("");
  const [correctionUnitCost, setCorrectionUnitCost] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionImpact, setCorrectionImpact] = useState<CorrectionImpact | null>(null);
  const [correctionMessage, setCorrectionMessage] = useState("");

  const selectedPurchase = purchases.find((p) => p.id === selectedPurchaseId);
  const selectedPurchaseData = selectedPurchase as (typeof selectedPurchase & { paid_amount?: number; supplier_credit_amount?: number }) | undefined;
  const isApprover = membership?.role === "owner" || membership?.role === "manager";

  const { data: editHistory = [] } = useQuery({
    queryKey: ["purchase-edits", selectedPurchase?.id],
    enabled: Boolean(selectedPurchase?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("action_audit_log")
        .select("id, action, summary, before_data, after_data, created_at")
        .eq("entity_type", "purchase")
        .eq("entity_id", selectedPurchase?.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as CorrectionHistoryRow[];
    },
  });

  const { data: openCashSessions = [] } = useQuery({
    queryKey: ["purchase-open-cash-sessions", tenantId, branchId],
    enabled: Boolean(tenantId && branchId),
    queryFn: async () => {
      const { data, error } = await supabase.from("cash_sessions")
        .select("id, opened_at")
        .eq("tenant_id", tenantId).eq("branch_id", branchId).eq("status", "open")
        .order("opened_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: purchasePayments = [] } = useQuery({
    queryKey: ["purchase-payments", selectedPurchaseId],
    enabled: Boolean(selectedPurchaseId),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("purchase_payments")
        .select("*").eq("purchase_id", selectedPurchaseId).order("paid_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: supplierReturns = [] } = useQuery({
    queryKey: ["supplier-returns", selectedPurchaseId],
    enabled: Boolean(selectedPurchaseId),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("supplier_returns")
        .select("*, items:supplier_return_items(*, ingredient:ingredients(name, base_unit))")
        .eq("purchase_id", selectedPurchaseId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: purchaseAttachments = [] } = useQuery({
    queryKey: ["purchase-attachments", selectedPurchaseId],
    enabled: Boolean(selectedPurchaseId),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("purchase_attachments")
        .select("*").eq("purchase_id", selectedPurchaseId).order("created_at", { ascending: false });
      if (error) throw error;
      return Promise.all((data ?? []).map(async (file: any) => {
        const { data: signed, error: signedError } = await supabase.storage.from("purchase-invoices")
          .createSignedUrl(file.storage_path, 3600);
        if (signedError) throw signedError;
        return { ...file, signedUrl: signed.signedUrl };
      }));
    },
  });

  const { data: purchaseItems = [], isLoading: itemsLoading } = useQuery({
    queryKey: ["purchase-items", selectedPurchaseId],
    enabled: Boolean(selectedPurchaseId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("purchase_items")
        .select("*, ingredient:ingredients(name, base_unit)")
        .eq("purchase_id", selectedPurchaseId)
        .order("created_at");
      if (error) throw error;
      return data ?? [];
    },
  });

  const selectedIngredient = ingredients.find((i) => i.id === ingredientId);

  const compatibleUnits = useMemo(() => {
    if (!selectedIngredient) return [];
    const base = units.find((u) => u.code === selectedIngredient.base_unit);
    return units.filter((u) => base && u.dimension === base.dimension);
  }, [selectedIngredient, units]);

  const unitName = (code: string) => {
    const found = units.find((u) => u.code === code);
    return found ? (en ? found.name_en || found.name_ar : found.name_ar) : code;
  };

  const conversionPreview = useMemo(() => {
    if (!selectedIngredient) return null;
    const selectedUnit = units.find((u) => u.code === unit);
    const baseUnit = units.find((u) => u.code === selectedIngredient.base_unit);
    const amount = Number(quantity);
    if (!selectedUnit || !baseUnit || !Number.isFinite(amount) || amount <= 0) return null;
    const baseQuantity = Number(
      ((amount * Number(selectedUnit.factor_to_base)) / Number(baseUnit.factor_to_base)).toFixed(3),
    );
    if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) return null;
    const price = Number(totalPrice);
    const baseLabel = `${baseQuantity.toLocaleString(numberLocale)} ${unitName(baseUnit.code)}`;
    const costLabel =
      totalPrice !== "" && Number.isFinite(price) && price > 0
        ? `${t("التكلفة:", "Cost:")} ${Number((price / baseQuantity).toFixed(6)).toLocaleString(numberLocale)} ${t("لكل", "per")} ${unitName(baseUnit.code)}`
        : "";
    const needsConfirm =
      Number(selectedUnit.factor_to_base) > Number(baseUnit.factor_to_base) && amount >= 50;
    return { baseQuantity, baseLabel, costLabel, needsConfirm };
  }, [selectedIngredient, units, unit, quantity, totalPrice, numberLocale, en]);

  const statusName = (status: string) =>
    status === "draft"
      ? t("مسودة", "Draft")
      : status === "received"
        ? t("مستلمة", "Received")
        : t("ملغاة", "Cancelled");

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["purchases", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["purchase-items", selectedPurchaseId] }),
      queryClient.invalidateQueries({ queryKey: ["inventory-stock"] }),
      queryClient.invalidateQueries({ queryKey: ["ingredients", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["costing", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["recipes", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["recipe-items"] }),
      queryClient.invalidateQueries({ queryKey: ["recent-price-changes", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
    ]);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!branchId) throw new Error(t("اختار الفرع أولاً", "Select a branch first"));
      if (!supplierId) throw new Error(t("اختار المورد قبل إنشاء الفاتورة", "Select a supplier before creating the invoice"));

      const { data, error } = await (supabase as any)
        .from("purchases")
        .insert({
          tenant_id: tenantId,
          branch_id: branchId,
          supplier_id: supplierId || null,
          reference_number: reference.trim() || null,
          invoice_date: invoiceDate,
          notes: notes.trim() || null,
          status: "draft",
        })
        .select("id")
        .single();

      if (error) throw error;
      return data.id;
    },
    onSuccess: async (id) => {
      setSelectedPurchaseId(id);
      setReference("");
      setNotes("");
      setInvoiceDate(new Date().toISOString().slice(0, 10));
      setDiscountAmount("0");
      setTaxAmount("0");
      setMessage(t("تم إنشاء الفاتورة. أضف الخامات إليها.", "Invoice created. Add ingredients to it."));
      await queryClient.invalidateQueries({ queryKey: ["purchases", tenantId] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const addItemMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPurchase || selectedPurchase.status !== "draft")
        throw new Error(t("اختار فاتورة مسودة أولاً", "Select a draft invoice first"));

      if (!selectedIngredient) throw new Error(t("اختار الخامة", "Select an ingredient"));

      const amount = Number(quantity);
      const price = Number(totalPrice);

      if (!Number.isFinite(amount) || amount <= 0)
        throw new Error(t("اكتب كمية صحيحة أكبر من صفر", "Enter a valid quantity greater than zero"));

      if (!Number.isFinite(price) || price < 0)
        throw new Error(t("اكتب إجمالي سعر صحيح", "Enter a valid total price"));

      const selectedUnit = units.find((u) => u.code === unit);
      const baseUnit = units.find((u) => u.code === selectedIngredient.base_unit);

      if (!selectedUnit || !baseUnit || selectedUnit.dimension !== baseUnit.dimension)
        throw new Error(t("وحدة الشراء لا تتوافق مع وحدة الخامة", "Purchase unit is incompatible with the ingredient unit"));

      const rawBaseQuantity =
        (amount * Number(selectedUnit.factor_to_base)) /
        Number(baseUnit.factor_to_base);

      const baseQuantity = Number(rawBaseQuantity.toFixed(3));

      if (!Number.isFinite(baseQuantity) || baseQuantity <= 0)
        throw new Error(t("تعذر تحويل الكمية لوحدة المخزون الأساسية", "Could not convert quantity to the base inventory unit"));

      const costPerBaseUnit = price / baseQuantity;

      const item = {
        tenant_id: tenantId,
        purchase_id: selectedPurchase.id,
        ingredient_id: selectedIngredient.id,
        quantity: baseQuantity,
        unit_cost: Number(costPerBaseUnit.toFixed(8)),
        purchase_total: Number(price.toFixed(2)),
      };

      const { error } = await supabase
        .from("purchase_items")
        .insert(item as never);

      if (error) throw error;
    },
    onSuccess: async () => {
      setQuantity("");
      setTotalPrice("");
      setConfirmBigQuantity(false);
      setMessage(t("تمت إضافة الخامة للفاتورة", "Ingredient added to invoice"));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const submitLine = () => {
    setMessage("");

    if (conversionPreview?.needsConfirm && !confirmBigQuantity) {
      setConfirmBigQuantity(true);
      setMessage(
        t(
          `الكمية كبيرة بالنسبة لوحدة ${unitName(unit)}: هتتسجل في المخزون ${conversionPreview.baseLabel}. راجع الوحدة، ولو الكمية صح اضغط تأكيد الإضافة.`,
          `This quantity is large for ${unitName(unit)}: it will be stored as ${conversionPreview.baseLabel}. Check the unit, then press Confirm Add if it is right.`,
        ),
      );
      return;
    }

    setConfirmBigQuantity(false);
    addItemMutation.mutate();
  };

  const previewCorrectionMutation = useMutation({
    mutationFn: async () => {
      if (!correctionItemId) throw new Error(t("اختر بندًا أولاً", "Pick a line first"));
      const { data, error } = await (supabase as any).rpc("preview_purchase_invoice_line_correction", {
        _purchase_item: correctionItemId,
        _quantity: Number(correctionQuantity),
        _unit_cost: Number(correctionUnitCost),
        _reason: correctionReason || "preview",
      });
      if (error) throw error;
      return data as CorrectionImpact;
    },
    onSuccess: (data) => {
      setCorrectionImpact(data);
      setCorrectionMessage("");
    },
    onError: (error: Error) => {
      setCorrectionImpact(null);
      setCorrectionMessage(error.message);
    },
  });

  const applyCorrectionMutation = useMutation({
    mutationFn: async () => {
      if (!correctionItemId) throw new Error(t("اختر بندًا أولاً", "Pick a line first"));
      if (correctionReason.trim().length < 3) throw new Error(t("اكتب سبب التعديل", "Write the reason for the change"));
      const { data, error } = await (supabase as any).rpc("apply_purchase_invoice_line_correction", {
        _purchase_item: correctionItemId,
        _quantity: Number(correctionQuantity),
        _unit_cost: Number(correctionUnitCost),
        _reason: correctionReason,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      setCorrectionMessage(t("تم تصحيح البند وتحديث الطبقة والتكلفة والوصفات", "Line corrected; layer, cost and recipes updated"));
      setCorrectionImpact(null);
      setCorrectionItemId(null);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ["purchase-edits"] });
    },
    onError: (error: Error) => setCorrectionMessage(error.message),
  });

  const removeLineMutation = useMutation({
    mutationFn: async () => {
      if (!correctionItemId) throw new Error(t("اختر بندًا أولاً", "Pick a line first"));
      if (correctionReason.trim().length < 3) throw new Error(t("اكتب سبب الحذف", "Write the reason for removing it"));
      const { data, error } = await (supabase as any).rpc("remove_purchase_invoice_line", {
        _purchase_item: correctionItemId,
        _reason: correctionReason,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      setCorrectionMessage(t("تم حذف البند من الفاتورة", "Line removed from the invoice"));
      setCorrectionItemId(null);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ["purchase-edits"] });
    },
    onError: (error: Error) => setCorrectionMessage(error.message),
  });

  const startCorrection = (item: { id: string; quantity: number | string; unit_cost: number | string }) => {
    setCorrectionItemId(item.id);
    setCorrectionQuantity(String(item.quantity));
    setCorrectionUnitCost(String(item.unit_cost));
    setCorrectionReason("");
    setCorrectionImpact(null);
    setCorrectionMessage("");
  };

  const receiveMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPurchase || selectedPurchase.status !== "draft")
        throw new Error(t("الفاتورة ليست مسودة", "Invoice is not a draft"));

      if (purchaseItems.length === 0)
        throw new Error(t("أضف خامة واحدة على الأقل قبل الاستلام", "Add at least one ingredient before receiving"));

      const { data, error } = await supabase
        .from("purchases")
        .update({ status: "received" })
        .eq("id", selectedPurchase.id)
        .eq("tenant_id", tenantId)
        .eq("status", "draft")
        .select("id")
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        throw new Error(
          t(
            "لم يتم استلام الفاتورة. تحقق من صلاحياتك أو حدّث الصفحة لأن حالة الفاتورة ربما تغيرت.",
            "Invoice was not received. Check your permissions or refresh the page; its status may have changed.",
          ),
        );
      }
    },
    onSuccess: async () => {
      setMessage(t("تم استلام الفاتورة وتسجيل الكميات في المخزون", "Invoice received and quantities added to inventory"));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const totalsMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPurchase || selectedPurchase.status !== "draft") throw new Error(t("لا يمكن تعديل فاتورة محفوظة", "Saved invoices cannot be edited"));
      const discount = Number(discountAmount || 0);
      const tax = Number(taxAmount || 0);
      if (!Number.isFinite(discount) || discount < 0 || !Number.isFinite(tax) || tax < 0) throw new Error(t("راجع قيمة الخصم والضريبة", "Check discount and tax values"));
      const subtotal = Number((selectedPurchase as any).subtotal_amount ?? selectedPurchase.total_amount);
      if (discount > subtotal) throw new Error(t("الخصم أكبر من إجمالي الأصناف", "Discount exceeds the items subtotal"));
      const { error } = await (supabase as any).from("purchases")
        .update({ discount_amount: discount, tax_amount: tax })
        .eq("id", selectedPurchase.id).eq("tenant_id", tenantId).eq("status", "draft");
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage(t("تم تحديث إجمالي الفاتورة", "Invoice totals updated"));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const paymentMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPurchase || selectedPurchase.status !== "received" || !isApprover) throw new Error(t("سداد الفواتير المحفوظة متاح للمالك أو المدير", "Only the owner or manager can pay saved invoices"));
      const amount = Number(paymentAmount);
      const remaining = Number(selectedPurchase.total_amount) - Number(selectedPurchaseData?.paid_amount ?? 0);
      if (!Number.isFinite(amount) || amount <= 0 || amount > remaining) throw new Error(t("قيمة الدفعة غير صحيحة أو أكبر من المتبقي", "Invalid payment amount or greater than remaining balance"));
      if (paymentSource === "cash_session" && !cashSessionId) throw new Error(t("اختار الوردية المفتوحة", "Select an open cash shift"));
      const { error } = await (supabase as any).from("purchase_payments").insert({
        tenant_id: tenantId,
        purchase_id: selectedPurchase.id,
        branch_id: selectedPurchase.branch_id,
        amount,
        source_type: paymentSource,
        payment_method: paymentMethod,
        cash_session_id: paymentSource === "cash_session" ? cashSessionId : null,
        notes: paymentNotes.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setPaymentAmount("");
      setPaymentNotes("");
      setMessage(t("تم تسجيل الدفعة وتحديث المتبقي", "Payment recorded and balance updated"));
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["purchase-payments", selectedPurchaseId] }),
      ]);
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const attachmentMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPurchase || !attachmentFiles.length) throw new Error(t("اختار صور أو ملفات أولاً", "Select images or files first"));
      for (const file of attachmentFiles) {
        if (file.size <= 0 || file.size > 15 * 1024 * 1024) throw new Error(t("الحد الأقصى لحجم الملف 15 ميجابايت", "Each file must be 15 MB or smaller"));
        if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.type)) throw new Error(t("نوع الملف غير مدعوم", "Unsupported file type"));
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
        const path = tenantId + "/" + selectedPurchase.id + "/" + crypto.randomUUID() + "-" + safeName;
        const { error: uploadError } = await supabase.storage.from("purchase-invoices").upload(path, file, { contentType: file.type, upsert: false });
        if (uploadError) throw uploadError;
        const { error: rowError } = await (supabase as any).from("purchase_attachments").insert({
          tenant_id: tenantId,
          purchase_id: selectedPurchase.id,
          storage_path: path,
          file_name: file.name,
          content_type: file.type,
          file_size_bytes: file.size,
        });
        if (rowError) {
          await supabase.storage.from("purchase-invoices").remove([path]);
          throw rowError;
        }
      }
    },
    onSuccess: async () => {
      setAttachmentFiles([]);
      setMessage(t("تم إرفاق الملفات بالفاتورة", "Files attached to invoice"));
      await queryClient.invalidateQueries({ queryKey: ["purchase-attachments", selectedPurchaseId] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const createSupplierReturnMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPurchase || selectedPurchase.status !== "received") throw new Error(t("المرتجع متاح للفواتير المحفوظة فقط", "Returns are available for saved invoices only"));
      if (!isApprover) throw new Error(t("إنشاء المرتجع واعتماده متاح للمالك أو المدير", "Only the owner or manager can create and approve returns"));
      if (!returnReason.trim() || returnReason.trim().length < 3) throw new Error(t("اكتب سبب المرتجع", "Enter a return reason"));
      const returnedLine = purchaseItems.find((item: any) => item.ingredient_id === returnIngredientId);
      const returnedQty = Number(returnQuantity);
      if (!returnedLine || !Number.isFinite(returnedQty) || returnedQty <= 0) throw new Error(t("اختار صنفًا وكمية مرتجعة صحيحة", "Select a valid returned item and quantity"));
      if (returnType === "exchange" && (!replacementIngredientId || Number(replacementQuantity) <= 0 || Number(replacementUnitCost) < 0)) throw new Error(t("أكمل بيانات الصنف البديل", "Complete the replacement item details"));
      const { data: header, error: headerError } = await (supabase as any).from("supplier_returns").insert({
        tenant_id: tenantId,
        branch_id: selectedPurchase.branch_id,
        supplier_id: selectedPurchase.supplier_id,
        purchase_id: selectedPurchase.id,
        operation_type: returnType,
        reason: returnReason.trim(),
      }).select("id").single();
      if (headerError) throw headerError;
      const { error: returnedError } = await (supabase as any).from("supplier_return_items").insert({
        tenant_id: tenantId,
        return_id: header.id,
        ingredient_id: returnIngredientId,
        item_type: "returned",
        quantity: returnedQty,
        unit_cost: Number(returnedLine.unit_cost),
      });
      if (returnedError) throw returnedError;
      if (returnType === "exchange") {
        const { error: replacementError } = await (supabase as any).from("supplier_return_items").insert({
          tenant_id: tenantId,
          return_id: header.id,
          ingredient_id: replacementIngredientId,
          item_type: "replacement",
          quantity: Number(replacementQuantity),
          unit_cost: Number(replacementUnitCost),
        });
        if (replacementError) throw replacementError;
      }
      return header.id as string;
    },
    onSuccess: async () => {
      setReturnReason("");
      setReturnQuantity("");
      setReplacementQuantity("");
      setMessage(t("تم تسجيل المرتجع كمسودة. راجعه ثم اعتمده.", "Return draft created. Review and approve it."));
      await queryClient.invalidateQueries({ queryKey: ["supplier-returns", selectedPurchaseId] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const reviewSupplierReturnMutation = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      if (!isApprover) throw new Error(t("اعتماد المرتجعات متاح للمالك أو المدير فقط", "Only the owner or manager can review returns"));
      const { error } = await (supabase as any).rpc("review_supplier_return", {
        _return: id,
        _approve: approve,
        _review_notes: null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage(t("تمت مراجعة المرتجع وتحديث المخزون والحسابات", "Return reviewed; stock and accounts updated"));
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ["supplier-returns", selectedPurchaseId] })]);
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const cancelMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPurchase || !isApprover) throw new Error(t("الإلغاء متاح للمالك أو المدير فقط", "Only the owner or manager can cancel invoices"));
      if (cancellationReason.trim().length < 3) throw new Error(t("اكتب سبب الإلغاء", "Enter a cancellation reason"));
      const { error } = await (supabase as any).from("purchases")
        .update({ status: "cancelled", cancellation_reason: cancellationReason.trim() })
        .eq("id", selectedPurchase.id).eq("tenant_id", tenantId)
        .in("status", ["draft", "received"]);
      if (error) throw error;
    },
    onSuccess: async () => {
      setCancellationReason("");
      setMessage(t("تم إلغاء الفاتورة بحركات عكسية مع الاحتفاظ بسجلها", "Invoice cancelled with reversal entries; its history was preserved"));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const draftCount = purchases.filter((p) => p.status === "draft").length;
  const receivedCount = purchases.filter((p) => p.status === "received").length;

  // One row per purchase invoice for the accountant: what was owed, what was
  // paid, and what the supplier still owes back as credit.
  function exportPurchasesCsv() {
    const today = new Date().toISOString().slice(0, 10);
    csvDownload(
      `purchases-${today}.csv`,
      ["تاريخ الفاتورة", "رقم الفاتورة", "المورد", "الفرع", "قبل الخصم", "الخصم", "الضريبة", "الإجمالي", "المدفوع", "رصيد المورد", "الحالة"],
      purchases.map((purchase) => {
        const row = purchase as unknown as {
          invoice_date?: string | null;
          reference_number?: string | null;
          created_at?: string | null;
          subtotal_amount?: number | null;
          discount_amount?: number | null;
          tax_amount?: number | null;
          total_amount?: number | null;
          paid_amount?: number | null;
          supplier_credit_amount?: number | null;
          status: string;
          supplier?: { name?: string | null } | null;
          branch?: { name?: string | null } | null;
        };
        return [
          row.invoice_date ?? String(row.created_at ?? "").slice(0, 10),
          row.reference_number ?? "",
          row.supplier?.name ?? "",
          row.branch?.name ?? "",
          money2(row.subtotal_amount),
          money2(row.discount_amount),
          money2(row.tax_amount),
          money2(row.total_amount),
          money2(row.paid_amount),
          money2(row.supplier_credit_amount),
          statusName(row.status),
        ];
      }),
    );
  }

  return (
      <div className="space-y-6" dir={direction}>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{t("كل الفواتير", "All invoices")}</p>
            <p className="mt-2 text-2xl font-bold">{purchases.length}</p>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{t("فواتير مسودة", "Draft invoices")}</p>
            <p className="mt-2 text-2xl font-bold">{draftCount}</p>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{t("فواتير مستلمة", "Received invoices")}</p>
            <p className="mt-2 text-2xl font-bold">{receivedCount}</p>
          </div>
        </div>

        <section className="rounded-xl border bg-card p-4">
          <h2 className="mb-4 text-lg font-bold">{t("إنشاء فاتورة شراء جديدة", "Create New Purchase Invoice")}</h2>

          {!membership?.branch_id && branches.length > 1 && (
            <div className="mb-3">
              <label className="mb-2 block text-sm font-medium">{t("الفرع", "Branch")}</label>
              <select value={branchId} onChange={(e) => setBranchChoice(e.target.value)} className="w-full rounded-lg border bg-background p-3">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium">{t("المورد", "Supplier")}</label>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-lg border bg-background p-3">
                <option value="">{t("بدون مورد محدد", "No specific supplier")}</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">{t("تاريخ الفاتورة", "Invoice Date")}</label>
              <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className="w-full rounded-lg border bg-background p-3" />
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">{t("رقم الفاتورة", "Invoice Number")}</label>
              <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder={t("رقم فاتورة المورد", "Supplier invoice number")} className="w-full rounded-lg border bg-background p-3" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-2 block text-sm font-medium">{t("ملاحظات", "Notes")}</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("ملاحظات اختيارية", "Optional notes")} className="w-full rounded-lg border bg-background p-3" />
            </div>
          </div>

          <button type="button" disabled={!branchId || createMutation.isPending} onClick={() => { setMessage(""); createMutation.mutate(); }} className="mt-4 w-full rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50 sm:w-auto">
            {createMutation.isPending ? t("جارٍ الإنشاء...", "Creating...") : t("إنشاء فاتورة", "Create Invoice")}
          </button>
        </section>

        <div className="grid items-start gap-5 lg:grid-cols-[0.85fr_1.5fr]">
          <section className="rounded-xl border bg-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">{t("سجل الفواتير", "Invoice History")}</h2>
              <button
                type="button"
                onClick={exportPurchasesCsv}
                disabled={purchases.length === 0}
                className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {t("تصدير CSV", "Export CSV")}
              </button>
            </div>

            {isLoading ? (
              <p className="p-4 text-center text-muted-foreground">{t("جارٍ التحميل...", "Loading...")}</p>
            ) : purchases.length === 0 ? (
              <p className="p-4 text-center text-muted-foreground">{t("لا توجد فواتير حتى الآن.", "No invoices yet.")}</p>
            ) : (
              <div className="space-y-2">
                {purchases.map((purchase) => (
                  <button key={purchase.id} type="button" onClick={() => {
                    setSelectedPurchaseId(purchase.id);
                    setDiscountAmount(String((purchase as any).discount_amount ?? 0));
                    setTaxAmount(String((purchase as any).tax_amount ?? 0));
                    setMessage("");
                  }} className={`w-full rounded-lg border p-3 text-start ${selectedPurchaseId === purchase.id ? "border-primary bg-primary/5" : "bg-background"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <strong>{purchase.reference_number || t("فاتورة بدون رقم", "Unnumbered invoice")}</strong>
                      <span className="text-xs text-muted-foreground">{statusName(purchase.status)}</span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {purchase.supplier?.name || t("بدون مورد", "No supplier")} · {purchase.branch?.name || ""}
                    </p>
                    {(purchase as any).invoice_date && <p className="mt-1 text-xs text-muted-foreground">{t("تاريخ الفاتورة:", "Invoice date:")} {(purchase as any).invoice_date}</p>}
                    <p className="mt-1 font-semibold">
                      {Number(purchase.total_amount).toLocaleString(numberLocale)} {t("ج.م", "EGP")}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border bg-card p-4">
            {!selectedPurchase ? (
              <p className="py-12 text-center text-muted-foreground">{t("اختار فاتورة من السجل لعرض تفاصيلها.", "Select an invoice from the history to view its details.")}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold">{selectedPurchase.reference_number || t("فاتورة شراء", "Purchase Invoice")}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{selectedPurchase.supplier?.name || t("بدون مورد", "No supplier")}</p>
                    {(selectedPurchase as any).invoice_date && <p className="mt-1 text-xs text-muted-foreground">{t("تاريخ الفاتورة:", "Invoice date:")} {(selectedPurchase as any).invoice_date}</p>}
                  </div>
                  <span className="rounded-full bg-muted px-3 py-1 text-sm">{statusName(selectedPurchase.status)}</span>
                </div>

                {selectedPurchase.status === "draft" && (
                  <div className="my-5 rounded-lg border p-3">
                    <h3 className="mb-3 font-semibold">{t("إضافة خامة للفاتورة", "Add Ingredient to Invoice")}</h3>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <label className="mb-2 block text-sm font-medium">{t("الخامة", "Ingredient")}</label>
                        <select value={ingredientId} onChange={(e) => {
                          const id = e.target.value;
                          setIngredientId(id);
                          const item = ingredients.find((i) => i.id === id);
                          if (item) setUnit(item.purchase_unit || item.base_unit);
                          setConfirmBigQuantity(false);
                        }} className="w-full rounded-lg border bg-background p-3">
                          <option value="">{t("اختار الخامة", "Select ingredient")}</option>
                          {ingredients.filter((i) => i.is_active).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                        </select>
                      </div>

                      <div>
                        <label className="mb-2 block text-sm font-medium">{t(`الكمية المشتراة (${unitName(unit)})`, `Purchased Quantity (${unitName(unit)})`)}</label>
                        <input type="number" min="0.001" step="0.001" value={quantity} onChange={(e) => { setQuantity(e.target.value); setConfirmBigQuantity(false); }} placeholder={t("مثال: 2", "Example: 2")} className="w-full rounded-lg border bg-background p-3" />
                      </div>

                      <div>
                        <label className="mb-2 block text-sm font-medium">{t("وحدة الشراء", "Purchase Unit")}</label>
                        <select value={unit} onChange={(e) => { setUnit(e.target.value); setConfirmBigQuantity(false); }} className="w-full rounded-lg border bg-background p-3">
                          {compatibleUnits.map((u) => <option key={u.code} value={u.code}>{unitName(u.code)}</option>)}
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-2 block text-sm font-medium">{t("إجمالي سعر الكمية بالجنيه", "Total Quantity Price (EGP)")}</label>
                        <input type="number" min="0" step="0.01" value={totalPrice} onChange={(e) => { setTotalPrice(e.target.value); setConfirmBigQuantity(false); }} placeholder="720" className="w-full rounded-lg border bg-background p-3" />
                      </div>

                      <div className="rounded-lg bg-muted/50 p-3 text-sm sm:col-span-2">
                        {conversionPreview ? (
                          <>
                            <p className="font-medium">
                              {t("هيتسجل في المخزون:", "Will be stored in inventory as:")}{" "}
                              {conversionPreview.baseLabel}
                            </p>
                            {conversionPreview.costLabel && (
                              <p className="mt-1 text-muted-foreground">{conversionPreview.costLabel}</p>
                            )}
                          </>
                        ) : (
                          <p className="text-muted-foreground">
                            {t("اختار الخامة والكمية لعرض التحويل لوحدة المخزون.", "Pick the ingredient and quantity to see the inventory conversion.")}
                          </p>
                        )}
                      </div>
                    </div>

                    {selectedIngredient && (
                      <p className="mt-3 text-xs text-muted-foreground">
                        {t("وحدة المخزون الأساسية:", "Base inventory unit:")} {unitName(selectedIngredient.base_unit)}
                      </p>
                    )}

                    <button type="button" disabled={!ingredientId || !quantity || totalPrice === "" || addItemMutation.isPending} onClick={submitLine} className="mt-3 w-full rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50">
                      {addItemMutation.isPending
                        ? t("جارٍ الإضافة...", "Adding...")
                        : confirmBigQuantity
                          ? t("تأكيد الإضافة", "Confirm Add")
                          : t("إضافة الخامة", "Add Ingredient")}
                    </button>
                  </div>
                )}

                <h3 className="mb-3 font-semibold">{t("أصناف الفاتورة", "Invoice Items")}</h3>

                {itemsLoading ? (
                  <p className="p-4 text-center text-muted-foreground">{t("جارٍ تحميل الأصناف...", "Loading items...")}</p>
                ) : purchaseItems.length === 0 ? (
                  <p className="rounded-lg bg-muted p-4 text-center text-muted-foreground">{t("لم تتم إضافة خامات لهذه الفاتورة.", "No ingredients have been added to this invoice.")}</p>
                ) : (
                  <div className="space-y-2">
                    {purchaseItems.map((item) => (
                      <div key={item.id} className="rounded-lg border p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <strong>{item.ingredient?.name || t("خامة", "Ingredient")}</strong>
                            <p className="mt-1 text-sm text-muted-foreground">
                              {Number(item.quantity).toLocaleString(numberLocale)} {unitName(item.ingredient?.base_unit || "")}
                              {" · "}
                              {Number(item.unit_cost).toLocaleString(numberLocale, { maximumFractionDigits: 4 })}{" "}
                              {t("للوحدة", "per unit")}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <strong>
                              {Number((item as typeof item & { purchase_total?: number | null }).purchase_total ?? item.line_total ?? 0).toLocaleString(numberLocale)} {t("ج.م", "EGP")}
                            </strong>
                            {selectedPurchase.status === "received" && isApprover && (
                              <button
                                type="button"
                                onClick={() => startCorrection(item as { id: string; quantity: number; unit_cost: number })}
                                className="rounded-lg border px-3 py-1 text-xs font-semibold"
                              >
                                {t("تصحيح", "Correct")}
                              </button>
                            )}
                          </div>
                        </div>

                        {correctionItemId === item.id && (
                          <div className="mt-3 grid gap-3 rounded-lg bg-muted p-3 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-sm font-medium">{t("الكمية", "Quantity")}</label>
                              <input
                                type="number"
                                min="0"
                                step="0.001"
                                value={correctionQuantity}
                                onChange={(event) => {
                                  setCorrectionQuantity(event.target.value);
                                  setCorrectionImpact(null);
                                }}
                                className="w-full rounded-lg border bg-background p-2"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-sm font-medium">{t("سعر الوحدة", "Unit price")}</label>
                              <input
                                type="number"
                                min="0"
                                step="0.0001"
                                value={correctionUnitCost}
                                onChange={(event) => {
                                  setCorrectionUnitCost(event.target.value);
                                  setCorrectionImpact(null);
                                }}
                                className="w-full rounded-lg border bg-background p-2"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="mb-1 block text-sm font-medium">{t("سبب التعديل", "Reason")}</label>
                              <input
                                type="text"
                                value={correctionReason}
                                onChange={(event) => setCorrectionReason(event.target.value)}
                                placeholder={t("مثال: سعر الكوب في الفاتورة غلط", "e.g. the cup price on this invoice is wrong")}
                                className="w-full rounded-lg border bg-background p-2"
                              />
                            </div>

                            {correctionImpact?.recipes?.length ? (
                              <div className="rounded-lg border bg-background p-2 text-sm sm:col-span-2">
                                <p className="font-semibold">{t("الأثر قبل الحفظ", "Impact before saving")}</p>
                                <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                                  {correctionImpact.recipes.map((recipe) => (
                                    <li key={recipe.recipe_id}>
                                      {recipe.name}: {Number(recipe.before).toLocaleString(numberLocale, { maximumFractionDigits: 4 })}{" → "}
                                      {Number(recipe.after).toLocaleString(numberLocale, { maximumFractionDigits: 4 })}
                                    </li>
                                  ))}
                                </ul>
                                {Number(correctionImpact.consumed ?? 0) > 0 && (
                                  <p className="mt-2 text-xs text-amber-700">
                                    {t(
                                      `تم استهلاك ${Number(correctionImpact.consumed).toLocaleString(numberLocale)} من هذا البند؛ التصحيح يسري على المتبقي فقط ولن يعيد كتابة مبيعات سابقة.`,
                                      `${Number(correctionImpact.consumed).toLocaleString(numberLocale)} of this line has already been used; the correction applies to what remains and never rewrites past sales.`,
                                    )}
                                  </p>
                                )}
                              </div>
                            ) : null}

                            {correctionMessage && <p className="text-sm text-amber-700 sm:col-span-2">{correctionMessage}</p>}

                            <div className="flex flex-wrap gap-2 sm:col-span-2">
                              <button
                                type="button"
                                onClick={() => previewCorrectionMutation.mutate()}
                                disabled={previewCorrectionMutation.isPending || !correctionQuantity || correctionUnitCost === ""}
                                className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50"
                              >
                                {previewCorrectionMutation.isPending ? t("جارٍ الحساب...", "Checking...") : t("اعرض الأثر", "Show impact")}
                              </button>
                              <button
                                type="button"
                                onClick={() => applyCorrectionMutation.mutate()}
                                disabled={applyCorrectionMutation.isPending || !correctionQuantity || correctionUnitCost === ""}
                                className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                              >
                                {applyCorrectionMutation.isPending ? t("جارٍ الحفظ...", "Saving...") : t("حفظ التصحيح", "Save correction")}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeLineMutation.mutate()}
                                disabled={removeLineMutation.isPending}
                                className="rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-50"
                              >
                                {removeLineMutation.isPending ? t("جارٍ الحذف...", "Removing...") : t("حذف البند", "Remove line")}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCorrectionItemId(null);
                                  setCorrectionImpact(null);
                                  setCorrectionMessage("");
                                }}
                                className="rounded-lg border px-3 py-2 text-sm"
                              >
                                {t("إغلاق", "Close")}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {selectedPurchase.status === "received" && isApprover && editHistory.length > 0 && (
                  <details className="mt-3 rounded-lg border p-3 text-sm">
                    <summary className="cursor-pointer font-semibold">
                      {t("سجل تعديلات الفاتورة", "Invoice edit history")} ({editHistory.length})
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {editHistory.map((entry) => {
                        const before = entry.before_data ?? {};
                        const after = entry.after_data ?? {};
                        const removed = Boolean(after["removed"]);
                        return (
                          <li key={entry.id} className="rounded-lg bg-muted p-2">
                            <div className="font-medium">{entry.summary}</div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {new Date(entry.created_at).toLocaleString(numberLocale)}
                            </div>
                            <div className="mt-1 text-xs">
                              {removed
                                ? t("تم حذف البند", "Line removed")
                                : `${t("قبل", "Before")}: ${Number(before["quantity"] ?? 0).toLocaleString(numberLocale)} × ${Number(before["unit_cost"] ?? 0).toFixed(4)} — ${t("بعد", "After")}: ${Number(after["quantity"] ?? 0).toLocaleString(numberLocale)} × ${Number(after["unit_cost"] ?? 0).toFixed(4)}`}
                              {typeof after["reason"] === "string" && after["reason"] ? ` · ${String(after["reason"])}` : ""}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                )}

                {selectedPurchase.status === "draft" && (
                  <div className="my-4 grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-2 block text-sm font-medium">{t("الخصم بالجنيه", "Discount (EGP)")}</label>
                      <input type="number" min="0" step="0.01" value={discountAmount} onChange={(e) => setDiscountAmount(e.target.value)} className="w-full rounded-lg border bg-background p-3" />
                    </div>
                    <div>
                      <label className="mb-2 block text-sm font-medium">{t("الضريبة بالجنيه", "Tax (EGP)")}</label>
                      <input type="number" min="0" step="0.01" value={taxAmount} onChange={(e) => setTaxAmount(e.target.value)} className="w-full rounded-lg border bg-background p-3" />
                    </div>
                    <button type="button" onClick={() => totalsMutation.mutate()} disabled={totalsMutation.isPending} className="rounded-lg border p-3 font-semibold sm:col-span-2">
                      {totalsMutation.isPending ? t("جارٍ تحديث الإجمالي...", "Updating totals...") : t("حفظ الخصم والضريبة", "Save discount and tax")}
                    </button>
                  </div>
                )}

                <div className="mt-4 flex items-center justify-between rounded-lg bg-muted p-4">
                  <strong>{t("إجمالي الفاتورة", "Invoice Total")}</strong>
                  <strong className="text-lg">
                    {Number(selectedPurchase.total_amount).toLocaleString(numberLocale)} {t("ج.م", "EGP")}
                  </strong>
                </div>

                <div className="mt-3 rounded-lg border p-3">
                  <div className="flex justify-between gap-2 text-sm">
                    <span>{t("المدفوع", "Paid")}</span>
                    <strong>{Number(selectedPurchaseData?.paid_amount ?? 0).toLocaleString(numberLocale)} {t("ج.م", "EGP")}</strong>
                  </div>
                  <div className="mt-2 flex justify-between gap-2 text-sm">
                    <span>{t("المتبقي", "Remaining")}</span>
                    <strong>{Math.max(0, Number(selectedPurchase.total_amount) - Number(selectedPurchaseData?.paid_amount ?? 0)).toLocaleString(numberLocale)} {t("ج.م", "EGP")}</strong>
                  </div>
                </div>

                {selectedPurchase.status === "received" && isApprover && Number(selectedPurchase.total_amount) > Number(selectedPurchaseData?.paid_amount ?? 0) && (
                  <div className="mt-4 space-y-3 rounded-lg border p-3">
                    <h3 className="font-semibold">{t("تسجيل دفعة للمورد", "Record Supplier Payment")}</h3>
                    <input type="number" min="0.01" step="0.01" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} placeholder={t("قيمة الدفعة", "Payment amount")} className="w-full rounded-lg border bg-background p-3" />
                    <select value={paymentSource} onChange={(e) => setPaymentSource(e.target.value)} className="w-full rounded-lg border bg-background p-3">
                      <option value="cash_session">{t("درج الكاشير / الوردية", "Cash drawer / shift")}</option>
                      <option value="cafe_treasury">{t("خزنة الكافيه", "Cafe treasury")}</option>
                      <option value="bank_account">{t("حساب بنكي", "Bank account")}</option>
                      <option value="wallet">{t("محفظة إلكترونية", "E-wallet")}</option>
                      <option value="owner_personal">{t("أموال صاحب الكافيه الشخصية", "Owner personal funds")}</option>
                      <option value="other">{t("مصدر آخر", "Other source")}</option>
                    </select>
                    {paymentSource === "cash_session" && (
                      <select value={cashSessionId} onChange={(e) => setCashSessionId(e.target.value)} className="w-full rounded-lg border bg-background p-3">
                        <option value="">{t("اختار الوردية المفتوحة", "Select open shift")}</option>
                        {openCashSessions.map((session) => <option key={session.id} value={session.id}>{new Date(session.opened_at).toLocaleString(numberLocale)}</option>)}
                      </select>
                    )}
                    <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="w-full rounded-lg border bg-background p-3">
                      <option value="cash">{t("نقدي", "Cash")}</option>
                      <option value="card">{t("بطاقة", "Card")}</option>
                      <option value="wallet">{t("محفظة", "Wallet")}</option>
                      <option value="bank_transfer">{t("تحويل بنكي", "Bank transfer")}</option>
                      <option value="other">{t("أخرى", "Other")}</option>
                    </select>
                    <input value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)} placeholder={t("ملاحظات أو رقم مرجعي", "Notes or payment reference")} className="w-full rounded-lg border bg-background p-3" />
                    <button type="button" disabled={paymentMutation.isPending || !paymentAmount} onClick={() => paymentMutation.mutate()} className="w-full rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50">
                      {paymentMutation.isPending ? t("جارٍ تسجيل الدفعة...", "Recording payment...") : t("تسجيل الدفعة", "Record Payment")}
                    </button>
                    {purchasePayments.map((payment: any) => (
                      <div key={payment.id} className="flex justify-between gap-2 border-t pt-2 text-sm">
                        <span>{payment.source_type} · {new Date(payment.paid_at).toLocaleDateString(numberLocale)}</span>
                        <strong>{Number(payment.amount).toLocaleString(numberLocale)} {t("ج.م", "EGP")}</strong>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-4 space-y-3 rounded-lg border p-3">
                  <h3 className="font-semibold">{t("صور ومستندات الفاتورة", "Invoice Photos & Documents")}</h3>
                  <label className="block text-sm font-medium">{t("التصوير بالكاميرا", "Take a photo")}</label>
                  <input type="file" accept="image/*" capture="environment" onChange={(e) => setAttachmentFiles((current) => [...current, ...Array.from(e.target.files ?? [])])} className="w-full text-sm" />
                  <label className="block text-sm font-medium">{t("رفع من المعرض أو الملفات (متعدد)", "Upload from gallery or files (multiple)")}</label>
                  <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setAttachmentFiles((current) => [...current, ...Array.from(e.target.files ?? [])])} className="w-full text-sm" />
                  <button type="button" disabled={!attachmentFiles.length || attachmentMutation.isPending} onClick={() => attachmentMutation.mutate()} className="w-full rounded-lg border p-3 font-semibold disabled:opacity-50">
                    {attachmentMutation.isPending ? t("جارٍ رفع الملفات...", "Uploading...") : t("إرفاق الصور والملفات", "Attach photos and files")}
                  </button>
                  {purchaseAttachments.map((file: any) => (
                    <a key={file.id} href={file.signedUrl} target="_blank" rel="noreferrer" className="block rounded-lg bg-muted p-3 text-sm underline">
                      {file.content_type?.startsWith("image/") ? (
                        <img src={file.signedUrl} alt={file.file_name} className="mb-2 max-h-48 w-full rounded-lg object-contain" />
                      ) : null}
                      {file.file_name}
                    </a>
                  ))}
                </div>

                {selectedPurchase.status === "received" && (
                  <div className="mt-5 space-y-3 rounded-lg border p-3">
                    <h3 className="font-semibold">{t("مرتجع أو استبدال من المورد", "Supplier Return or Exchange")}</h3>
                    <select value={returnType} onChange={(e) => setReturnType(e.target.value)} className="w-full rounded-lg border bg-background p-3">
                      <option value="return">{t("مرتجع للمورد", "Return to supplier")}</option>
                      <option value="exchange">{t("استبدال بصنف آخر", "Exchange for another item")}</option>
                    </select>
                    <select value={returnIngredientId} onChange={(e) => setReturnIngredientId(e.target.value)} className="w-full rounded-lg border bg-background p-3">
                      <option value="">{t("اختار الصنف المرتجع من الفاتورة", "Select returned invoice item")}</option>
                      {purchaseItems.map((item: any) => <option key={item.id} value={item.ingredient_id}>{item.ingredient?.name ?? item.ingredient_id}</option>)}
                    </select>
                    <input type="number" min="0.001" step="0.001" value={returnQuantity} onChange={(e) => setReturnQuantity(e.target.value)} placeholder={t("كمية المرتجع", "Returned quantity")} className="w-full rounded-lg border bg-background p-3" />
                    {returnType === "exchange" && (
                      <>
                        <select value={replacementIngredientId} onChange={(e) => {
                          const id = e.target.value;
                          setReplacementIngredientId(id);
                          const item = ingredients.find((ingredient: any) => ingredient.id === id);
                          setReplacementUnitCost(String(item?.cost_per_base_unit ?? 0));
                        }} className="w-full rounded-lg border bg-background p-3">
                          <option value="">{t("اختار الصنف البديل", "Select replacement item")}</option>
                          {ingredients.filter((item: any) => item.is_active).map((item: any) => <option key={item.id} value={item.id}>{item.name}</option>)}
                        </select>
                        <input type="number" min="0.001" step="0.001" value={replacementQuantity} onChange={(e) => setReplacementQuantity(e.target.value)} placeholder={t("كمية الصنف البديل", "Replacement quantity")} className="w-full rounded-lg border bg-background p-3" />
                        <input type="number" min="0" step="0.0001" value={replacementUnitCost} onChange={(e) => setReplacementUnitCost(e.target.value)} placeholder={t("تكلفة وحدة الصنف البديل", "Replacement unit cost")} className="w-full rounded-lg border bg-background p-3" />
                      </>
                    )}
                    <input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder={t("سبب المرتجع أو الاستبدال", "Return or exchange reason")} className="w-full rounded-lg border bg-background p-3" />
                    <button type="button" disabled={!isApprover || createSupplierReturnMutation.isPending} onClick={() => createSupplierReturnMutation.mutate()} className="w-full rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50">
                      {createSupplierReturnMutation.isPending ? t("جارٍ تسجيل العملية...", "Saving return...") : t("تسجيل المرتجع كمسودة", "Create Return Draft")}
                    </button>
                    {supplierReturns.map((entry: any) => (
                      <div key={entry.id} className="rounded-lg border p-3">
                        <div className="flex flex-wrap justify-between gap-2 text-sm">
                          <strong>{entry.operation_type === "exchange" ? t("استبدال", "Exchange") : t("مرتجع", "Return")}</strong>
                          <span>{entry.status === "draft" ? t("مسودة بانتظار الاعتماد", "Pending approval") : entry.status === "approved" ? t("معتمد", "Approved") : t("مرفوض", "Rejected")}</span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{entry.reason}</p>
                        {entry.status === "approved" && (
                          <p className="mt-2 text-sm">
                            {t("رصيد دائن:", "Supplier credit:")} {Number(entry.supplier_credit_amount).toLocaleString(numberLocale)} ·
                            {t("مستحق للمورد:", "Due to supplier:")} {Number(entry.amount_due_to_supplier).toLocaleString(numberLocale)} {t("ج.م", "EGP")}
                          </p>
                        )}
                        {entry.status === "draft" && isApprover && (
                          <div className="mt-3 flex gap-2">
                            <button type="button" disabled={reviewSupplierReturnMutation.isPending} onClick={() => reviewSupplierReturnMutation.mutate({ id: entry.id, approve: true })} className="flex-1 rounded-lg bg-primary p-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{t("اعتماد", "Approve")}</button>
                            <button type="button" disabled={reviewSupplierReturnMutation.isPending} onClick={() => reviewSupplierReturnMutation.mutate({ id: entry.id, approve: false })} className="flex-1 rounded-lg border p-2 text-sm font-semibold disabled:opacity-50">{t("رفض", "Reject")}</button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {selectedPurchase.status !== "cancelled" && isApprover && (
                  <div className="mt-5 space-y-2 rounded-lg border border-destructive/40 p-3">
                    <h3 className="font-semibold">{t("إلغاء الفاتورة بحركة عكسية", "Cancel Invoice with Reversal")}</h3>
                    <input value={cancellationReason} onChange={(e) => { setCancellationReason(e.target.value); setConfirmCancel(false); }} placeholder={t("سبب الإلغاء (إجباري)", "Cancellation reason (required)")} className="w-full rounded-lg border bg-background p-3" />
                    <button type="button" disabled={cancelMutation.isPending || cancellationReason.trim().length < 3} onClick={() => {
                      if (!confirmCancel) {
                        setConfirmCancel(true);
                        setMessage(t(
                          "اضغط تاني لتأكيد الإلغاء: هيتعكس المخزون والمصروف، والفاتورة نفسها هتفضل في السجل.",
                          "Press again to confirm: stock and expense will be reversed and the invoice stays in the record.",
                        ));
                        return;
                      }
                      setConfirmCancel(false);
                      cancelMutation.mutate();
                    }} className="w-full rounded-lg border border-destructive p-3 font-semibold text-destructive disabled:opacity-50">
                      {cancelMutation.isPending
                        ? t("جارٍ الإلغاء...", "Cancelling...")
                        : confirmCancel
                          ? t("تأكيد إلغاء الفاتورة", "Confirm Cancellation")
                          : t("إلغاء الفاتورة", "Cancel Invoice")}
                    </button>
                    {Number(selectedPurchaseData?.supplier_credit_amount ?? 0) > 0 && (
                      <p className="text-sm">{t("رصيد دائن لدى المورد:", "Supplier credit:")} {Number(selectedPurchaseData?.supplier_credit_amount).toLocaleString(numberLocale)} {t("ج.م", "EGP")}</p>
                    )}
                  </div>
                )}

                {selectedPurchase.status === "draft" && isApprover && (
                  <button type="button" disabled={purchaseItems.length === 0 || receiveMutation.isPending} onClick={() => {
                    if (!confirmReceive) {
                      setConfirmReceive(true);
                      setMessage(t(
                        "اضغط تاني للحفظ: هتتضاف الكميات للمخزون، وقيمة الفاتورة كاملة هتتسجل في المصروفات، ومش هينفع تتعدل بعد كده.",
                        "Press again to save: stock will increase, the full invoice value will be recorded in Expenses, and it cannot be edited afterward.",
                      ));
                      return;
                    }
                    setConfirmReceive(false);
                    setMessage("");
                    receiveMutation.mutate();
                  }} className="mt-4 w-full rounded-lg bg-primary p-3 font-semibold text-primary-foreground disabled:opacity-50">
                    {receiveMutation.isPending ? t("جارٍ الحفظ...", "Saving...") : t("حفظ الفاتورة وإضافة المخزون", "Save Invoice & Post Stock")}
                  </button>
                )}
              </>
            )}
          </section>
        </div>

        {message && <p role="status" className="rounded-lg bg-muted p-3 text-sm">{message}</p>}
      </div>
  );
}
