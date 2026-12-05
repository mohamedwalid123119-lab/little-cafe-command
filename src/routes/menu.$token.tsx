import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Coffee, Minus, Plus, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { MENU_THEMES } from "@/lib/menu-themes";

type MenuVariant = { id: string; name: string; name_en: string | null; temperature: string; price: number };
type MenuProduct = {
  id: string;
  name: string;
  name_en: string | null;
  description: string | null;
  description_en: string | null;
  image_path: string | null;
  category_id: string | null;
  category_name: string | null;
  category_name_en: string | null;
  variants: MenuVariant[];
};
type PublicMenu = {
  tenant_name: string;
  branch_name: string;
  currency: string;
  table_label: string;
  template_key?: string;
  ordering_enabled?: boolean;
  categories: Array<{ id: string; name: string; name_en: string | null }>;
  products: MenuProduct[];
};
type CartLine = {
  variant_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  notes: string;
};

export const Route = createFileRoute("/menu/$token")({
  head: () => ({
    meta: [
      { title: "منيو الكافيه — CAFE OS" },
      { name: "description", content: "استعرض المنيو وأرسل طلبك مباشرة إلى الكافيه." },
    ],
  }),
  component: PublicMenuPage,
});

function PublicMenuPage() {
  const { token } = Route.useParams();
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const isArabic = language === "ar";
  const tr = (ar: string, en: string) => isArabic ? ar : en;
  const [categoryId, setCategoryId] = useState("all");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderNotes, setOrderNotes] = useState("");
  const [confirmation, setConfirmation] = useState<{ order_id: string; order_number: number | null; total: number; currency: string; table_label: string } | null>(null);

  const menuQuery = useQuery({
    queryKey: ["public-menu", token],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("get_public_menu", { _token: token });
      if (error) throw error;
      if (!data) throw new Error("Menu unavailable.");
      return data as PublicMenu;
    },
    retry: false,
    staleTime: 30_000,
  });

  const menu = menuQuery.data;
  const themeKey = menu?.template_key ?? "classic";
  const theme = MENU_THEMES[themeKey as keyof typeof MENU_THEMES] ?? MENU_THEMES.classic;
  const visibleProducts = useMemo(
    () => (menu?.products ?? []).filter((product) => categoryId === "all" || product.category_id === categoryId),
    [menu?.products, categoryId],
  );
  const cartTotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.unit_price * item.quantity, 0),
    [cart],
  );
  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const submitOrder = useMutation({
    mutationFn: async () => {
      if (!cart.length) throw new Error("أضف صنفًا واحدًا على الأقل.");
      const { data, error } = await (supabase as any).rpc("submit_public_menu_order", {
        _token: token,
        _items: cart.map((item) => ({
          variant_id: item.variant_id,
          quantity: item.quantity,
          notes: item.notes.trim() || null,
        })),
        _notes: orderNotes.trim() || null,
      });
      if (error) throw error;
      return data as { order_id: string; order_number: number | null; total: number; currency: string; table_label: string };
    },
    onSuccess: (data) => {
      setConfirmation(data);
      setCart([]);
      setOrderNotes("");
      toast.success(tr("تم إرسال طلبك إلى الكافيه.", "Your order has been sent to the cafe."));
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tr("تعذر إرسال الطلب.", "Could not submit your order.")),
  });

  function addVariant(product: MenuProduct, variant: MenuVariant) {
    const productTitle = isArabic ? product.name : product.name_en || product.name;
    const variantTitle = isArabic ? variant.name : variant.name_en || variant.name;
    const label = `${productTitle} · ${variantTitle}`;
    setCart((current) => {
      const existing = current.find((item) => item.variant_id === variant.id);
      if (existing) return current.map((item) => item.variant_id === variant.id ? { ...item, quantity: item.quantity + 1 } : item);
      return [...current, { variant_id: variant.id, name: label, unit_price: Number(variant.price), quantity: 1, notes: "" }];
    });
    toast.success(tr("تمت إضافة الصنف إلى السلة.", "Added to your cart."));
  }

  function changeQuantity(variantId: string, delta: number) {
    setCart((current) => current
      .map((item) => item.variant_id === variantId ? { ...item, quantity: item.quantity + delta } : item)
      .filter((item) => item.quantity > 0));
  }

  if (menuQuery.isLoading) {
    return <div dir={isArabic ? "rtl" : "ltr"} className="grid min-h-screen place-items-center bg-[#0b0b0d] p-6 text-white"><p>{tr("جارٍ تحميل المنيو...", "Loading menu...")}</p></div>;
  }

  if (menuQuery.isError || !menu) {
    return (
      <main dir={isArabic ? "rtl" : "ltr"} className="grid min-h-screen place-items-center bg-[#0b0b0d] p-6 text-white">
        <section className="w-full max-w-md rounded-3xl border border-[#6b542b] bg-[#151517] p-7 text-center">
          <Coffee className="mx-auto size-10 text-[#c9a45c]" />
          <h1 className="mt-4 text-2xl font-black">{tr("المنيو غير متاح", "Menu unavailable")}</h1>
          <p className="mt-2 text-sm leading-7 text-white/65">{menuQuery.error instanceof Error ? menuQuery.error.message : tr("قد يكون الرابط متوقفًا أو انتهت صلاحية الاشتراك.", "The link may be disabled or the subscription may have expired.")}</p>
        </section>
      </main>
    );
  }

  if (confirmation) {
    return (
      <main dir={isArabic ? "rtl" : "ltr"} className="grid min-h-screen place-items-center bg-[#0b0b0d] p-6 text-white">
        <section className="w-full max-w-md rounded-3xl border border-emerald-500/30 bg-[#151517] p-7 text-center">
          <div className="mx-auto grid size-16 place-items-center rounded-full bg-emerald-500/15 text-emerald-400"><UtensilsCrossed className="size-8" /></div>
          <h1 className="mt-4 text-2xl font-black">{tr("تم استلام طلبك", "Your order was received")}</h1>
          <p className="mt-2 text-white/65">{tr("طلبك وصل للكافيه وسيبدأ تجهيزه بعد مراجعته.", "The cafe received your order and will review it before preparation.")}</p>
          <div className={`mt-6 rounded-2xl bg-white/5 p-4 ${isArabic ? "text-right" : "text-left"}`}>
            <div className="flex justify-between"><span className="text-white/60">{tr("رقم الطلب", "Order number")}</span><strong>#{confirmation.order_number ?? confirmation.order_id.slice(0, 8)}</strong></div>
            <div className="mt-3 flex justify-between"><span className="text-white/60">{tr("الترابيزة", "Table")}</span><strong>{confirmation.table_label}</strong></div>
            <div className="mt-3 flex justify-between border-t border-white/10 pt-3"><span className="text-white/60">{tr("الإجمالي شامل الضريبة", "Total including tax")}</span><strong className={theme.eyebrow}>{money(confirmation.total, confirmation.currency, language)}</strong></div>
          </div>
          <p className="mt-4 text-xs text-white/45">{tr("الدفع يتم مع الكاشير داخل الكافيه.", "Pay at the cashier inside the cafe.")}</p>
        </section>
      </main>
    );
  }

  return (
    <main dir={isArabic ? "rtl" : "ltr"} className={"min-h-screen pb-36 " + theme.page}>
      <header className={"border-b px-4 py-8 text-center " + theme.header}>
        <div className="flex justify-center"><button type="button" onClick={() => setLanguage(isArabic ? "en" : "ar")} className={"rounded-full border border-current/25 px-4 py-2 text-xs font-bold " + theme.headerText}>{isArabic ? "English" : "العربية"}</button></div>
        <div className={"mx-auto mt-4 grid size-14 place-items-center rounded-2xl border border-current/25 " + theme.eyebrow}><Coffee className="size-6" /></div>
        <p className={"mt-4 text-[10px] font-black tracking-[0.3em] " + theme.eyebrow}>CAFE OS · {themeKey.toUpperCase()}</p>
        <h1 className={"mt-2 text-3xl font-black tracking-tight " + theme.headerText + (theme.layout === "editorial" || theme.layout === "list" ? " font-serif" : "")}>{menu.tenant_name}</h1>
        <p className={"mt-2 text-sm opacity-70 " + theme.headerText}>{menu.branch_name} · {tr("ترابيزة", "Table")} {menu.table_label}</p>
      </header>

      <div className="mx-auto max-w-5xl px-4 py-5">\n        {menu.ordering_enabled === false && <p className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-center text-sm">{tr("المنيو متاح للتصفح، والطلب الإلكتروني متوقف حاليًا.","Menu browsing is available, but online ordering is currently disabled.")}</p>}
        <div className="mb-5 flex gap-2 overflow-x-auto pb-3">
          <button type="button" onClick={() => setCategoryId("all")} className={"shrink-0 rounded-full border px-4 py-2 text-sm font-bold transition " + (categoryId === "all" ? theme.activeChip : theme.inactiveChip)}>{tr("الكل", "All")}</button>
          {menu.categories.map((category) => (
            <button key={category.id} type="button" onClick={() => setCategoryId(category.id)} className={"shrink-0 rounded-full border px-4 py-2 text-sm font-bold transition " + (categoryId === category.id ? theme.activeChip : theme.inactiveChip)}>{isArabic ? category.name : category.name_en || category.name}</button>
          ))}
        </div>

        {visibleProducts.length ? (
          <div className={"grid gap-4 " + (theme.layout === "list" ? "mx-auto max-w-3xl grid-cols-1" : theme.layout === "editorial" ? "mx-auto max-w-4xl grid-cols-1" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3")}>
            {visibleProducts.map((product) => (
              <article key={product.id} className={"overflow-hidden rounded-2xl border p-4 " + theme.card + (theme.layout === "editorial" ? " rounded-none border-x-0 border-t-0" : "")}>
                <div className="flex items-start gap-3">
                  <div className={"grid size-12 shrink-0 place-items-center rounded-xl " + theme.icon}><Coffee className="size-6" /></div>
                  <div className="min-w-0 flex-1">
                    <p className={"text-[10px] font-bold tracking-wide " + theme.eyebrow}>{isArabic ? product.category_name ?? "منيو الكافيه" : product.category_name_en || product.category_name || "Cafe menu"}</p>
                    <h2 className={"mt-1 text-lg font-black" + (theme.layout === "editorial" || theme.layout === "list" ? " font-serif" : "")}>{isArabic ? product.name : product.name_en || product.name}</h2>
                    {(isArabic ? product.description : product.description_en || product.description) && <p className="mt-1 text-sm leading-6 opacity-65">{isArabic ? product.description : product.description_en || product.description}</p>}
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  {product.variants.map((variant) => (
                    <div key={variant.id} className={"flex items-center justify-between gap-3 rounded-xl border p-3 " + theme.variant}>
                      <div><p className="text-sm font-bold">{isArabic ? variant.name : variant.name_en || variant.name}</p><p className="mt-1 text-xs opacity-60">{variant.temperature === "hot" ? tr("ساخن", "Hot") : variant.temperature === "cold" ? tr("بارد", "Cold") : variant.temperature === "none" ? tr("عادي", "Regular") : variant.temperature}</p></div>
                      <div className="flex items-center gap-2"><strong className={"whitespace-nowrap font-black " + theme.price}>{money(Number(variant.price), menu.currency, language)}</strong><button type="button" onClick={() => addVariant(product, variant)} aria-label={tr(`إضافة ${product.name} ${variant.name}`, `Add ${product.name_en || product.name} ${variant.name_en || variant.name}`)} disabled={menu.ordering_enabled === false} className={"grid size-9 place-items-center rounded-lg " + theme.button + " disabled:opacity-40"}><Plus className="size-4" /></button></div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-current/20 p-8 text-center text-sm opacity-60">{tr("لا توجد منتجات متاحة في هذا القسم حاليًا.", "No products are currently available in this category.")}</div>
        )}
      </div>

      {menu.ordering_enabled !== false && cart.length > 0 && (
        <section className={"fixed inset-x-0 bottom-0 z-30 border-t p-4 shadow-2xl backdrop-blur " + theme.cart}>
          <div className="mx-auto max-w-5xl space-y-3">
            <div className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-black"><ShoppingBag className={"size-5 " + theme.eyebrow} /> {tr("سلتك", "Your cart")} ({cartCount})</h2><strong className={theme.eyebrow}>{money(cartTotal, menu.currency, language)} {tr("قبل الضريبة", "before tax")}</strong></div>
            <div className="max-h-36 space-y-2 overflow-y-auto">
              {cart.map((item) => (
                <div key={item.variant_id} className="flex items-center justify-between gap-3 rounded-xl border border-current/10 bg-current/5 px-3 py-2">
                  <span className="min-w-0 truncate text-sm">{item.name}</span>
                  <div className="flex shrink-0 items-center gap-3"><button type="button" onClick={() => changeQuantity(item.variant_id, -1)} className="grid size-8 place-items-center rounded-lg border border-current/20"><Minus className="size-3.5" /></button><b>{item.quantity}</b><button type="button" onClick={() => changeQuantity(item.variant_id, 1)} className="grid size-8 place-items-center rounded-lg border border-current/20"><Plus className="size-3.5" /></button></div>
                </div>
              ))}
            </div>
            <textarea value={orderNotes} onChange={(event) => setOrderNotes(event.target.value)} maxLength={500} rows={2} placeholder={tr("ملاحظات إضافية للطلب (اختياري)", "Additional order notes (optional)") } className="w-full rounded-xl border border-current/20 bg-current/5 p-3 text-sm placeholder:opacity-50" />
            <button type="button" disabled={submitOrder.isPending} onClick={() => submitOrder.mutate()} className={"flex h-12 w-full items-center justify-center gap-2 rounded-xl font-black " + theme.button + " disabled:opacity-50"}>{submitOrder.isPending ? tr("جارٍ إرسال الطلب...", "Submitting order...") : `${tr("تأكيد الطلب", "Place order")} · ${money(cartTotal, menu.currency, language)} ${tr("قبل الضريبة", "before tax")}`}</button>
          </div>
        </section>
      )}
    </main>
  );
}

function money(value: number, currency: string, language: "ar" | "en") {
  return `${Number(value || 0).toLocaleString(language === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 2 })} ${currency === "EGP" ? (language === "ar" ? "ج.م" : "EGP") : currency}`;
}
