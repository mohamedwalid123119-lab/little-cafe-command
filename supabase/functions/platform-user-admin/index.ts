import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const roleModules: Record<string, string[]> = {
  owner: ["dashboard","pos","products","recipes","cost","inventory","purchasing","suppliers","expenses","reports","employees","settings"],
  manager: ["dashboard","pos","products","recipes","cost","inventory","purchasing","suppliers","expenses","reports"],
  cashier: ["pos"],
  barista: ["pos"],
  captain: ["pos"],
  inventory_manager: ["dashboard","inventory","purchasing","suppliers"],
};
const allowedModules = new Set([
  "dashboard","pos","products","recipes","cost","inventory","purchasing",
  "suppliers","expenses","reports","employees","settings","multi_branch",
  "qr_menu","advanced_analytics",
]);

function normalizeEgyptianPhone(value: unknown): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("0020")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = "20" + digits.slice(1);
  else if (!digits.startsWith("20")) digits = "20" + digits;
  if (!/^20(10|11|12|15)\d{8}$/.test(digits)) {
    throw new Error("أدخل رقم موبايل مصري صحيح بصيغة 01xxxxxxxxx أو +201xxxxxxxxx");
  }
  return "+" + digits;
}

function getSecretKey(): string {
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    const parsed = JSON.parse(secretKeys);
    if (parsed.default) return parsed.default;
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  throw new Error("Supabase server secret key is not configured");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !anonKey) throw new Error("Supabase environment is incomplete");

    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "جلسة الدخول غير صالحة" }, 401);
    const actorId = authData.user.id;

    const { data: roleRows, error: roleError } = await userClient
      .from("user_roles").select("role").eq("user_id", actorId).eq("role", "platform_admin").limit(1);
    if (roleError || !roleRows?.length) return json({ error: "هذه العملية متاحة لمالك المنصة فقط" }, 403);

    const admin = createClient(url, getSecretKey(), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const body = await req.json();
    const action = String(body.action ?? "");
    const tenantId = String(body.tenant_id ?? "");
    const reason = String(body.reason ?? "").trim();

    if (action === "list_branches") {
      if (!tenantId) return json({ error: "الكافيه مطلوب" }, 400);
      const { data, error } = await admin.from("branches")
        .select("id,name,is_active,is_main").eq("tenant_id", tenantId)
        .order("is_main", { ascending: false }).order("name");
      if (error) throw error;
      return json({ branches: data ?? [] });
    }

    // Platform staff accounts are created by the platform owner himself, with the
    // password he sets and the permissions he ticks. The service-role key lives
    // only in this function, so this is the one place that can create an auth user.
    if (
      action === "create_platform_staff" ||
      action === "reset_platform_staff_password" ||
      action === "set_platform_staff_active"
    ) {
      const staffEmail = String(body.email ?? "").trim().toLowerCase();
      const staffName = String(body.full_name ?? "").trim();
      const staffRole = String(body.role ?? "platform_support");
      const staffPassword = String(body.password ?? "");
      const targetId = String(body.user_id ?? "").trim();
      const platformRoles = ["platform_admin", "platform_support"];

      if (!platformRoles.includes(staffRole)) {
        return json({ error: "الصلاحية المحددة غير مدعومة" }, 400);
      }
      if (staffPassword && staffPassword.length < 8) {
        return json({ error: "كلمة المرور يجب أن تكون 8 أحرف على الأقل" }, 400);
      }

      const auditStaff = async (
        staffAction: string,
        entityId: string,
        summary: string,
        details: Record<string, unknown>,
      ) => {
        await admin.from("audit_logs").insert({
          actor_id: actorId,
          action: staffAction,
          entity_type: "platform_staff",
          entity_id: entityId,
          summary,
          details,
        });
      };

      if (action === "create_platform_staff") {
        if (!staffEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(staffEmail)) {
          return json({ error: "أدخل بريدًا إلكترونيًا صحيحًا" }, 400);
        }
        if (!staffPassword) return json({ error: "كلمة المرور مطلوبة" }, 400);

        const { data: created, error: createError } = await admin.auth.admin.createUser({
          email: staffEmail,
          password: staffPassword,
          email_confirm: true,
          user_metadata: { full_name: staffName || staffEmail },
        });
        if (createError || !created?.user) {
          return json({ error: createError?.message ?? "تعذر إنشاء حساب الموظف" }, 400);
        }

        const { error: grantError } = await admin
          .from("user_roles")
          .insert({ user_id: created.user.id, role: staffRole });
        if (grantError) {
          // No half-created account: if the role cannot be granted, the login goes away too.
          await admin.auth.admin.deleteUser(created.user.id);
          return json({ error: grantError.message }, 400);
        }

        await auditStaff(
          "platform_staff.created",
          created.user.id,
          `إنشاء حساب ${staffName || staffEmail} بصلاحية ${staffRole}`,
          { email: staffEmail, role: staffRole },
        );
        return json({ user_id: created.user.id, email: staffEmail, role: staffRole });
      }

      if (!targetId) return json({ error: "الحساب المطلوب غير محدد" }, 400);
      const { data: target, error: targetError } = await admin.auth.admin.getUserById(targetId);
      if (targetError || !target?.user) return json({ error: "الحساب غير موجود" }, 404);
      const targetEmail = target.user.email ?? "";

      if (action === "reset_platform_staff_password") {
        if (!staffPassword) return json({ error: "كلمة المرور الجديدة مطلوبة" }, 400);
        const { error } = await admin.auth.admin.updateUserById(targetId, { password: staffPassword });
        if (error) return json({ error: error.message }, 400);
        await auditStaff(
          "platform_staff.password_reset",
          targetId,
          `إعادة تعيين كلمة مرور ${targetEmail}`,
          { email: targetEmail },
        );
        return json({ ok: true });
      }

      const active = body.active === true;
      if (!active && targetId === actorId) {
        return json({ error: "لا يمكنك تعطيل الحساب الذي تسجل الدخول به الآن" }, 400);
      }

      const { error: banError } = await admin.auth.admin.updateUserById(targetId, {
        ban_duration: active ? "none" : "876000h",
      });
      if (banError) return json({ error: banError.message }, 400);

      if (active) {
        const { error } = await admin
          .from("user_roles")
          .upsert({ user_id: targetId, role: staffRole }, { onConflict: "user_id,role" });
        if (error) return json({ error: error.message }, 400);
      } else {
        const { error } = await admin
          .from("user_roles")
          .delete()
          .eq("user_id", targetId)
          .in("role", platformRoles);
        if (error) return json({ error: error.message }, 400);
      }

      await auditStaff(
        active ? "platform_staff.reactivated" : "platform_staff.deactivated",
        targetId,
        `${active ? "تفعيل" : "تعطيل"} حساب ${targetEmail}`,
        { email: targetEmail, role: staffRole },
      );
      return json({ ok: true });
    }

    if (!tenantId) return json({ error: "الكافيه مطلوب" }, 400);
    if (reason.length < 5 || reason.length > 1000) {
      return json({ error: "سبب الإجراء مطلوب (من 5 إلى 1000 حرف)" }, 400);
    }
    const { data: tenant, error: tenantError } = await admin.from("tenants")
      .select("id,name").eq("id", tenantId).maybeSingle();
    if (tenantError) throw tenantError;
    if (!tenant) return json({ error: "الكافيه غير موجود" }, 404);

    if (action === "create_or_link") {
      const phone = normalizeEgyptianPhone(body.phone);
      const displayName = String(body.display_name ?? "").trim();
      const role = String(body.role ?? "cashier");
      const branchId = body.branch_id ? String(body.branch_id) : null;
      const modules = Array.isArray(body.modules) ? body.modules.map(String) : roleModules[role];
      const password = String(body.password ?? "");
      if (!displayName || displayName.length > 100) return json({ error: "اسم المستخدم مطلوب وبحد أقصى 100 حرف" }, 400);
      if (!roleModules[role]) return json({ error: "الدور المحدد غير مدعوم" }, 400);
      if (!Array.isArray(modules) || modules.some((m: string) => !allowedModules.has(m))) {
        return json({ error: "قائمة الصلاحيات تحتوي على وحدة غير معروفة" }, 400);
      }
      if (branchId) {
        const { data: branch, error } = await admin.from("branches").select("id")
          .eq("id", branchId).eq("tenant_id", tenantId).maybeSingle();
        if (error) throw error;
        if (!branch) return json({ error: "الفرع المحدد لا يتبع هذا الكافيه" }, 400);
      }

      let existingUser: any = null;
      for (let page = 1; page <= 100; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        const users = data.users ?? [];
        existingUser = users.find((u: any) => u.user_metadata?.phone_login === phone) ?? null;
        if (existingUser || users.length < 1000) break;
      }

      let userId: string;
      let accountCreated = false;
      if (existingUser) {
        userId = existingUser.id;
        const { error: updateUserError } = await admin.auth.admin.updateUserById(userId, {
          user_metadata: {
            ...(existingUser.user_metadata ?? {}),
            full_name: displayName,
            phone_login: phone,
            account_type: "cafe_staff",
          },
        });
        if (updateUserError) throw updateUserError;
      } else {
        if (password.length < 8) return json({ error: "كلمة المرور الأولية مطلوبة ولا تقل عن 8 أحرف" }, 400);
        const digits = phone.replace(/\D/g, "");
        const syntheticEmail = `staff.${digits}@login.cafeos.invalid`;
        const { data, error } = await admin.auth.admin.createUser({
          email: syntheticEmail,
          password,
          email_confirm: true,
          user_metadata: {
            full_name: displayName,
            phone_login: phone,
            account_type: "cafe_staff",
            email_hidden: true,
          },
        });
        if (error) throw error;
        if (!data.user) throw new Error("تعذر إنشاء حساب المستخدم");
        userId = data.user.id;
        accountCreated = true;
      }

      const { data: existingMembership, error: membershipLookupError } = await admin.from("memberships")
        .select("id,is_active,role").eq("tenant_id", tenantId).eq("user_id", userId).maybeSingle();
      if (membershipLookupError) throw membershipLookupError;

      let membershipId: string;
      if (existingMembership?.is_active) {
        return json({ error: "المستخدم مرتبط بالفعل بهذا الكافيه. استخدم تعديل الصلاحيات بدل الإضافة." }, 409);
      } else if (existingMembership) {
        const { data, error } = await admin.from("memberships").update({
          is_active: true, updated_at: new Date().toISOString(),
        }).eq("id", existingMembership.id).select("id").single();
        if (error) throw error;
        membershipId = data.id;
      } else {
        const { data, error } = await admin.from("memberships").insert({
          tenant_id: tenantId, user_id: userId, role, branch_id: branchId,
          modules, is_active: true, invited_by: actorId,
        }).select("id").single();
        if (error) {
          if (accountCreated) await admin.auth.admin.deleteUser(userId);
          throw error;
        }
        membershipId = data.id;
      }

      const { error: auditError } = await admin.from("audit_logs").insert({
        tenant_id: tenantId, actor_id: actorId,
        action: existingMembership ? "platform_admin.membership_restored_or_reassigned" : "platform_admin.membership_created",
        entity_type: "membership", entity_id: membershipId,
        summary: existingMembership ? "إعادة تفعيل أو تعديل عضوية مستخدم" : "إنشاء حساب وربطه بكافيه",
        details: {
          reason, phone, display_name: displayName, role, branch_id: branchId,
          account_created: accountCreated,
          previous_membership_active: existingMembership?.is_active ?? null,
        },
      });
      if (auditError) throw auditError;
      return json({ ok: true, user_id: userId, membership_id: membershipId, phone, account_created: accountCreated });
    }

    if (action === "reset_password") {
      const userId = String(body.user_id ?? "");
      const password = String(body.password ?? "");
      if (!userId) return json({ error: "المستخدم مطلوب" }, 400);
      if (password.length < 8) return json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" }, 400);
      const { data: membership, error: membershipError } = await admin.from("memberships")
        .select("id").eq("tenant_id", tenantId).eq("user_id", userId).maybeSingle();
      if (membershipError) throw membershipError;
      if (!membership) return json({ error: "المستخدم غير مرتبط بهذا الكافيه" }, 404);
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) throw error;
      const { error: auditError } = await admin.from("audit_logs").insert({
        tenant_id: tenantId, actor_id: actorId,
        action: "platform_admin.user_password_reset",
        entity_type: "user", entity_id: userId,
        summary: "إعادة تعيين كلمة مرور مستخدم بواسطة إدارة المنصة",
        details: { reason, membership_id: membership.id },
      });
      if (auditError) throw auditError;
      return json({ ok: true, user_id: userId });
    }

    return json({ error: "Unsupported action" }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "حدث خطأ غير متوقع";
    return json({ error: message }, 400);
  }
});
