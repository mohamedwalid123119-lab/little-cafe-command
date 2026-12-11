type PgLikeError = { code?: string; message?: string; details?: string | null };

/** Turns database errors into short Arabic messages for the user. */
export function friendlyError(e: unknown): string {
  const err = (e ?? {}) as PgLikeError;
  const msg = err.message ?? String(e);
  switch (err.code) {
    case "23505":
      return "الاسم مستخدم بالفعل، اختر اسماً آخر";
    case "23503":
      return "لا يمكن الحذف لأن هذا العنصر مستخدم في ريسبي أو منتج أو إضافة";
    case "23514":
      return "قيمة غير صالحة، راجع الأرقام المدخلة";
    case "42501":
      return "ليس لديك صلاحية لهذا الإجراء، أو أن اشتراك الكافيه موقوف";
  }
  if (/row-level security/i.test(msg)) return "ليس لديك صلاحية لهذا الإجراء، أو أن اشتراك الكافيه موقوف";
  if (/Invalid login credentials/i.test(msg)) return "البريد الإلكتروني أو كلمة المرور غير صحيحة";
  if (/user is banned/i.test(msg)) return "حساب هذا الموظف موقوف. كلّم مالك الكافيه لإعادة تفعيله";
  if (/Email not confirmed/i.test(msg)) return "يجب تأكيد البريد الإلكتروني أولاً، راجع صندوق الوارد";
  if (/User already registered/i.test(msg)) return "هذا البريد مسجل بالفعل، سجّل الدخول";
  if (/Password should be/i.test(msg)) return "كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل";
  if (/For security purposes/i.test(msg)) return "استنى شوية قبل ما تطلب رابط جديد";
  if (/rate limit|too many requests/i.test(msg)) return "طلبات كتير في وقت قصير، استنى دقيقة وجرب تاني";
  if (/link is invalid or has expired|invalid or has expired/i.test(msg)) return "الرابط ده انتهت صلاحيته، اطلب رابط جديد من صفحة تسجيل الدخول";
  if (/Auth session missing|session_not_found/i.test(msg)) return "الرابط ده انتهت صلاحيته، اطلب رابط جديد من صفحة تسجيل الدخول";
  if (/Unable to validate email address|invalid format/i.test(msg)) return "البريد الإلكتروني مش مكتوب صح";
  if (/Signups not allowed|signup is disabled/i.test(msg)) return "التسجيل مقفول دلوقتي، كلّمنا على واتساب";
  if (/New password should be different/i.test(msg)) return "كلمة المرور الجديدة لازم تكون مختلفة عن القديمة";
  if (/Failed to fetch|NetworkError|Load failed|network request failed/i.test(msg)) return "في مشكلة في الاتصال، اتأكد من النت وجرب تاني";
  // Anything still carrying Latin letters is a provider message the owner should not read in English.
  if (!/[\u0600-\u06FF]/.test(msg)) return "حصلت مشكلة، جرب تاني بعد شوية";
  return msg;
}
