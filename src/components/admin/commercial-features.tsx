import { useState } from "react";
import { Save } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";

/** The admin RPCs, called without letting the generated argument types narrow the payloads. */
function rpcCall(name: string, args?: Record<string, unknown>) {
  return supabase.rpc(name as never, (args ?? {}) as never) as unknown as Promise<{
    data: unknown;
    error: { message: string } | null;
  }>;
}
import type { Feature } from "./commercial-types";

type Draft = { id: string; feature_key: string; label_ar: string; description: string; category: string; is_active: boolean; sort_order: string };

const emptyDraft = (): Draft => ({ id: "", feature_key: "", label_ar: "", description: "", category: "general", is_active: true, sort_order: "0" });

/** The catalog every plan draws its switches from. */
export function CommercialFeatures({ ar, rows, loading, onChanged }: {
  ar: boolean;
  rows: Feature[];
  loading: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function save() {
    setError(""); setSuccess("");
    if (!draft.feature_key.trim() || !draft.label_ar.trim()) {
      setError(tr("أدخل مفتاح الميزة واسمها.", "Enter a feature key and label."));
      return;
    }
    setSaving(true);
    const { error: err } = await rpcCall("platform_admin_upsert_feature", {
      _feature_id: draft.id || null,
      _feature_key: draft.feature_key,
      _label_ar: draft.label_ar,
      _description: draft.description,
      _category: draft.category,
      _is_active: draft.is_active,
      _sort_order: Number(draft.sort_order),
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setDraft(emptyDraft());
    setSuccess(tr("تم حفظ الميزة في الكتالوج.", "Feature saved to catalog."));
    await onChanged();
  }

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
      {success && <div role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300">{success}</div>}
      <Card>
        <CardHeader>
          <CardTitle>{draft.id ? tr("تعديل ميزة", "Edit feature") : tr("إضافة ميزة للكتالوج", "Add feature to catalog")}</CardTitle>
          <CardDescription>{tr("إيقاف الميزة يحافظ على سجلاتها ولا يحذفها، والباقات بتختار منها.", "Deactivating keeps its records and removes it from the plan editor.")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-sm">{tr("مفتاح تقني ثابت", "Stable feature key")}
            <Input value={draft.feature_key} disabled={!!draft.id} onChange={(e) => setDraft({ ...draft, feature_key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} placeholder="advanced_kitchen" dir="ltr" />
          </label>
          <label className="space-y-1 text-sm">{tr("الاسم بالعربية", "Arabic label")}
            <Input value={draft.label_ar} onChange={(e) => setDraft({ ...draft, label_ar: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm">{tr("التصنيف", "Category")}
            <Input value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm">{tr("ترتيب العرض", "Sort order")}
            <Input type="number" value={draft.sort_order} onChange={(e) => setDraft({ ...draft, sort_order: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("الوصف", "Description")}
            <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 pt-6 text-sm">
            <input type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} />
            {tr("الميزة متاحة للاستخدام", "Feature enabled")}
          </label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
            <Button onClick={() => void save()} disabled={saving}><Save className="me-2 size-4" />{saving ? tr("جارٍ الحفظ...", "Saving...") : tr("حفظ الميزة", "Save feature")}</Button>
            {draft.id && <Button variant="outline" onClick={() => setDraft(emptyDraft())}>{tr("إلغاء التعديل", "Cancel edit")}</Button>}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="overflow-x-auto p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Key</TableHead>
                <TableHead>{tr("الميزة", "Feature")}</TableHead>
                <TableHead>{tr("التصنيف", "Category")}</TableHead>
                <TableHead>{tr("الحالة", "Status")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{tr("جارٍ التحميل...", "Loading...")}</TableCell></TableRow>
                : rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs">{row.feature_key}</TableCell>
                    <TableCell>{row.label_ar}<p className="text-xs text-muted-foreground">{row.description}</p></TableCell>
                    <TableCell>{row.category}</TableCell>
                    <TableCell><Badge variant={row.is_active ? "default" : "secondary"}>{row.is_active ? tr("نشطة", "Active") : tr("متوقفة", "Disabled")}</Badge></TableCell>
                    <TableCell><Button size="sm" variant="outline" onClick={() => setDraft({ id: row.id, feature_key: row.feature_key, label_ar: row.label_ar, description: row.description ?? "", category: row.category, is_active: row.is_active, sort_order: String(row.sort_order) })}>{tr("تعديل", "Edit")}</Button></TableCell>
                  </TableRow>
                ))}
              {!loading && !rows.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{tr("الكتالوج فاضي.", "The catalog is empty.")}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
