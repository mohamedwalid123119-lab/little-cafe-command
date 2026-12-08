import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";

import { ModulePage } from "@/components/module-page";
import { useAppPreferences } from "@/components/app-preferences";
import { q } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/app/products")({
  head: () => ({ meta: [{ title: "Products — CAFE OS" }] }),
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(q.myMemberships(context.user.id));
  },
  component: Page,
});

const copy = {
  ar: {
    noCafe: "لا يوجد كافيه مرتبط بحسابك حتى الآن.",
    total: "إجمالي المنتجات",
    active: "المنتجات النشطة",
    categories: "الأقسام",
    noProducts: "لا توجد منتجات مطابقة.",
    close: "إغلاق",
    addCategory: "إضافة قسم جديد",
    categoryPlaceholder: "مثال: قهوة ساخنة",
    add: "إضافة القسم",
    saving: "جارٍ الحفظ...",
    noCategories: "لا توجد أقسام حتى الآن.",
    addProduct: "إضافة منتج جديد",
    productName: "اسم المنتج",
    productExample: "مثال: Spanish Latte",
    category: "القسم",
    noCategory: "بدون قسم",
    price: "السعر بالجنيه",
    description: "وصف المنتج (اختياري)",
    categoryNameEn: "اسم القسم بالإنجليزية (اختياري)",
    productNameEn: "اسم المنتج بالإنجليزية (اختياري)",
    productDescriptionEn: "وصف المنتج بالإنجليزية (اختياري)",
    editCategoryEn: "اسم القسم بالإنجليزية",
    editProductEn: "اسم المنتج بالإنجليزية",
    editDescriptionEn: "وصف المنتج بالإنجليزية",
    descriptionPlaceholder: "وصف مختصر للمنتج",
    image: "صورة المنتج",
    imageHint: "JPG أو PNG أو WEBP — حتى 5 ميجابايت",
    creating: "جارٍ إنشاء المنتج...",
    saveProduct: "حفظ المنتج",
    productsList: "قائمة المنتجات",
    search: "ابحث باسم المنتج...",
    allCategories: "كل الأقسام",
    noGroup: "بدون قسم",
    activeStop: "نشط — إيقاف",
    inactiveActivate: "متوقف — تفعيل",
    available: "متاح للبيع",
    stopped: "متوقف",
    categoryRequired: "اكتب اسم القسم.",
    productRequired: "اكتب اسم المنتج.",
    validPrice: "اكتب سعرًا صحيحًا أكبر من صفر.",
    categorySaved: "تمت إضافة القسم بنجاح.",
    productSaved: "تم إنشاء المنتج بنجاح.",
    productUpdated: "تم تحديث حالة المنتج.",
    invalidImage: "الصورة يجب أن تكون JPG أو PNG أو WEBP وأقل من 5 ميجابايت.",
    editCategory: "اسم القسم",
    editProduct: "اسم المنتج",
    editDescription: "وصف المنتج",
    editPrice: "السعر بالجنيه",
    categoryUpdated: "تم تعديل القسم.",
    productEdited: "تم تعديل المنتج.",
    categoryDeleted: "تم حذف القسم ومنتجاته من الكتالوج.",
    productDeleted: "تم حذف المنتج من الكتالوج.",
    imageDeleted: "تم حذف الصورة.",
    imageUpdated: "تم تحديث الصورة.",
    confirmCategoryDelete: "حذف القسم وكل منتجاته من الكتالوج؟ ستظل بيانات الطلبات القديمة محفوظة.",
    confirmProductDelete: "حذف المنتج من الكتالوج؟ ستظل بيانات الطلبات القديمة محفوظة.",
    confirmImageDelete: "حذف صورة المنتج؟",
    removeImage: "حذف الصورة",
    replaceImage: "تغيير الصورة",
    edit: "تعديل",
    delete: "حذف",
    cancel: "إلغاء",
  },
  en: {
    noCafe: "No cafe is linked to your account yet.",
    total: "Total Products",
    active: "Active Products",
    categories: "Categories",
    noProducts: "No matching products found.",
    close: "Close",
    addCategory: "Add New Category",
    categoryPlaceholder: "Example: Hot Coffee",
    add: "Add Category",
    saving: "Saving...",
    noCategories: "No categories yet.",
    addProduct: "Add New Product",
    productName: "Product Name",
    productExample: "Example: Spanish Latte",
    category: "Category",
    noCategory: "No Category",
    price: "Price (EGP)",
    description: "Product Description (Optional)",
    categoryNameEn: "Category Name in English (Optional)",
    productNameEn: "Product Name in English (Optional)",
    productDescriptionEn: "Product Description in English (Optional)",
    editCategoryEn: "Category Name in English",
    editProductEn: "Product Name in English",
    editDescriptionEn: "Product Description in English",
    descriptionPlaceholder: "Short product description",
    image: "Product Image",
    imageHint: "JPG, PNG or WEBP — up to 5 MB",
    creating: "Creating product...",
    saveProduct: "Save Product",
    productsList: "Product List",
    search: "Search product name...",
    allCategories: "All Categories",
    noGroup: "No Category",
    activeStop: "Active — Deactivate",
    inactiveActivate: "Inactive — Activate",
    available: "Available for Sale",
    stopped: "Inactive",
    categoryRequired: "Enter a category name.",
    productRequired: "Enter a product name.",
    validPrice: "Enter a valid price greater than zero.",
    categorySaved: "Category added successfully.",
    productSaved: "Product created successfully.",
    productUpdated: "Product status updated.",
    invalidImage: "Image must be JPG, PNG or WEBP and no larger than 5 MB.",
    editCategory: "Category name",
    editProduct: "Product name",
    editDescription: "Product description",
    editPrice: "Price (EGP)",
    categoryUpdated: "Category updated.",
    productEdited: "Product updated.",
    categoryDeleted: "Category and its products removed from the catalog.",
    productDeleted: "Product removed from the catalog.",
    imageDeleted: "Image deleted.",
    imageUpdated: "Image updated.",
    confirmCategoryDelete: "Remove this category and its products from the catalog? Historical orders are preserved.",
    confirmProductDelete: "Remove this product from the catalog? Historical orders are preserved.",
    confirmImageDelete: "Delete product image?",
    removeImage: "Remove image",
    replaceImage: "Replace image",
    edit: "Edit",
    delete: "Delete",
    cancel: "Cancel",
  },
};

function Page() {
  const { user } = Route.useRouteContext();
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const membership = memberships[0];
  const { language } = useAppPreferences();
  const isArabic = language === "ar";

  if (!membership) {
    return <ModulePage module="products">{isArabic ? copy.ar.noCafe : copy.en.noCafe}</ModulePage>;
  }

  return (
    <ModulePage module="products" wide>
      <Products tenantId={membership.tenant_id} />
    </ModulePage>
  );
}

function Products({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const { language } = useAppPreferences();
  const isArabic = language === "ar";
  const t = isArabic ? copy.ar : copy.en;
  const locale = isArabic ? "ar-EG" : "en-US";
  const { data: categories } = useSuspenseQuery(q.categories(tenantId));
  const { data: products } = useSuspenseQuery(q.products(tenantId));

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [message, setMessage] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [categoryNameEn, setCategoryNameEn] = useState("");
  // Where the products of a new category are prepared. The shisha category routes its
  // lines to the shisha screen; everything else goes to the barista station.
  const [categoryStation, setCategoryStation] = useState<"barista" | "shisha">("barista");
  const [productName, setProductName] = useState("");
  const [productNameEn, setProductNameEn] = useState("");
  const [productDescription, setProductDescription] = useState("");
  const [productDescriptionEn, setProductDescriptionEn] = useState("");
  const [productCategory, setProductCategory] = useState("");
  const [productPrice, setProductPrice] = useState("");
  const [productImage, setProductImage] = useState<File | null>(null);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      products.filter((item) => item.image_path).map(async (item) => {
        const { data } = await supabase.storage.from("product-images").createSignedUrl(item.image_path!, 3600);
        return [item.id, data?.signedUrl ?? ""] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setImageUrls(Object.fromEntries(entries));
    });
    return () => { cancelled = true; };
  }, [products]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["products", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["categories", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["pos-catalog", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["costing", tenantId] }),
    ]);
  };

  const categoryMutation = useMutation({
    mutationFn: async () => {
      const name = categoryName.trim();
      if (!name) throw new Error(t.categoryRequired);
      const { error } = await (supabase as any).from("categories").insert({
        tenant_id: tenantId,
        name,
        name_en: categoryNameEn.trim() || null,
        sort_order: categories.length + 1,
        is_active: true,
        station: categoryStation,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setCategoryName("");
      setCategoryNameEn("");
      setCategoryStation("barista");
      setMessage(t.categorySaved);
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const productMutation = useMutation({
    mutationFn: async () => {
      const name = productName.trim();
      const price = Number(productPrice);
      if (!name) throw new Error(t.productRequired);
      if (!Number.isFinite(price) || price <= 0) throw new Error(t.validPrice);
      if (productImage && (!["image/jpeg", "image/png", "image/webp"].includes(productImage.type) || productImage.size > 5 * 1024 * 1024)) {
        throw new Error(t.invalidImage);
      }

      const { data: product, error: productError } = await (supabase as any).from("products").insert({
        tenant_id: tenantId,
        name,
        name_en: productNameEn.trim() || null,
        description: productDescription.trim() || null,
        description_en: productDescriptionEn.trim() || null,
        category_id: productCategory || null,
        is_active: true,
        sort_order: products.length + 1,
      }).select("id").single();
      if (productError) throw productError;

      const { error: variantError } = await (supabase as any).from("product_variants").insert({
        tenant_id: tenantId,
        product_id: product.id,
        name: "عادي",
        name_en: "Regular",
        temperature: "none",
        selling_price: price,
        is_default: true,
        is_active: true,
        sort_order: 0,
      });
      if (variantError) {
        await supabase.from("products").delete().eq("id", product.id).eq("tenant_id", tenantId);
        throw variantError;
      }

      if (productImage) {
        const ext = productImage.name.split(".").pop()?.toLowerCase() || "jpg";
        const path = `${tenantId}/${product.id}/${crypto.randomUUID()}.${ext}`;
        const { error: uploadError } = await supabase.storage.from("product-images").upload(path, productImage, {
          upsert: false,
          contentType: productImage.type,
        });
        if (uploadError) {
          await supabase.from("product_variants").delete().eq("product_id", product.id).eq("tenant_id", tenantId);
          await supabase.from("products").delete().eq("id", product.id).eq("tenant_id", tenantId);
          throw uploadError;
        }
        const { error: imageError } = await supabase.from("products").update({ image_path: path }).eq("id", product.id).eq("tenant_id", tenantId);
        if (imageError) throw imageError;
      }
    },
    onSuccess: async () => {
      setProductName("");
      setProductNameEn("");
      setProductDescription("");
      setProductDescriptionEn("");
      setProductCategory("");
      setProductPrice("");
      setProductImage(null);
      setMessage(t.productSaved);
      await refresh();
    },
    onError: async (error: Error) => {
      setMessage(error.message);
      await refresh();
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase.from("products").update({ is_active: !active }).eq("id", id).eq("tenant_id", tenantId);
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage(t.productUpdated);
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((product) => {
      const matchesSearch = !term || product.name.toLowerCase().includes(term) || String((product as any).name_en ?? "").toLowerCase().includes(term) || (product.description ?? "").toLowerCase().includes(term) || String((product as any).description_en ?? "").toLowerCase().includes(term);
      const matchesCategory = categoryFilter === "all" || product.category_id === categoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [products, search, categoryFilter]);

  const activeCount = products.filter((product) => product.is_active).length;
  const inputClass = "mt-1 w-full rounded-lg border bg-background p-3";
  const labelClass = "block text-sm font-medium";

  const editProduct = async (product: (typeof products)[number]) => {
    const name = window.prompt(t.editProduct, product.name);
    if (name === null || !name.trim()) return;
    const nameEn = window.prompt(t.editProductEn, (product as any).name_en ?? "");
    if (nameEn === null) return;
    const description = window.prompt(t.editDescription, product.description ?? "");
    if (description === null) return;
    const descriptionEn = window.prompt(t.editDescriptionEn, (product as any).description_en ?? "");
    if (descriptionEn === null) return;
    const currentVariant = product.product_variants?.find((variant) => variant.is_default) ?? product.product_variants?.[0];
    const priceText = window.prompt(t.editPrice, String(currentVariant?.selling_price ?? 0));
    if (priceText === null) return;
    const price = Number(priceText);
    if (!Number.isFinite(price) || price <= 0) {
      setMessage(t.validPrice);
      return;
    }
    const { error } = await (supabase as any).from("products").update({
      name: name.trim(),
      name_en: nameEn.trim() || null,
      description: description.trim() || null,
      description_en: descriptionEn.trim() || null,
    }).eq("id", product.id).eq("tenant_id", tenantId);
    if (error) { setMessage(error.message); return; }
    if (currentVariant) {
      const { error: priceError } = await supabase.from("product_variants").update({ selling_price: price }).eq("id", currentVariant.id).eq("tenant_id", tenantId);
      if (priceError) { setMessage(priceError.message); return; }
    }
    setMessage(t.productEdited);
    await refresh();
  };

  const uploadReplacementImage = async (product: (typeof products)[number], file: File) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setMessage(t.invalidImage);
      return;
    }
    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const path = `${tenantId}/${product.id}/${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from("product-images").upload(path, file, { upsert: false, contentType: file.type });
    if (uploadError) { setMessage(uploadError.message); return; }
    const { error } = await supabase.from("products").update({ image_path: path }).eq("id", product.id).eq("tenant_id", tenantId);
    if (error) {
      await supabase.storage.from("product-images").remove([path]);
      setMessage(error.message);
      return;
    }
    if (product.image_path) await supabase.storage.from("product-images").remove([product.image_path]);
    setMessage(t.imageUpdated);
    await refresh();
  };

  return (
    <div dir={isArabic ? "rtl" : "ltr"} className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{t.total}</p><p className="mt-2 text-2xl font-bold">{products.length}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{t.active}</p><p className="mt-2 text-2xl font-bold">{activeCount}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{t.categories}</p><p className="mt-2 text-2xl font-bold">{categories.length}</p></div>
      </div>

      {message && <div role="status" className="flex items-center justify-between gap-3 rounded-xl border bg-muted p-3 text-sm"><span>{message}</span><button type="button" onClick={() => setMessage("")} className="shrink-0 font-bold">{t.close}</button></div>}

      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-4 text-lg font-bold">{t.addCategory}</h2>
        <form className="flex flex-col gap-3 sm:flex-row" onSubmit={(event) => { event.preventDefault(); setMessage(""); categoryMutation.mutate(); }}>
          <input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder={t.categoryPlaceholder} className="min-w-0 flex-1 rounded-lg border bg-background p-3" />
          <input value={categoryNameEn} onChange={(event) => setCategoryNameEn(event.target.value)} placeholder={t.categoryNameEn} className="min-w-0 flex-1 rounded-lg border bg-background p-3" />
          <select value={categoryStation} onChange={(event) => setCategoryStation(event.target.value === "shisha" ? "shisha" : "barista")} className="rounded-lg border bg-background p-3">
            <option value="barista">{isArabic ? "يتجهز عند الباريستا" : "Barista station"}</option>
            <option value="shisha">{isArabic ? "يتجهز عند صنايعي الشيشة" : "Shisha station"}</option>
          </select>
          <button disabled={categoryMutation.isPending} className="rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground disabled:opacity-50">{categoryMutation.isPending ? t.saving : t.add}</button>
        </form>
        <div className="mt-4 flex flex-wrap gap-2">
          {categories.map((category) => <span key={category.id} className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm">
            {isArabic ? category.name : (category as any).name_en || category.name}
            {(category as any).station === "shisha" && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">{isArabic ? "شيشة" : "Shisha"}</span>}
            <button type="button" className="font-semibold text-primary" onClick={async () => {
              const next = (category as any).station === "shisha" ? "barista" : "shisha";
              const { error } = await (supabase as any).from("categories").update({ station: next }).eq("id", category.id).eq("tenant_id", tenantId);
              if (error) setMessage(error.message); else { setMessage(isArabic ? "تم تغيير محطة القسم." : "Category station updated."); await refresh(); }
            }}>{isArabic ? "المحطة" : "Station"}</button>
            <button type="button" className="font-semibold text-primary" onClick={async () => {
              const name = window.prompt(t.editCategory, category.name)?.trim();
              if (!name) return;
              const nameEn = window.prompt(t.editCategoryEn, (category as any).name_en ?? "");
              if (nameEn === null) return;
              const { error } = await (supabase as any).from("categories").update({ name, name_en: nameEn.trim() || null }).eq("id", category.id).eq("tenant_id", tenantId);
              if (error) setMessage(error.message); else { setMessage(t.categoryUpdated); await refresh(); }
            }}>{t.edit}</button>
            <button type="button" className="font-semibold text-destructive" onClick={async () => {
              if (!window.confirm(t.confirmCategoryDelete)) return;
              const { error } = await supabase.rpc("delete_catalog_category", { _category: category.id });
              if (error) setMessage(error.message); else { setMessage(t.categoryDeleted); await refresh(); }
            }}>{t.delete}</button>
          </span>)}
          {categories.length === 0 && <p className="text-sm text-muted-foreground">{t.noCategories}</p>}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-4 text-lg font-bold">{t.addProduct}</h2>
        <form className="grid grid-cols-1 gap-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); setMessage(""); productMutation.mutate(); }}>
          <label className={labelClass}>{t.productName}<input required value={productName} onChange={(event) => setProductName(event.target.value)} placeholder={t.productExample} className={inputClass} /></label>
          <label className={labelClass}>{t.productNameEn}<input value={productNameEn} onChange={(event) => setProductNameEn(event.target.value)} className={inputClass} /></label>
          <label className={labelClass}>{t.category}<select value={productCategory} onChange={(event) => setProductCategory(event.target.value)} className={inputClass}><option value="">{t.noCategory}</option>{categories.map((category) => <option key={category.id} value={category.id}>{isArabic ? category.name : (category as any).name_en || category.name}</option>)}</select></label>
          <label className={labelClass}>{t.price}<input required type="number" min="0.01" step="0.01" value={productPrice} onChange={(event) => setProductPrice(event.target.value)} placeholder="85.00" className={inputClass} /></label>
          <label className={labelClass}>{t.image}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setProductImage(event.target.files?.[0] ?? null)} className={inputClass} /><span className="mt-1 block text-xs text-muted-foreground">{t.imageHint}</span></label>
          <label className={`${labelClass} md:col-span-2`}>{t.description}<input value={productDescription} onChange={(event) => setProductDescription(event.target.value)} placeholder={t.descriptionPlaceholder} className={inputClass} /></label>
          <label className={`${labelClass} md:col-span-2`}>{t.productDescriptionEn}<input value={productDescriptionEn} onChange={(event) => setProductDescriptionEn(event.target.value)} className={inputClass} /></label>
          <button disabled={productMutation.isPending} className="rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground disabled:opacity-50 md:col-span-2">{productMutation.isPending ? t.creating : t.saveProduct}</button>
        </form>
      </section>

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="space-y-3 border-b p-4">
          <h2 className="text-lg font-bold">{t.productsList}</h2>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t.search} className="w-full rounded-lg border bg-background p-3" />
          <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="w-full rounded-lg border bg-background p-3">
            <option value="all">{t.allCategories}</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{isArabic ? category.name : (category as any).name_en || category.name}</option>)}
          </select>
        </div>
        <div className="divide-y">
          {filteredProducts.map((product) => {
            const variant = product.product_variants?.find((item) => item.is_default) ?? product.product_variants?.[0];
            return <div key={product.id} className="flex flex-wrap items-start justify-between gap-4 p-4">
              <div className="flex min-w-0 items-start gap-3">
                {imageUrls[product.id] ? <img src={imageUrls[product.id]} alt={isArabic ? product.name : (product as any).name_en || product.name} className="h-20 w-20 rounded-lg border object-cover" /> : <div className="flex h-20 w-20 items-center justify-center rounded-lg border text-xs text-muted-foreground">{t.image}</div>}
                <div className="min-w-0">
                  <h3 className="font-bold">{isArabic ? product.name : (product as any).name_en || product.name}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{(() => { const category = categories.find((item) => item.id === product.category_id); return category ? (isArabic ? category.name : (category as any).name_en || category.name) : t.noGroup; })()}</p>
                  {(isArabic ? product.description : (product as any).description_en || product.description) && <p className="mt-1 text-sm text-muted-foreground">{isArabic ? product.description : (product as any).description_en || product.description}</p>}
                  <p className="mt-2 font-bold text-primary">{Number(variant?.selling_price ?? 0).toLocaleString(locale)} EGP</p>
                  <p className="mt-1 text-xs text-muted-foreground">{product.is_active ? t.available : t.stopped}</p>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    <label className="cursor-pointer text-primary">{t.replaceImage}<input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadReplacementImage(product, file); event.currentTarget.value = ""; }} /></label>
                    {product.image_path && <button type="button" className="text-destructive" onClick={async () => {
                      if (!window.confirm(t.confirmImageDelete)) return;
                      const path = product.image_path!;
                      const { error: storageError } = await supabase.storage.from("product-images").remove([path]);
                      if (storageError) { setMessage(storageError.message); return; }
                      const { error } = await supabase.from("products").update({ image_path: null }).eq("id", product.id).eq("tenant_id", tenantId);
                      if (error) setMessage(error.message); else { setMessage(t.imageDeleted); await refresh(); }
                    }}>{t.removeImage}</button>}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => void editProduct(product)}>{t.edit}</button>
                <button type="button" className="rounded-lg border border-destructive px-3 py-2 text-sm text-destructive" onClick={async () => {
                  if (!window.confirm(t.confirmProductDelete)) return;
                  const { error } = await supabase.rpc("delete_catalog_product", { _product: product.id });
                  if (error) setMessage(error.message); else { setMessage(t.productDeleted); await refresh(); }
                }}>{t.delete}</button>
                <button type="button" disabled={toggleMutation.isPending} onClick={() => toggleMutation.mutate({ id: product.id, active: product.is_active })} className="rounded-lg border px-3 py-2 text-sm">{product.is_active ? t.activeStop : t.inactiveActivate}</button>
              </div>
            </div>;
          })}
          {filteredProducts.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">{t.noProducts}</p>}
        </div>
      </section>
    </div>
  );
}
