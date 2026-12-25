import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ModulePage } from "@/components/module-page";
import { useAppPreferences } from "@/components/app-preferences";
import { q } from "@/lib/queries";
import { PERMISSION_KEYS, ROLE_LABELS, roleDefaultModules, type PermissionKey } from "@/lib/permissions";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/app/employees")({ head: () => ({ meta: [{ title: "Employees — CAFE OS" }] }), component: Page });
const authRoute = getRouteApi("/_authenticated");
type StaffRole = "manager" | "cashier" | "barista" | "shisha" | "captain" | "inventory_manager";
type Draft = { name:string; phone:string; password:string; role:StaffRole; branchId:string; modules:string[]; reason:string };
type Edit = { id:string; name:string; phone:string; role:StaffRole; branchId:string; modules:string[]; active:boolean; reason:string };
const roles:Record<StaffRole,string>={manager:ROLE_LABELS.manager,cashier:ROLE_LABELS.cashier,barista:ROLE_LABELS.barista,shisha:ROLE_LABELS.shisha,captain:ROLE_LABELS.captain,inventory_manager:ROLE_LABELS.inventory_manager};
const allModules = Object.keys(PERMISSION_KEYS) as PermissionKey[];
// The deployed tenant-user-admin answers a role it does not know with this exact sentence.
const UNKNOWN_ROLE_REFUSAL="راجع الاسم وكلمة المرور والوظيفة";
// The deployed tenant-user-admin answers a support session with this sentence: it looks for an
// owner membership only, and a platform admin working a cafe is not a member of that cafe.
const SUPPORT_SESSION_REFUSAL="إدارة الموظفين متاحة لمالك الكافيه";
function localDigits(phone:string){const d=phone.replace(/\D/g,"");return d.startsWith("0020")?d.slice(2):d.startsWith("20")?d.slice(2):d;}
async function readEdgeFunctionError(error: unknown): Promise<string | null> {
 const context=(error as {context?:unknown}|null)?.context;
 if(context && typeof context==="object" && "clone" in context && typeof (context as Response).clone==="function"){
  try { const payload=await (context as Response).clone().json() as {error?:unknown}; if(typeof payload.error==="string" && payload.error.trim()) return payload.error; } catch { /* Fall back to the SDK message. */ }
 }
 return null;
}
function Page(){
 const {user}=authRoute.useRouteContext(); const {data:ms}=useSuspenseQuery(q.myMemberships(user.id)); const m=ms[0]; const {language}=useAppPreferences();
 if(!m)return <ModulePage module="employees">لا يوجد كافيه مرتبط بحسابك.</ModulePage>;
 return <ModulePage module="employees" wide><Employees tenantId={m.tenant_id} canManage={m.role==="owner"} ownerUserId={user.id}/></ModulePage>;
}
function Employees({tenantId,canManage,ownerUserId}:{tenantId:string;canManage:boolean;ownerUserId:string}){
 const {data:members}=useSuspenseQuery(q.members(tenantId)); const {data:branches}=useSuspenseQuery(q.branches(tenantId));
 const qc=useQueryClient(); const [search,setSearch]=useState(""); const [roleFilter,setRoleFilter]=useState("all"); const [status,setStatus]=useState("all");
 const [creating,setCreating]=useState(false); const [editing,setEditing]=useState<Edit|null>(null); const [ownerName,setOwnerName]=useState<string|null>(null); const [resetting,setResetting]=useState<{id:string;name:string;password:string;reason:string}|null>(null); const [deleting,setDeleting]=useState<{id:string;name:string;reason:string}|null>(null); const [busy,setBusy]=useState(false); const createInFlight=useRef(false);
 const [draft,setDraft]=useState<Draft>({name:"",phone:"",password:"",role:"cashier",branchId:branches.find(b=>b.is_main)?.id??branches[0]?.id??"",modules:roleDefaultModules("cashier"),reason:"إضافة موظف جديد"});
 const field="w-full rounded-lg border bg-background px-3 py-2.5 text-sm"; const label="mb-1 block text-sm font-medium";
 const filtered=useMemo(()=>members.filter(m=>{const s=search.trim().toLowerCase();return(!s||(m.profile?.full_name??"").toLowerCase().includes(s)||(m.profile?.phone??"").includes(s))&&(roleFilter==="all"||m.role===roleFilter)&&(status==="all"||(status==="active"?m.is_active:!m.is_active));}),[members,search,roleFilter,status]);
 const refresh=()=>qc.invalidateQueries({queryKey:["members",tenantId]});
 async function saveOwnerName(e:React.FormEvent){e.preventDefault();if(ownerName===null)return;const name=ownerName.trim();if(!name){toast.error("اكتب اسم المالك.");return;}setBusy(true);const {error}=await supabase.from("profiles").update({full_name:name}).eq("id",ownerUserId);setBusy(false);if(error){toast.error(error.message);return;}toast.success("تم تحديث اسم المالك.");setOwnerName(null);await refresh();}
 const toggle=(arr:string[],v:string)=>arr.includes(v)?arr.filter(x=>x!==v):[...arr,v];
 async function create(e:React.FormEvent){
  e.preventDefault();
  if(createInFlight.current)return;
  const localPhone=localDigits(draft.phone);
  if(!/^01[0125]\d{8}$/.test(localPhone)){toast.error("رقم الموبايل المصري غير صحيح");return;}
  if(!draft.branchId){toast.error("اختار الفرع قبل إنشاء حساب الموظف.");return;}
  createInFlight.current=true;
  setBusy(true);
  try{
   const body={action:"create",tenant_id:tenantId,display_name:draft.name,phone:draft.phone,password:draft.password,role:draft.role,branch_id:draft.branchId||null,modules:draft.modules,reason:draft.reason};
   const first=await supabase.functions.invoke("tenant-user-admin",{body});
   const refusal=first.data?.error??(await readEdgeFunctionError(first.error))??first.error?.message??"";
   const failed=Boolean(first.error||first.data?.error);
   if(failed&&refusal.includes(UNKNOWN_ROLE_REFUSAL)&&draft.role==="shisha"){
    // The tenant-user-admin build deployed on the project predates the shisha role: it answers
    // every shisha hire with the same "check the name, password and job" refusal and makes no
    // account at all. The repository copy already knows the role, so this path disappears the
    // moment that function is redeployed. Until then, create the account on a role it accepts
    // and set the real role and its empty permissions in the database.
    const before=new Set(members.map(x=>x.id));
    const retry=await supabase.functions.invoke("tenant-user-admin",{body:{...body,role:"cashier",modules:["pos"]}});
    const retryRefusal=retry.data?.error??(await readEdgeFunctionError(retry.error))??retry.error?.message??"";
    if(retry.error||retry.data?.error){toast.error(retryRefusal||"تعذر إنشاء الحساب");return;}
    let membershipId=(retry.data as {membership_id?:string}|null)?.membership_id;
    if(!membershipId){
     const fresh=await qc.fetchQuery(q.members(tenantId));
     membershipId=fresh.find(x=>!before.has(x.id)&&localDigits(x.profile?.phone??"")===localPhone)?.id;
    }
    if(!membershipId){toast.error("تم إنشاء الحساب لكن تعذر ضبط وظيفته. افتح شاشة الموظفين وعدّل وظيفته إلى صنايعي شيشة.");await refresh();return;}
    const {error:accessError}=await supabase.rpc("owner_update_employee_access",{_tenant:tenantId,_membership:membershipId,_role:"shisha",_branch:draft.branchId,_modules:[],_is_active:true,_reason:draft.reason});
    if(accessError){
     // Never leave behind a cashier with till access that the owner never asked for.
     await supabase.functions.invoke("tenant-user-admin",{body:{action:"delete_employee",tenant_id:tenantId,membership_id:membershipId,reason:"سحب حساب لم تكتمل صلاحياته"}});
     toast.error(accessError.message);
     return;
    }
   } else if(failed){
    toast.error(refusal||"تعذر إنشاء الحساب");
    return;
   }
   toast.success("تم إنشاء حساب الموظف");
   setCreating(false);
   setDraft({name:"",phone:"",password:"",role:"cashier",branchId:branches.find(b=>b.is_main)?.id??branches[0]?.id??"",modules:[...roleDefaultModules("cashier")],reason:"إضافة موظف جديد"});
   await refresh();
  }catch(error){toast.error(error instanceof Error?error.message:"تعذر إنشاء الحساب");}
  finally{createInFlight.current=false;setBusy(false);}
 }
 async function deleteEmployee(e:React.FormEvent){e.preventDefault();if(!deleting)return;setBusy(true);const {data,error}=await supabase.functions.invoke("tenant-user-admin",{body:{action:"delete_employee",tenant_id:tenantId,membership_id:deleting.id,reason:deleting.reason}});setBusy(false);if(error||data?.error){toast.error(data?.error??error?.message??"تعذر حذف الموظف");return;}await supabase.rpc("owner_mark_member_deleted",{_tenant:tenantId,_membership:deleting.id,_reason:deleting.reason});toast.success("تم حذف الموظف من الكافيه");setDeleting(null);await refresh();}
 async function resetPassword(e:React.FormEvent){
  e.preventDefault();
  if(!resetting)return;
  setBusy(true);
  const body={action:"reset_password",tenant_id:tenantId,membership_id:resetting.id,password:resetting.password,reason:resetting.reason};
  const first=await supabase.functions.invoke("tenant-user-admin",{body});
  const refusal=first.data?.error??(await readEdgeFunctionError(first.error))??first.error?.message??"";
  const failed=Boolean(first.error||first.data?.error);
  if(failed&&refusal.includes(SUPPORT_SESSION_REFUSAL)){
   // The deployed tenant-user-admin only accepts an active owner membership, so a platform
   // admin working through an operational support session is refused. platform-user-admin is
   // already deployed and accepts a platform admin for the same reset, so the support session
   // is served there instead of leaving the owner's support tool unable to reset a password.
   const member=members.find(x=>x.id===resetting.id);
   if(!member?.user_id){setBusy(false);toast.error(refusal||"تعذر تغيير كلمة المرور");return;}
   const fallback=await supabase.functions.invoke("platform-user-admin",{body:{action:"reset_password",tenant_id:tenantId,user_id:member.user_id,password:resetting.password,reason:resetting.reason}});
   setBusy(false);
   const fallbackRefusal=fallback.data?.error??(await readEdgeFunctionError(fallback.error))??fallback.error?.message??"";
   if(fallback.error||fallback.data?.error){toast.error(fallbackRefusal||refusal||"تعذر تغيير كلمة المرور");return;}
   toast.success("تم تغيير كلمة مرور الموظف");
   setResetting(null);
   return;
  }
  setBusy(false);
  if(failed){toast.error(refusal||"تعذر تغيير كلمة المرور");return;}
  toast.success("تم تغيير كلمة مرور الموظف");
  setResetting(null);
 }
 async function save(e:React.FormEvent){
  e.preventDefault();
  if(!editing)return;
  if(!editing.branchId){toast.error("اختار فرعًا للموظف قبل حفظ التعديلات.");return;}
  setBusy(true);
  const body={action:"update",tenant_id:tenantId,membership_id:editing.id,role:editing.role,branch_id:editing.branchId||null,modules:editing.modules,is_active:editing.active,reason:editing.reason};
  const first=await supabase.functions.invoke("tenant-user-admin",{body});
  const refusal=first.data?.error??(await readEdgeFunctionError(first.error))??first.error?.message??"";
  const failed=Boolean(first.error||first.data?.error);
  if(failed&&refusal.includes(UNKNOWN_ROLE_REFUSAL)&&editing.role==="shisha"){
   // Same stale function as in create(): it cannot name the shisha role at all, so the job and
   // its permissions are saved through the database instead of the function.
   const {error:accessError}=await supabase.rpc("owner_update_employee_access",{_tenant:tenantId,_membership:editing.id,_role:editing.role,_branch:editing.branchId,_modules:editing.modules,_is_active:editing.active,_reason:editing.reason});
   setBusy(false);
   if(accessError){toast.error(accessError.message);return;}
   toast.success("تم تحديث صلاحيات الموظف");
   setEditing(null);
   await refresh();
   return;
  }
  setBusy(false);
  if(failed){toast.error(refusal||"تعذر حفظ التعديلات");return;}
  toast.success("تم تحديث صلاحيات الموظف");
  setEditing(null);
  await refresh();
 }
 const active=members.filter(m=>m.is_active).length;
 return <div dir="rtl" className="space-y-6">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-bold">إدارة الموظفين</h2><p className="mt-1 text-sm text-muted-foreground">إنشاء حسابات الفريق وتحديد صلاحيات كل موظف.</p></div>{canManage&&<button onClick={()=>setCreating(!creating)} className="rounded-lg bg-primary px-4 py-2.5 font-semibold text-primary-foreground">{creating?"إغلاق":"+ إضافة موظف"}</button>}</div>
  <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">إجمالي الموظفين</p><p className="mt-2 text-2xl font-bold">{members.length}</p></div><div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">نشط</p><p className="mt-2 text-2xl font-bold text-green-600">{active}</p></div><div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">موقوف</p><p className="mt-2 text-2xl font-bold">{members.length-active}</p></div></div>
  {!canManage&&<div className="rounded-xl border border-amber-500/40 p-4 text-sm">إدارة الحسابات والصلاحيات متاحة لمالك الكافيه فقط.</div>}
  {creating&&canManage&&<form onSubmit={create} className="space-y-4 rounded-xl border bg-card p-4"><div><h3 className="text-lg font-bold">إضافة موظف جديد</h3><p className="text-sm text-muted-foreground">الموظف هيدخل من نفس رابط CAFE OS برقم الموبايل وكلمة المرور.</p></div>
   <div className="grid gap-3 sm:grid-cols-2"><div><label className={label}>اسم الموظف</label><input className={field} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})} required/></div><div><label className={label}>رقم الموبايل</label><input className={field} value={draft.phone} onChange={e=>setDraft({...draft,phone:e.target.value})} placeholder="01012345678" inputMode="tel" required/></div><div><label className={label}>كلمة المرور الأولية</label><input className={field} type="password" minLength={8} value={draft.password} onChange={e=>setDraft({...draft,password:e.target.value})} required/></div><div><label className={label}>الوظيفة</label><select className={field} value={draft.role} onChange={e=>{const role=e.target.value as StaffRole;setDraft({...draft,role,modules:roleDefaultModules(role)});}}>{Object.entries(roles).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></div><div><label className={label}>الفرع</label><select className={field} value={draft.branchId} onChange={e=>setDraft({...draft,branchId:e.target.value})} required><option value="">اختار الفرع</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></div></div>
   <div><p className="mb-2 text-sm font-semibold">صلاحيات الوصول</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{allModules.map(k=><label key={k} className="flex items-center gap-2 rounded-lg border p-2.5 text-sm"><input type="checkbox" checked={draft.modules.includes(k)} onChange={()=>setDraft(d=>({...d,modules:toggle(d.modules,k) }))}/>{PERMISSION_KEYS[k as PermissionKey]}</label>)}</div></div>
   <div><label className={label}>سبب الإجراء</label><input className={field} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})} minLength={5} required/></div><div className="flex justify-end"><button disabled={busy} className="rounded-lg bg-primary px-5 py-2 font-semibold text-primary-foreground">{busy?"جارٍ الإنشاء...":"إنشاء الحساب"}</button></div>
  </form>}
  <div className="grid gap-3 md:grid-cols-3"><input className={field} value={search} onChange={e=>setSearch(e.target.value)} placeholder="بحث بالاسم أو رقم الموبايل"/><select className={field} value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option value="all">كل الوظائف</option>{Object.entries(roles).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select><select className={field} value={status} onChange={e=>setStatus(e.target.value)}><option value="all">كل الحالات</option><option value="active">نشط</option><option value="inactive">موقوف</option></select></div>
  {ownerName!==null&&<form onSubmit={saveOwnerName} className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"><div className="min-w-[220px] flex-1"><label className={label}>اسم المالك</label><input className={field} value={ownerName} onChange={e=>setOwnerName(e.target.value)} required/></div><button disabled={busy} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">{busy?"جارٍ الحفظ...":"حفظ الاسم"}</button><button type="button" className="rounded-lg border px-4 py-2.5 text-sm" onClick={()=>setOwnerName(null)}>إلغاء</button></form>}
  <section className="overflow-x-auto rounded-xl border bg-card"><table className="w-full min-w-[680px] text-right text-sm"><thead className="bg-muted/50"><tr>{["الموظف","الموبايل","الوظيفة","الفرع","الحالة","الإجراء"].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{filtered.map(m=><tr key={m.id} className="border-t"><td className="p-3 font-semibold">{m.profile?.full_name?.trim() || (m.role === "owner" ? "المالك" : "بدون اسم")}</td><td className="p-3">{m.profile?.phone??"—"}</td><td className="p-3">{m.role === "owner" ? ROLE_LABELS.owner : roles[m.role as StaffRole]??m.role}</td><td className="p-3">{branches.find(b=>b.id===m.branch_id)?.name??"غير محدد"}</td><td className="p-3">{m.is_active?"نشط":"موقوف"}</td><td className="p-3">{canManage&&m.role==="owner"&&m.user_id===ownerUserId&&<button className="rounded-md border px-3 py-1.5" onClick={()=>setOwnerName(m.profile?.full_name??"")}>تعديل الاسم</button>}{canManage&&m.role!=="owner"&&<div className="flex flex-wrap gap-2"><button className="rounded-md border px-3 py-1.5" onClick={()=>setEditing({id:m.id,name:m.profile?.full_name??"",phone:m.profile?.phone??"",role:m.role as StaffRole,branchId:m.branch_id??"",modules:m.modules??roleDefaultModules(m.role as StaffRole)??[],active:m.is_active,reason:"تعديل صلاحيات الموظف"})}>تعديل الصلاحيات</button><button className="rounded-md border border-amber-500/50 px-3 py-1.5 text-amber-600" onClick={()=>setResetting({id:m.id,name:m.profile?.full_name??m.profile?.phone??"الموظف",password:"",reason:"إعادة تعيين كلمة مرور الموظف"})}>تغيير كلمة المرور</button><button className="rounded-md border border-red-500/50 px-3 py-1.5 text-red-600" onClick={()=>setDeleting({id:m.id,name:m.profile?.full_name??m.profile?.phone??"الموظف",reason:"حذف حساب الموظف من الكافيه"})}>حذف الحساب</button></div>}</td></tr>)}</tbody></table>{filtered.length===0&&<p className="p-8 text-center text-sm text-muted-foreground">لا توجد نتائج.</p>}</section>
  {deleting&&<form onSubmit={deleteEmployee} className="space-y-4 rounded-xl border border-red-500/40 bg-card p-4"><h3 className="text-lg font-bold text-red-600">تأكيد حذف حساب {deleting.name}</h3><p className="text-sm text-muted-foreground">سيتم إلغاء عضوية الموظف في هذا الكافيه ومنعه من الدخول إليه. ستظل سجلات عملياته السابقة محفوظة. إذا لم يكن مرتبطًا بكافيه آخر، سيتم حظر تسجيل دخوله نهائيًا.</p><div><label className={label}>سبب الحذف</label><input className={field} minLength={5} value={deleting.reason} onChange={e=>setDeleting({...deleting,reason:e.target.value})} required/></div><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border px-4 py-2" onClick={()=>setDeleting(null)}>إلغاء</button><button disabled={busy} className="rounded-lg bg-red-600 px-5 py-2 text-white">{busy?"جارٍ الحذف...":"تأكيد حذف الحساب"}</button></div></form>}
  {resetting&&<form onSubmit={resetPassword} className="space-y-4 rounded-xl border border-amber-500/30 bg-card p-4"><h3 className="text-lg font-bold">تغيير كلمة مرور: {resetting.name}</h3><p className="text-sm text-muted-foreground">سيتم استبدال كلمة المرور الحالية، ولن يتم عرضها مرة أخرى.</p><div><label className={label}>كلمة المرور الجديدة</label><input className={field} type="password" minLength={8} autoComplete="new-password" value={resetting.password} onChange={e=>setResetting({...resetting,password:e.target.value})} required/></div><div><label className={label}>سبب الإجراء</label><input className={field} minLength={5} value={resetting.reason} onChange={e=>setResetting({...resetting,reason:e.target.value})} required/></div><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border px-4 py-2" onClick={()=>setResetting(null)}>إلغاء</button><button disabled={busy} className="rounded-lg bg-primary px-5 py-2 text-primary-foreground">{busy?"جارٍ التغيير...":"تأكيد تغيير كلمة المرور"}</button></div></form>}
  {editing&&<form onSubmit={save} className="space-y-4 rounded-xl border bg-card p-4"><h3 className="text-lg font-bold">تعديل صلاحيات {editing.name||editing.phone}</h3><div className="grid gap-3 sm:grid-cols-2"><div><label className={label}>الوظيفة</label><select className={field} value={editing.role} onChange={e=>{const role=e.target.value as StaffRole;setEditing({...editing,role,modules:[...roleDefaultModules(role)]});}}>{Object.entries(roles).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></div><div><label className={label}>الفرع</label><select className={field} value={editing.branchId} onChange={e=>setEditing({...editing,branchId:e.target.value})}><option value="">غير محدد</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></div></div><div><p className="mb-2 text-sm font-semibold">الصلاحيات</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{allModules.map(k=><label key={k} className="flex items-center gap-2 rounded-lg border p-2.5 text-sm"><input type="checkbox" checked={editing.modules.includes(k)} onChange={()=>setEditing(d=>d?{...d,modules:toggle(d.modules,k)}:d)}/>{PERMISSION_KEYS[k]}</label>)}</div></div><label className="flex items-center gap-2 rounded-lg border p-3 text-sm"><input type="checkbox" checked={editing.active} onChange={e=>setEditing({...editing,active:e.target.checked})}/>الحساب نشط ومسموح له بالدخول</label><div><label className={label}>سبب التعديل</label><input className={field} value={editing.reason} onChange={e=>setEditing({...editing,reason:e.target.value})} minLength={5} required/></div><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border px-4 py-2" onClick={()=>setEditing(null)}>إلغاء</button><button disabled={busy} className="rounded-lg bg-primary px-5 py-2 text-primary-foreground">{busy?"جارٍ الحفظ...":"حفظ التعديلات"}</button></div></form>}
 </div>;
}
