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
  shisha: [],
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
      // A platform team member is not a cafe member: the account and the platform role
    // are created together, so the owner never has to send someone through signup first.
    if (action === "create_platform_staff") {
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      const displayName = String(body.display_name ?? "").trim();
      const platformRole = String(body.platform_role ?? "platform_support");
      if (platformRole !== "platform_support" && platformRole !== "platform_admin") {
        return json({ error: "الدور المحدد غير مدعوم" }, 400);
      }
      if (!email.includes("@") || email.length > 200) return json({ error: "بريد إلكتروني غير صالح" }, 400);
      if (password.length < 8) return json({ error: "كلمة المرور 8 أحرف على الأقل" }, 400);
      if (!displayName || displayName.length > 100) return json({ error: "اسم الموظف مطلوب" }, 400);
      if (reason.length < 5 || reason.length > 1000) {
        return json({ error: "سبب الإجراء مطلوب (من 5 إلى 1000 حرف)" }, 400);
      }

      let userId: string | null = null;
      let created = false;
      const { data: createdUser, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: displayName, account_type: "platform_staff" },
      });
      if (createError || !createdUser?.user) {
        const message = String(createError?.message ?? "");
        if (!/already|exists|registered/i.test(message)) {
          return json({ error: message || "تعذر إنشاء الحساب" }, 400);
        }
        for (let page = 1; page <= 100; page += 1) {
          const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
          if (error) throw error;
          const users = data.users ?? [];
          const found = users.find((candidate: any) => String(candidate.email ?? "").toLowerCase() === email);
          if (found) { userId = found.id; break; }
          if (users.length < 1000) break;
        }
        if (!userId) return json({ error: "في حساب بالبريد ده بس مش قادر أوصله" }, 400);
      } else {
        userId = createdUser.user.id;
        created = true;
      }

      const { error: roleError } = await admin.from("user_roles")
        .upsert({ user_id: userId, role: platformRole }, { onConflict: "user_id,role" });
      if (roleError) throw roleError;

      await admin.from("audit_logs").insert({
        tenant_id: null,
        actor_id: actorId,
        action: created ? "platform_staff.created" : "platform_role.granted",
        entity_type: "platform_staff",
        entity_id: userId,
        summary: `${created ? "إنشاء حساب" : "منح دور"} في فريق المنصة: ${email} · ${platformRole}`,
        details: { email, role: platformRole, reason, created },
      });

      return json({ user_id: userId, email, role: platformRole, created });
    }

    if (!tenantId) return json({ error: "الكافيه مطلوب" }, 400);
      const { data, error } = await admin.from("branches")
        .select("id,name,is_active,is_main").eq("tenant_id", tenantId)
        .order("is_main", { ascending: false }).order("name");
      if (error) throw error;
      return json({ branches: data ?? [] });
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
