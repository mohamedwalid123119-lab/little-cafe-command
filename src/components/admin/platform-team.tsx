import { useState } from "react";
import { Plus, ShieldCheck, UserPlus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

/**
 * A throwaway client used only to create the account itself. It keeps no session,
 * so creating a team member never replaces the owner's own login in this browser.
 */
function signupClient() {
  const url = import.meta.env["VITE_SUPABASE_URL"] as string;
  const key = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

const rpcCall = (name: string, args?: Record<string, unknown>) =>
  supabase.rpc(name as never, (args ?? {}) as never) as unknown as Promise<{ data: unknown; error: { message: string } | null }>;

export type PlatformStaff = { user_id: string; email: string | null; role: string; created_at: string };

/**
 * The platform's own team. An account can be created here with its role in one step,
 * and an existing account can be given either role without going through signup.
 */
export function PlatformTeam({ ar, locale, staff, loading, onChanged }: {
  ar: boolean;
  locale: string;
  staff: PlatformStaff[];
  loading: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [mode, setMode] = useState<"create" | "grant">("create");
  const [createDraft, setCreateDraft] = useState({ displayName: "", email: "", password: "", role: "platform_support", reason: "" });
  const [grantDraft, setGrantDraft] = useState({ email: "", role: "platform_support", enabled: true, reason: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const roleLabel = (role: string) => (role === "platform_admin" ? tr("مالك المنصة", "Platform owner") : tr("موظف دعم", "Support staff"));

  async function createStaff() {
    setError(""); setSuccess("");
    if (!createDraft.email.includes("@") || createDraft.password.length < 8 || !createDraft.displayName.trim() || createDraft.reason.trim().length < 5) {
      setError(tr("اسم وبريد صحيح وكلمة مرور ٨ أحرف على الأقل وسبب من ٥ حروف.", "A name, a valid email, an 8-character password and a reason of 5+ characters."));
      return;
    }
    setSaving(true);
    const { data, error: invokeError } = await supabase.functions.invoke("platform-user-admin", {
      body: {
        action: "create_platform_staff",
        email: createDraft.email.trim().toLowerCase(),
        password: createDraft.password,
        display_name: createDraft.displayName.trim(),
        platform_role: createDraft.role,
        reason: createDraft.reason.trim(),
      },
    });
    setSaving(false);
    let message = (data as { error?: string } | null)?.error ?? (invokeError ? invokeError.message : "");
    // The admin function may not be redeployed yet. Signing up through a throwaway
    // client creates the same account without a session, then the role is granted.
    if (message && /unsupported action|failed to send|non-2xx/i.test(message)) {
      const client = signupClient();
      const { error: signupError } = await client.auth.signUp({
        email: createDraft.email.trim().toLowerCase(),
        password: createDraft.password,
        options: { data: { full_name: createDraft.displayName.trim(), account_type: "platform_staff" } },
      });
      if (signupError && !/already|registered/i.test(signupError.message)) {
        setSaving(false);
        setError(signupError.message);
        return;
      }
      const { error: roleError } = await rpcCall("platform_admin_set_platform_role", {
        _email: createDraft.email.trim().toLowerCase(),
        _role: createDraft.role,
        _enabled: true,
        _reason: createDraft.reason.trim(),
      });
      message = roleError?.message ?? "";
    }
    if (message) {
      setSaving(false);
      setError(message);
      return;
    }
    setCreateDraft({ displayName: "", email: "", password: "", role: "platform_support", reason: "" });
    setSuccess(tr("اتعمل الحساب وبقى في فريق المنصة.", "The account is created and on the platform team."));
    await onChanged();
  }

  async function grantRole(email: string, role: string, enabled: boolean, reason: string) {
    setError(""); setSuccess("");
    if (reason.trim().length < 5) {
      setError(tr("اكتب سبب التغيير (٥ حروف على الأقل).", "Enter a reason of 5+ characters."));
      return;
    }
    setSaving(true);
    const { error: err } = await rpcCall("platform_admin_set_platform_role", {
      _email: email,
      _role: role,
      _enabled: enabled,
      _reason: reason.trim(),
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setGrantDraft({ email: "", role: "platform_support", enabled: true, reason: "" });
    setSuccess(enabled ? tr("اتمنح الدور.", "The role is granted.") : tr("اتسحب الدور.", "The role is removed."));
    await onChanged();
  }

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
      {success && <div role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300">{success}</div>}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={mode === "create" ? "default" : "outline"} onClick={() => setMode("create")}><UserPlus className="me-2 size-4" />{tr("حساب دعم جديد", "New team account")}</Button>
        <Button size="sm" variant={mode === "grant" ? "default" : "outline"} onClick={() => setMode("grant")}><ShieldCheck className="me-2 size-4" />{tr("صلاحية لحساب موجود", "Role for an existing account")}</Button>
      </div>

      {mode === "create" ? (
        <Card>
          <CardHeader>
            <CardTitle>{tr("إنشاء حساب في فريق المنصة", "Create a platform team account")}</CardTitle>
            <CardDescription>{tr("الحساب بيتعمل من هنا بكلمة مرور مؤقتة، والدور بيتحدد في نفس الخطوة.", "The account is created here with a temporary password and its role in the same step.")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1 text-sm">{tr("اسم الموظف", "Name")}<Input value={createDraft.displayName} onChange={(e) => setCreateDraft({ ...createDraft, displayName: e.target.value })} /></label>
            <label className="space-y-1 text-sm">{tr("البريد الإلكتروني", "Email")}<Input dir="ltr" type="email" value={createDraft.email} onChange={(e) => setCreateDraft({ ...createDraft, email: e.target.value })} placeholder="support@example.com" /></label>
            <label className="space-y-1 text-sm">{tr("كلمة مرور مؤقتة", "Temporary password")}<Input type="password" value={createDraft.password} onChange={(e) => setCreateDraft({ ...createDraft, password: e.target.value })} /></label>
            <label className="space-y-1 text-sm">{tr("الدور", "Role")}
              <select value={createDraft.role} onChange={(e) => setCreateDraft({ ...createDraft, role: e.target.value })} className="h-10 w-full rounded-md border bg-background px-3">
                <option value="platform_support">{tr("موظف دعم", "Support staff")}</option>
                <option value="platform_admin">{tr("مالك المنصة", "Platform owner")}</option>
              </select>
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">{tr("سبب الإنشاء (إلزامي)", "Reason (required)")}<Input value={createDraft.reason} onChange={(e) => setCreateDraft({ ...createDraft, reason: e.target.value })} /></label>
            <div className="sm:col-span-2 lg:col-span-3">
              <Button onClick={() => void createStaff()} disabled={saving}><Plus className="me-2 size-4" />{saving ? tr("جارٍ الإنشاء...", "Creating...") : tr("إنشاء الحساب", "Create account")}</Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{tr("منح أو سحب دور", "Grant or remove a role")}</CardTitle>
            <CardDescription>{tr("الحساب لازم يكون مسجل بالفعل. مالك المنصة الوحيد مينفعش يتشال.", "The account must already exist. The last remaining platform owner cannot be removed.")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">{tr("البريد الإلكتروني", "Email")}<Input dir="ltr" type="email" value={grantDraft.email} onChange={(e) => setGrantDraft({ ...grantDraft, email: e.target.value })} /></label>
            <label className="space-y-1 text-sm">{tr("الدور", "Role")}
              <select value={grantDraft.role} onChange={(e) => setGrantDraft({ ...grantDraft, role: e.target.value })} className="h-10 w-full rounded-md border bg-background px-3">
                <option value="platform_support">{tr("موظف دعم", "Support staff")}</option>
                <option value="platform_admin">{tr("مالك المنصة", "Platform owner")}</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("الإجراء", "Action")}
              <select value={grantDraft.enabled ? "1" : "0"} onChange={(e) => setGrantDraft({ ...grantDraft, enabled: e.target.value === "1" })} className="h-10 w-full rounded-md border bg-background px-3">
                <option value="1">{tr("منح", "Grant")}</option>
                <option value="0">{tr("سحب", "Remove")}</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("سبب التغيير", "Reason")}<Input value={grantDraft.reason} onChange={(e) => setGrantDraft({ ...grantDraft, reason: e.target.value })} /></label>
            <div className="sm:col-span-2 lg:col-span-4">
              <Button disabled={saving || !grantDraft.email.includes("@")} onClick={() => void grantRole(grantDraft.email.trim(), grantDraft.role, grantDraft.enabled, grantDraft.reason)}>
                {saving ? tr("جارٍ الحفظ...", "Saving...") : tr("تطبيق", "Apply")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>{tr("أعضاء فريق المنصة", "Platform team members")}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {loading ? <p className="text-sm text-muted-foreground">{tr("جارٍ التحميل...", "Loading...")}</p>
            : staff.map((member) => (
              <div key={`${member.user_id}-${member.role}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
                <div className="min-w-0">
                  <div className="truncate font-semibold">{member.email || member.user_id}</div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant={member.role === "platform_admin" ? "default" : "outline"}>{roleLabel(member.role)}</Badge>
                    <span>{new Date(member.created_at).toLocaleDateString(locale)}</span>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    const reason = window.prompt(tr("سبب سحب الصلاحية (٥ حروف على الأقل)", "Reason for removing the role (5+ characters)"), "");
                    if (!reason) return;
                    void grantRole(member.email || "", member.role, false, reason);
                  }}
                >
                  {tr("سحب الصلاحية", "Remove role")}
                </Button>
              </div>
            ))}
          {!loading && !staff.length && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{tr("لا يوجد أعضاء فريق.", "No platform team members.")}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
