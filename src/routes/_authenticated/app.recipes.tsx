
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useState } from "react";

import { ModulePage } from "@/components/module-page";
import { useAppPreferences } from "@/components/app-preferences";
import { q } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/app/recipes")({
  head: () => ({
    meta: [{ title: "الوصفات — CAFE OS" }],
  }),
  component: Page,
});

const authRoute = getRouteApi("/_authenticated");

type RecipeLink = {
  recipe_id: string;
  sub_recipe_id: string | null;
};

function Page() {
  const { user } = authRoute.useRouteContext();
  const { language } = useAppPreferences();
  const en = language === "en";
  const t = (ar: string, english: string) => en ? english : ar;
  const direction = en ? "ltr" : "rtl";
  const numberLocale = en ? "en-US" : "ar-EG";

  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const tenantId = memberships[0]?.tenant_id ?? "";
  const queryClient = useQueryClient();

  const { data: recipes = [], isLoading } = useQuery({
    ...q.recipes(tenantId),
    enabled: Boolean(tenantId),
  });

  const { data: ingredients = [] } = useQuery({
    ...q.ingredients(tenantId),
    enabled: Boolean(tenantId),
  });

  const { data: units = [] } = useQuery(q.units());
  const { data: products = [] } = useQuery({ ...q.products(tenantId), enabled: Boolean(tenantId) });
  const { data: categories = [] } = useQuery({ ...q.categories(tenantId), enabled: Boolean(tenantId) });
  const { data: gridItems = [] } = useQuery({
    queryKey: ["recipe-matrix-items", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase.from("recipe_items")
        .select("id, recipe_id, ingredient_id, quantity, unit")
        .eq("tenant_id", tenantId).not("ingredient_id", "is", null);
      if (error) throw error;
      return data ?? [];
    },
  });


  const { data: recipeLinks = [] } = useQuery({
    queryKey: ["recipe-links", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<RecipeLink[]> => {
      const { data, error } = await supabase
        .from("recipe_items")
        .select("recipe_id, sub_recipe_id")
        .eq("tenant_id", tenantId)
        .not("sub_recipe_id", "is", null);

      if (error) throw error;
      return (data ?? []) as RecipeLink[];
    },
  });

  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [matrixSaving, setMatrixSaving] = useState("");
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [bulkRecipeId, setBulkRecipeId] = useState("");

  const [recipeName, setRecipeName] = useState("");
  const [recipeKind, setRecipeKind] = useState<"menu_item" | "sub_recipe">("menu_item");
  const [yieldQuantity, setYieldQuantity] = useState("1");
  const [yieldUnit, setYieldUnit] = useState("pcs");
  const [instructions, setInstructions] = useState("");

  const [editingRecipe, setEditingRecipe] = useState(false);
  const [editName, setEditName] = useState("");
  const [editYieldQuantity, setEditYieldQuantity] = useState("");
  const [editYieldUnit, setEditYieldUnit] = useState("pcs");
  const [editInstructions, setEditInstructions] = useState("");
  const [editWastePercent, setEditWastePercent] = useState("0");

  const [componentType, setComponentType] = useState<"ingredient" | "sub_recipe">("ingredient");
  const [ingredientId, setIngredientId] = useState("");
  const [subRecipeId, setSubRecipeId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("g");
  const [itemNote, setItemNote] = useState("");
  const [itemOptional, setItemOptional] = useState(false);
  const [editingItemId, setEditingItemId] = useState("");

  const [message, setMessage] = useState("");

  const selectedRecipe = recipes.find((recipe) => recipe.id === selectedId);

  const matrixProducts = products
    .filter((product) => product.is_active && (categoryFilter === "all" || product.category_id === categoryFilter))
    .flatMap((product) => (product.product_variants ?? [])
      .map((variant) => ({ product, variant })));
  const rawIngredients = ingredients.filter((ingredient) => ingredient.is_active && ingredient.kind === "raw");
  const unlinkedVariants = matrixProducts.filter(({ variant }) => !variant.recipe_id);
  const bulkLinkMutation = useMutation({
    mutationFn: async () => {
      if (!bulkRecipeId || bulkSelectedIds.length === 0) {
        throw new Error(t("اختر وصفة ومنتجًا واحدًا على الأقل.", "Choose a recipe and at least one product."));
      }
      const { data, error } = await (supabase as any).rpc("bulk_assign_recipe_to_variants", {
        _tenant: tenantId,
        _recipe: bulkRecipeId,
        _variants: bulkSelectedIds,
      });
      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: async (count) => {
      setMessage(t("تم ربط " + count + " منتج بالوصفة المختارة.", count + " products linked to the selected recipe."));
      setBulkSelectedIds([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["products", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["recipe-matrix-items", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
      ]);
    },
    onError: (error: Error) => setMessage(error.message),
  });
  const matrixQuantity = (recipeId: string | null, ingredientId: string) => {
    if (!recipeId) return "";
    const item = gridItems.find((entry) => entry.recipe_id === recipeId && entry.ingredient_id === ingredientId);
    if (!item) return "";
    const ingredient = rawIngredients.find((entry) => entry.id === ingredientId);
    const usedUnit = units.find((entry) => entry.code === item.unit);
    const baseUnit = units.find((entry) => entry.code === ingredient?.base_unit);
    const amount = usedUnit && baseUnit
      ? Number(item.quantity) * Number(usedUnit.factor_to_base) / Number(baseUnit.factor_to_base)
      : Number(item.quantity);
    return Number.isFinite(amount) ? String(Number(amount.toFixed(4))) : "";
  };

  const saveMatrixCell = async (product: (typeof products)[number], variant: (typeof products)[number]["product_variants"][number], ingredient: (typeof ingredients)[number], rawValue: string) => {
    const key = `${variant.id}:${ingredient.id}`;
    setMatrixSaving(key);
    setMessage("");
    try {
      const value = rawValue.trim();
      let recipeId = variant.recipe_id ?? null;
      const existing = recipeId ? gridItems.find((entry) => entry.recipe_id === recipeId && entry.ingredient_id === ingredient.id) : undefined;
      if (!value) {
        if (existing) {
          const { error } = await supabase.from("recipe_items").delete().eq("id", existing.id).eq("tenant_id", tenantId);
          if (error) throw error;
        }
      } else {
        const amount = Number(value);
        if (!Number.isFinite(amount) || amount <= 0) throw new Error(t("أدخل كمية أكبر من صفر أو اترك الخانة فارغة.", "Enter a quantity greater than zero or leave the cell empty."));
        if (!recipeId) {
          const { data: created, error: createError } = await supabase.from("recipes").insert({
            tenant_id: tenantId,
            name: variant.name && variant.name !== "عادي" ? `${product.name} - ${variant.name}` : product.name,
            kind: "menu_item", yield_quantity: 1, yield_unit: "pcs",
          }).select("id").single();
          if (createError) throw createError;
          recipeId = created.id;
          const { error: linkError } = await supabase.from("product_variants").update({ recipe_id: recipeId })
            .eq("id", variant.id).eq("tenant_id", tenantId);
          if (linkError) throw linkError;
        }
        const payload = { quantity: amount, unit: ingredient.base_unit };
        if (existing) {
          const { error } = await supabase.from("recipe_items").update(payload).eq("id", existing.id).eq("tenant_id", tenantId);
          if (error) throw error;
        } else {
          const { error } = await supabase.from("recipe_items").insert({
            tenant_id: tenantId, recipe_id: recipeId, ingredient_id: ingredient.id,
            sub_recipe_id: null, ...payload, is_optional: false, notes: null,
          });
          if (error) throw error;
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["recipe-matrix-items", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["products", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["recipes", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["costing", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["recipe-items"] }),
      ]);
      setMessage(t("تم حفظ كمية الخامة وتحديث تكلفة الوصفة.", "Ingredient quantity saved and recipe cost refreshed."));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("تعذر حفظ الخانة.", "Could not save this cell."));
    } finally {
      setMatrixSaving("");
    }
  };


  const { data: items = [], isLoading: itemsLoading } = useQuery({
    ...q.recipeItems(selectedId),
    enabled: Boolean(selectedId),
  });

  const filteredRecipes = recipes.filter((recipe) =>
    recipe.name.toLowerCase().includes(search.toLowerCase()),
  );

  const unitName = (code: string) => {
    const found = units.find((item) => item.code === code);
    if (!found) return code;
    return en ? found.name_en || found.name_ar : found.name_ar;
  };

  const selectedIngredient = ingredients.find((item) => item.id === ingredientId);
  const selectedSubRecipe = recipes.find((recipe) => recipe.id === subRecipeId);

  const componentBaseUnit =
    componentType === "ingredient"
      ? selectedIngredient?.base_unit
      : selectedSubRecipe?.yield_unit;

  const componentDimension = componentBaseUnit
    ? units.find((item) => item.code === componentBaseUnit)?.dimension
    : undefined;

  const compatibleUnits = componentDimension
    ? units.filter((item) => item.dimension === componentDimension)
    : [];

  const canUseAsSubRecipe = (candidateId: string) => {
    if (!selectedId || candidateId === selectedId) return false;

    const visited = new Set<string>();
    const stack = [candidateId];

    while (stack.length > 0) {
      const current = stack.pop()!;

      if (current === selectedId) return false;
      if (visited.has(current)) continue;

      visited.add(current);

      for (const link of recipeLinks) {
        if (link.recipe_id === current && link.sub_recipe_id) {
          stack.push(link.sub_recipe_id);
        }
      }
    }

    return true;
  };

  const availableSubRecipes = recipes.filter(
    (recipe) =>
      recipe.kind === "sub_recipe" &&
      recipe.is_active &&
      canUseAsSubRecipe(recipe.id),
  );

  const resetComponentForm = () => {
    setIngredientId("");
    setSubRecipeId("");
    setQuantity("");
    setItemNote("");
    setItemOptional(false);
    setUnit("g");
    setEditingItemId("");
  };

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["recipes", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["recipe-items", selectedId] }),
      queryClient.invalidateQueries({ queryKey: ["recipe-links", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["costing", tenantId] }),
      queryClient.invalidateQueries({ queryKey: ["recipe-usage"] }),
    ]);
  };

  const startRecipeEdit = () => {
    if (!selectedRecipe) return;

    setEditName(selectedRecipe.name);
    setEditYieldQuantity(String(selectedRecipe.yield_quantity));
    setEditYieldUnit(selectedRecipe.yield_unit);
    setEditInstructions(selectedRecipe.instructions ?? "");
    setEditWastePercent(String(selectedRecipe.waste_percent ?? 0));
    setEditingRecipe(true);
    setMessage("");
  };

  const cancelRecipeEdit = () => {
    setEditingRecipe(false);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const name = recipeName.trim();
      const yieldValue = Number(yieldQuantity);

      if (!tenantId) throw new Error(t("لا يوجد كافيه مرتبط بالحساب", "No cafe is linked to this account"));
      if (name.length < 2) throw new Error(t("اكتب اسم الوصفة", "Enter a recipe name"));
      if (!Number.isFinite(yieldValue) || yieldValue <= 0) {
        throw new Error(t("كمية الناتج غير صحيحة", "Invalid yield quantity"));
      }

      const { data, error } = await supabase
        .from("recipes")
        .insert({
          tenant_id: tenantId,
          name,
          kind: recipeKind,
          yield_quantity: yieldValue,
          yield_unit: yieldUnit,
          instructions: instructions.trim() || null,
        })
        .select("id")
        .single();

      if (error) throw error;
      return data.id;
    },
    onSuccess: async (id) => {
      setRecipeName("");
      setInstructions("");
      setYieldQuantity("1");
      setSelectedId(id);
      setMessage(t("تم إنشاء الوصفة. أضف مكوناتها الآن.", "Recipe created. Add its ingredients now."));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const updateRecipeMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRecipe) throw new Error(t("اختار وصفة أولاً", "Select a recipe first"));

      const name = editName.trim();
      const yieldValue = Number(editYieldQuantity);
      const wasteValue = Number(editWastePercent);

      if (name.length < 2) throw new Error(t("اسم الوصفة يجب أن يكون حرفين على الأقل", "Recipe name must contain at least two characters"));
      if (!Number.isFinite(yieldValue) || yieldValue <= 0) {
        throw new Error(t("كمية الناتج غير صحيحة", "Invalid yield quantity"));
      }
      if (!Number.isFinite(wasteValue) || wasteValue < 0 || wasteValue > 100) {
        throw new Error(t("نسبة الهالك يجب أن تكون من 0 إلى 100", "Waste percentage must be between 0 and 100"));
      }
      if (!units.some((item) => item.code === editYieldUnit)) {
        throw new Error(t("وحدة الناتج غير صحيحة", "Invalid yield unit"));
      }

      const { data, error } = await supabase
        .from("recipes")
        .update({
          name,
          yield_quantity: yieldValue,
          yield_unit: editYieldUnit,
          instructions: editInstructions.trim() || null,
          waste_percent: wasteValue,
        })
        .eq("id", selectedRecipe.id)
        .eq("tenant_id", tenantId)
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error(t("لم يتم تعديل الوصفة. تحقق من الصلاحيات وحاول مرة أخرى.", "Recipe was not updated. Check your permissions and try again."));
    },
    onSuccess: async () => {
      setEditingRecipe(false);
      setMessage(t("تم تحديث بيانات الوصفة وإعادة حساب تكلفتها.", "Recipe details updated and its cost recalculated."));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const addItemMutation = useMutation({
    mutationFn: async () => {
      if (!tenantId) throw new Error(t("لا يوجد كافيه مرتبط بالحساب", "No cafe is linked to this account"));
      if (!selectedRecipe) throw new Error(t("اختار وصفة أولاً", "Select a recipe first"));

      const amount = Number(quantity);

      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error(t("اكتب كمية صحيحة أكبر من صفر", "Enter a valid quantity greater than zero"));
      }

      const selectedUnit = units.find((item) => item.code === unit);
      if (!selectedUnit) throw new Error(t("وحدة القياس غير صحيحة", "Invalid measurement unit"));

      let ingredientValue: string | null = null;
      let subRecipeValue: string | null = null;

      if (componentType === "ingredient") {
        if (!ingredientId) throw new Error(t("اختار الخامة", "Select an ingredient"));

        const ingredient = ingredients.find((item) => item.id === ingredientId);
        if (!ingredient) throw new Error(t("الخامة غير موجودة", "Ingredient not found"));

        const baseUnit = units.find((item) => item.code === ingredient.base_unit);

        if (!baseUnit || selectedUnit.dimension !== baseUnit.dimension) {
          throw new Error(t("وحدة القياس لا تتوافق مع وحدة الخامة", "Measurement unit is incompatible with the ingredient unit"));
        }

        ingredientValue = ingredient.id;
      } else {
        if (!subRecipeId) throw new Error(t("اختار التحضير الداخلي", "Select a sub-recipe"));

        const subRecipe = recipes.find((item) => item.id === subRecipeId);
        if (!subRecipe || subRecipe.kind !== "sub_recipe") {
          throw new Error(t("التحضير الداخلي غير موجود", "Sub-recipe not found"));
        }

        if (!canUseAsSubRecipe(subRecipe.id)) {
          throw new Error(t("لا يمكن إضافة هذا التحضير لأنه قد يسبب دورة بين الوصفات", "This sub-recipe cannot be added because it may create a recipe cycle"));
        }

        const baseUnit = units.find((item) => item.code === subRecipe.yield_unit);

        if (!baseUnit || selectedUnit.dimension !== baseUnit.dimension) {
          throw new Error(t("وحدة القياس لا تتوافق مع وحدة ناتج التحضير", "Measurement unit is incompatible with the sub-recipe yield unit"));
        }

        subRecipeValue = subRecipe.id;
      }

      const { error } = await supabase.from("recipe_items").insert({
        tenant_id: tenantId,
        recipe_id: selectedRecipe.id,
        ingredient_id: ingredientValue,
        sub_recipe_id: subRecipeValue,
        quantity: amount,
        unit,
        notes: itemNote.trim() || null,
        is_optional: itemOptional,
      });

      if (error) throw error;
    },
    onSuccess: async () => {
      resetComponentForm();
      setMessage(t("تمت إضافة المكون للوصفة.", "Component added to recipe."));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const updateItemMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRecipe || !editingItemId) {
        throw new Error(t("اختار مكونًا صحيحًا للتعديل", "Select a valid component to edit"));
      }

      const amount = Number(quantity);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error(t("اكتب كمية صحيحة أكبر من صفر", "Enter a valid quantity greater than zero"));
      }

      const selectedUnit = units.find((item) => item.code === unit);
      if (!selectedUnit) throw new Error(t("وحدة القياس غير صحيحة", "Invalid measurement unit"));

      const currentItem = items.find((item) => item.id === editingItemId);
      if (!currentItem) throw new Error(t("المكون لم يعد موجودًا", "Component no longer exists"));

      const baseUnit = currentItem.ingredient
        ? units.find((item) => item.code === currentItem.ingredient.base_unit)
        : currentItem.sub_recipe
          ? units.find((item) => item.code === currentItem.sub_recipe.yield_unit)
          : undefined;

      if (!baseUnit || selectedUnit.dimension !== baseUnit.dimension) {
        throw new Error(t("وحدة القياس لا تتوافق مع المكون", "Measurement unit is incompatible with the component"));
      }

      const { data, error } = await supabase
        .from("recipe_items")
        .update({
          quantity: amount,
          unit,
          notes: itemNote.trim() || null,
          is_optional: itemOptional,
        })
        .eq("id", editingItemId)
        .eq("recipe_id", selectedRecipe.id)
        .eq("tenant_id", tenantId)
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error(t("لم يتم تعديل المكون. حاول مرة أخرى.", "Component was not updated. Try again."));
    },
    onSuccess: async () => {
      resetComponentForm();
      setMessage(t("تم تعديل المكون وإعادة حساب تكلفة الوصفة.", "Component updated and recipe cost recalculated."));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const deleteItemMutation = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase
        .from("recipe_items")
        .delete()
        .eq("id", id)
        .eq("recipe_id", selectedId)
        .eq("tenant_id", tenantId)
        .select("id");

      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error(t("لم يتم حذف المكون. ربما تم حذفه بالفعل أو لا تملك الصلاحية.", "Component was not deleted. It may already be deleted or you may not have permission."));
      }
    },
    onSuccess: async () => {
      resetComponentForm();
      setMessage(t("تم حذف المكون وإعادة حساب التكلفة.", "Component deleted and cost recalculated."));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const toggleMutation = useMutation({
    mutationFn: async (recipe: (typeof recipes)[number]) => {
      const { data, error } = await supabase
        .from("recipes")
        .update({ is_active: !recipe.is_active })
        .eq("id", recipe.id)
        .eq("tenant_id", tenantId)
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error(t("لم يتم تغيير حالة الوصفة. تحقق من الصلاحيات.", "Recipe status was not changed. Check your permissions."));
    },
    onSuccess: async () => {
      setMessage(t("تم تحديث حالة الوصفة.", "Recipe status updated."));
      await refresh();
    },
    onError: (error: Error) => setMessage(error.message),
  });

  const startItemEdit = (item: (typeof items)[number]) => {
    setEditingItemId(item.id);
    setComponentType(item.sub_recipe ? "sub_recipe" : "ingredient");
    setIngredientId(item.ingredient_id ?? "");
    setSubRecipeId(item.sub_recipe_id ?? "");
    setQuantity(String(item.quantity));
    setUnit(item.unit);
    setItemNote(item.notes ?? "");
    setItemOptional(item.is_optional);
    setMessage("");
  };

  if (!tenantId) {
    return (
      <ModulePage module="recipes">
        {t("لا يوجد كافيه مرتبط بحسابك حتى الآن.", "No cafe is linked to your account yet.")}
      </ModulePage>
    );
  }

  return (
    <ModulePage module="recipes" wide>
      <div dir={direction} className="space-y-5">
        <header className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">CAFE OS / INVENTORY ENGINE</p>
            <h1 className="mt-1 text-2xl font-bold">{t("مصفوفة الوصفات", "Recipe Matrix")}</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              {t("اربط كل منتج بخاماته مباشرة من جدول واحد. المنتجات صفوف، والخامات أعمدة، والتكلفة تُحسب تلقائيًا من المخزون.", "Map every product to its ingredients in one grid. Products are rows, ingredients are columns, and costs are calculated from inventory.")}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="min-w-24 rounded-lg border bg-card px-4 py-2">
              <div className="text-xl font-bold tabular-nums">{matrixProducts.length}</div>
              <div className="text-xs text-muted-foreground">{t("منتج", "Products")}</div>
            </div>
            <div className="min-w-24 rounded-lg border bg-card px-4 py-2">
              <div className="text-xl font-bold tabular-nums">{rawIngredients.length}</div>
              <div className="text-xs text-muted-foreground">{t("خامة", "Ingredients")}</div>
            </div>
          </div>
        </header>

        <section className="rounded-xl border bg-card p-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(220px,280px)]">
            <div>
              <label className="mb-1 block text-sm font-semibold">{t("بحث عن منتج", "Search products")}</label>
              <input value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder={t("اكتب اسم المنتج أو الحجم...", "Search by product or variant...")}
                className="w-full rounded-lg border bg-background px-3 py-3" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold">{t("التصنيف", "Category")}</label>
              <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}
                className="w-full rounded-lg border bg-background px-3 py-3">
                <option value="all">{t("كل التصنيفات", "All categories")}</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </div>
          </div>
        </section>

        {unlinkedVariants.length > 0 && (
          <section className="rounded-xl border border-amber-500/40 bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold">{t("ربط جماعي للمنتجات دون وصفة", "Bulk-link products without recipes")}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{t(unlinkedVariants.length + " منتجًا/حجمًا بلا وصفة. اختر العناصر المتشابهة واربطها بوصفة موجودة.", unlinkedVariants.length + " products/variants have no recipe. Select matching items and link them to an existing recipe.")}</p>
              </div>
              <button type="button" className="text-sm font-semibold text-primary" onClick={() => setBulkSelectedIds(bulkSelectedIds.length === unlinkedVariants.length ? [] : unlinkedVariants.map(({ variant }) => variant.id))}>
                {bulkSelectedIds.length === unlinkedVariants.length ? t("إلغاء تحديد الكل", "Clear selection") : t("تحديد كل غير المرتبط", "Select all unlinked")}
              </button>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(220px,320px)]">
              <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border p-3">
                {unlinkedVariants.map(({ product, variant }) => (
                  <label key={variant.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={bulkSelectedIds.includes(variant.id)} onChange={(event) => setBulkSelectedIds((current) => event.target.checked ? [...current, variant.id] : current.filter((id) => id !== variant.id))}/>
                    <span>{product.name}{variant.name && variant.name !== "عادي" ? " — " + variant.name : ""}</span>
                  </label>
                ))}
              </div>
              <div className="space-y-3">
                <label className="block text-sm font-semibold">{t("الوصفة الموجودة", "Existing recipe")}
                  <select value={bulkRecipeId} onChange={(event) => setBulkRecipeId(event.target.value)} className="mt-1 w-full rounded-lg border bg-background p-3">
                    <option value="">{t("اختر الوصفة", "Choose recipe")}</option>
                    {recipes.filter((recipe) => recipe.kind === "menu_item" && recipe.is_active).map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.name}</option>)}
                  </select>
                </label>
                <button type="button" disabled={!bulkRecipeId || bulkSelectedIds.length === 0 || bulkLinkMutation.isPending} onClick={() => bulkLinkMutation.mutate()} className="w-full rounded-lg bg-primary px-4 py-3 font-bold text-primary-foreground disabled:opacity-50">
                  {bulkLinkMutation.isPending ? t("جارٍ الربط...", "Linking...") : t("ربط " + bulkSelectedIds.length + " منتج", "Link " + bulkSelectedIds.length + " products")}
                </button>
                <p className="text-xs text-muted-foreground">{t("استخدم الربط الجماعي فقط للمنتجات التي لها نفس المكونات والكميات. الربط لا ينشئ مكونات تلقائيًا.", "Only bulk-link items that share the same ingredients and quantities. Linking does not create recipe components automatically.")}</p>
              </div>
            </div>
          </section>
        )}

        <section className="overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <h2 className="font-bold">{t("جدول ربط المنتجات بالخامات", "Product / Ingredient Grid")}</h2>
              <p className="text-xs text-muted-foreground">{t("اضغط على أي خلية لإدخال الكمية. اتركها فارغة إذا كانت الخامة غير مستخدمة.", "Enter the amount directly in a cell. Leave it blank when the ingredient is not used.")}</p>
              {rawIngredients.length === 0 && <p className="mt-1 text-xs font-medium text-amber-600">{t("الجدول ظاهر، لكن لا توجد خامات نشطة في المخزون لتظهر كأعمدة. أضف الخامات من المخزون أولاً.", "The grid is visible, but there are no active raw materials to use as columns. Add raw materials in Inventory first.")}</p>}
            </div>
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">{t("حفظ تلقائي عند مغادرة الخلية", "Auto-save on cell exit")}</span>
          </div>

          {matrixProducts.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">{t("لا توجد منتجات مطابقة للتصفية.", "No products match these filters.")}</div>
          ) : (
            <div className="max-h-[72vh] overflow-auto">
              <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-muted">
                    <th className="sticky right-0 z-30 min-w-56 border-b border-l bg-muted px-4 py-3 text-start">{t("المنتج", "Product")}</th>
                    {rawIngredients.map((ingredient) => (
                      <th key={ingredient.id} className="min-w-36 border-b border-l px-3 py-3 text-center">
                        <div className="font-bold">{ingredient.name}</div>
                        <div className="mt-1 text-xs font-normal text-muted-foreground">{unitName(ingredient.base_unit)}</div>
                      </th>
                    ))}
                    <th className="min-w-36 border-b px-4 py-3 text-center">{t("تكلفة الخامات", "Ingredient Cost")}</th>
                  </tr>
                </thead>
                <tbody>
                  {matrixProducts.filter(({ product, variant }) => !search.trim() ||
                    `${product.name} ${variant.name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()))
                    .map(({ product, variant }) => {
                      const recipeId = variant.recipe_id ?? null;
                      // Prefer the server-recalculated recipe ingredient cost as the source of truth.
                      // The matrix cell quantities remain editable, but the displayed total must match
                      // the same costing calculation used by the recipe and variant costing views.
                      const linkedRecipe = recipeId ? recipes.find((recipe) => recipe.id === recipeId) : undefined;
                      const calculatedTotal = rawIngredients.reduce((sum, ingredient) =>
                        sum + Number(matrixQuantity(recipeId, ingredient.id) || 0) * Number(ingredient.cost_per_base_unit || 0), 0);
                      const storedIngredientCost = Number(linkedRecipe?.ingredient_cost);
                      const total = linkedRecipe && Number.isFinite(storedIngredientCost)
                        ? storedIngredientCost
                        : calculatedTotal;
                      return (
                        <tr key={variant.id} className="group hover:bg-muted/40">
                          <th className="sticky right-0 z-10 border-b border-l bg-card px-4 py-3 text-start group-hover:bg-muted/40">
                            <div className="font-semibold">{product.name}</div>
                            {variant.name && variant.name !== "عادي" && <div className="mt-1 text-xs text-muted-foreground">{variant.name}</div>}
                            {!recipeId && <div className="mt-1 text-xs text-amber-600">{t("لم تُحدد مكونات بعد", "Not configured yet")}</div>}
                          </th>
                          {rawIngredients.map((ingredient) => {
                            const key = `${variant.id}:${ingredient.id}`;
                            const value = matrixQuantity(recipeId, ingredient.id);
                            return (
                              <td key={ingredient.id} className="border-b border-l p-2 text-center">
                                <input key={`${key}:${value}`} type="number" min="0" step="0.001" defaultValue={value}
                                  aria-label={`${product.name} - ${ingredient.name}`} placeholder="—"
                                  disabled={matrixSaving === key}
                                  onBlur={(event) => { if (event.currentTarget.value !== value) void saveMatrixCell(product, variant, ingredient, event.currentTarget.value); }}
                                  className="w-28 rounded-md border bg-background px-2 py-2.5 text-center tabular-nums outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-50" />
                              </td>
                            );
                          })}
                          <td className="border-b px-4 py-3 text-center font-bold tabular-nums">
                            {total.toLocaleString(numberLocale, { maximumFractionDigits: 3 })} EGP
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
            <span>{t("الوحدات والتكلفة مصدرها بيانات الخامات في المخزون.", "Units and costs come from Inventory ingredient records.")}</span>
            <span>{t("مسح الكمية يحذف مكون الخامة من الوصفة.", "Clearing a quantity removes that ingredient from the recipe.")}</span>
          </footer>
        </section>

        {message && <p role="status" className="rounded-lg border bg-card p-3 text-sm">{message}</p>}
      </div>
    </ModulePage>
  );
}
