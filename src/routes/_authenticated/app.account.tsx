import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { KeyRound, ShieldCheck } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { useAppPreferences } from "@/components/app-preferences";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/app/account")({
  head: () => ({ meta: [{ title: "My Account — CAFE OS" }] }),
  component: AccountPage,
});
const authRoute = getRouteApi("/_authenticated");

function AccountPage() {
  const { user } = authRoute.useRouteContext();
  const { language } = useAppPreferences();
  const hasEmailPassword = Boolean(user.identities?.some((identity) => identity.provider === "email"));
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);

  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) return toast.error("كلمة المرور لازم تكون 8 أحرف على الأقل.");
    if (password !== confirm) return toast.error("تأكيد كلمة المرور غير مطابق.");
    if (hasEmailPassword && !currentPassword) return toast.error("اكتب كلمة المرور الحالية أولًا.");
    setSaving(true);
    const { error } = await supabase.auth.updateUser({
      password,
      ...(hasEmailPassword ? { current_password: currentPassword } : {}),
    });
    setSaving(false);
    if (error) return toast.error(error.message || "تعذر تغيير كلمة المرور.");
    setCurrentPassword("");
    setPassword("");
    setConfirm("");
    toast.success("تم تغيير كلمة المرور بنجاح.");
  }

  return (
    <ModulePage module="settings" wide titleOverride={language === "ar" ? "حسابي" : "My Account"} descriptionOverride={language === "ar" ? "إعدادات دخولك الشخصية وأمان حسابك." : "Your personal sign-in and account security settings."}>
      <div dir="rtl" className="mx-auto max-w-2xl space-y-6">
        <div>
          <h2 className="text-2xl font-bold">حسابي</h2>
          <p className="mt-1 text-sm text-muted-foreground">إعدادات دخولك الشخصية وأمان حسابك.</p>
        </div>
        <section className="rounded-xl border bg-card p-5">
          <div className="mb-4 flex items-center gap-3">
            <div className="rounded-lg bg-primary/10 p-3"><KeyRound className="size-5 text-primary"/></div>
            <div><h3 className="font-bold">تغيير كلمة المرور</h3><p className="text-sm text-muted-foreground">تقدر تغير كلمة المرور بنفسك في أي وقت.</p></div>
          </div>
          <form onSubmit={changePassword} className="space-y-4">
            {hasEmailPassword ? (
              <div><label className="mb-1.5 block text-sm font-medium">كلمة المرور الحالية</label><input className="w-full rounded-lg border bg-background px-3 py-2.5 text-sm" type="password" autoComplete="current-password" value={currentPassword} onChange={(e)=>setCurrentPassword(e.target.value)} required/></div>
            ) : (
              <p className="rounded-lg bg-muted/50 p-3 text-sm">حسابك مسجل عبر Google. تقدر تضيف كلمة مرور خاصة للدخول بها بجانب Google.</p>
            )}
            <div><label className="mb-1.5 block text-sm font-medium">{hasEmailPassword ? "كلمة المرور الجديدة" : "كلمة المرور"}</label><input className="w-full rounded-lg border bg-background px-3 py-2.5 text-sm" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e)=>setPassword(e.target.value)} required/><p className="mt-1 text-xs text-muted-foreground">8 أحرف على الأقل.</p></div>
            <div><label className="mb-1.5 block text-sm font-medium">تأكيد كلمة المرور</label><input className="w-full rounded-lg border bg-background px-3 py-2.5 text-sm" type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={(e)=>setConfirm(e.target.value)} required/></div>
            <button disabled={saving} className="rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "جارٍ الحفظ..." : "حفظ كلمة المرور الجديدة"}</button>
          </form>
        </section>
        <div className="flex items-start gap-3 rounded-xl border border-green-600/20 bg-green-600/5 p-4 text-sm">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-green-600"/>
          <p>كلمة المرور تخص حسابك أنت فقط. تغييرها لا يغيّر صلاحياتك أو الكافيه المرتبط بحسابك.</p>
        </div>
      </div>
    </ModulePage>
  );
}
