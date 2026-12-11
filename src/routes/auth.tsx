
import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  BarChart3,
  Check,
  ChefHat,
  ChevronDown,
  Coffee,
  CreditCard,
  LayoutDashboard,
  Loader2,
  Menu,
  Package,
  Printer,
  QrCode,
  ScanLine,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  TrendingUp,
  UtensilsCrossed,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authService } from "@/lib/auth/service";
import { supabase } from "@/integrations/supabase/client";
import { friendlyError } from "@/lib/errors";
import heroCoffee from "@/assets/hero-coffee.jpg";

const IS_CONTROL_APP = import.meta.env.VITE_APP_MODE === "control";
const STAFF_LOGIN_DOMAIN = "login.cafeos.invalid";
function normalizeEgyptianPhoneForLogin(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("0020")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = "20" + digits.slice(1);
  else if (!digits.startsWith("20")) digits = "20" + digits;
  if (!/^20(10|11|12|15)\d{8}$/.test(digits)) return null;
  return digits;
}
function staffLoginEmail(value: string) {
  const digits = normalizeEgyptianPhoneForLogin(value);
  return digits ? `staff.${digits}@${STAFF_LOGIN_DOMAIN}` : null;
}

// Production callback target: never send deployed authentication flows to localhost.
const APP_ORIGIN = IS_CONTROL_APP ? "https://cafe-os-control.cafeos.workers.dev" : "https://little-cafe-command.cafeos.workers.dev";


export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>) => ({
    redirect:
      typeof s.redirect === "string" &&
      s.redirect.startsWith("/") &&
      !s.redirect.startsWith("//")
        ? s.redirect
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: IS_CONTROL_APP ? "CAFE OS Control | مركز التحكم" : "Little Cafe Command | إدارة كافيهك بذكاء" },
      {
        name: "description",
        content:
          "نظام متكامل لإدارة الكافيهات: المبيعات والمخازن والموظفين والتكاليف والمنيو الرقمي والطلبات.",
      },
    ],
  }),
  component: AuthPage,
});

const features = [
  {
    icon: ShoppingBag,
    title: "نقطة البيع والكاشير",
    description: "استقبل الطلبات وسجل المبيعات وتابع الفواتير من شاشة تشغيل منظمة.",
  },
  {
    icon: Package,
    title: "إدارة المخازن",
    description: "تابع الخامات والمنتجات والكميات وحركة المخزون.",
  },
  {
    icon: ChefHat,
    title: "الريسبيات والتكلفة",
    description: "احسب تكلفة المكونات وتابع تكلفة كل منتج وهامش ربحه.",
  },
  {
    icon: Users,
    title: "إدارة الموظفين",
    description: "أنشئ حسابات فريق العمل وحدد صلاحيات كل موظف.",
  },
  {
    icon: Wallet,
    title: "المصروفات والمشتريات",
    description: "سجل المصروفات والمشتريات وتابع الحركة المالية.",
  },
  {
    icon: BarChart3,
    title: "التقارير والتحليلات",
    description: "راجع المبيعات والتكاليف والمصروفات ونتائج التشغيل.",
  },
  {
    icon: CreditCard,
    title: "إدارة الموردين",
    description: "نظم بيانات الموردين وسجل عمليات الشراء.",
  },
  {
    icon: LayoutDashboard,
    title: "لوحة تحكم موحدة",
    description: "تابع أقسام الكافيه من واجهة واحدة.",
  },
];

const faqs = [
  {
    q: "هل أحتاج إلى خبرة في الكمبيوتر؟",
    a: "واجهة النظام مصممة لتكون واضحة وسهلة الاستخدام، ويمكنك التعرف على الأقسام تدريجيًا.",
  },
  {
    q: "كيف أبدأ استخدام النظام؟",
    a: "أنشئ حسابك، ثم استكمل إعداد بيانات الكافيه وأضف المنتجات والخامات والموظفين.",
  },
  {
    q: "هل يمكن إضافة موظفين؟",
    a: "يمكنك إدارة حسابات الموظفين وتحديد الصلاحيات المتاحة لكل دور من داخل النظام.",
  },
  {
    q: "هل يمكن استخدام النظام من الهاتف؟",
    a: "واجهة النظام تتكيف مع أحجام الشاشات المختلفة.",
  },
  {
    q: "هل يمكن للعميل الطلب بنفسه من الترابيزة؟",
    a: "الفكرة أن يمسح العميل QR Code الخاص بترابيزة جلوسه، ويتصفح المنيو ويرسل طلبه مباشرة دون الحاجة إلى تحميل تطبيق.",
  },
  {
    q: "هل يمكن تجهيز منيو للطباعة؟",
    a: "يمكن تجهيز تصميم منيو بهوية الكافيه، إلى جانب نسخة رقمية مناسبة للموبايل.",
  },
  {
    q: "هل أستطيع متابعة المخزون والمبيعات معًا؟",
    a: "النظام يحتوي على أقسام للمبيعات والمخازن والمشتريات والتقارير.",
  },
];

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

function PwaInstallButton({ label = "ثبّت تطبيق CAFE OS" }: { label?: string }) {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(isStandalone);

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
      setShowInstructions(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  async function installApp() {
    if (!installPrompt) {
      setShowInstructions(true);
      return;
    }

    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallPrompt(null);
    if (choice.outcome === "accepted") setInstalled(true);
  }

  if (installed) return null;

  return (
    <>
      <div className="fixed inset-x-0 bottom-4 z-[100] flex justify-center px-4">
        <Button
          type="button"
          onClick={installApp}
          className="install-cta-glow relative h-12 gap-2 overflow-hidden rounded-full border border-[#ffe3a0] bg-gradient-to-b from-[#f0cf82] to-[#bd9145] px-6 text-sm font-extrabold text-[#17120a] shadow-[0_5px_22px_rgba(198,161,91,0.24)] transition-transform duration-300 hover:scale-[1.025] hover:from-[#f7dda0] hover:to-[#cba052] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d78e] focus-visible:ring-offset-2"
        >
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 install-cta-shimmer" />
          <Smartphone className="relative z-10 size-5" />
          <span className="relative z-10">{label}</span>
          <ArrowLeft className="relative z-10 size-4" />
        </Button>
        <style>{`
          @keyframes cafeInstallGlow {
            0%, 100% {
              box-shadow: 0 0 0 1px rgba(245, 215, 142, .28), 0 0 10px 2px rgba(230, 185, 91, .22), 0 8px 26px rgba(198, 161, 91, .18);
            }
            50% {
              box-shadow: 0 0 0 2px rgba(255, 226, 158, .72), 0 0 24px 8px rgba(230, 185, 91, .48), 0 8px 34px rgba(198, 161, 91, .32);
            }
          }
          @keyframes cafeInstallShimmer {
            0%, 100% { opacity: .08; transform: translateX(115%) skewX(-18deg); }
            50% { opacity: .48; transform: translateX(-115%) skewX(-18deg); }
          }
          .install-cta-glow { animation: cafeInstallGlow 2.4s ease-in-out infinite; }
          .install-cta-shimmer {
            width: 38%;
            background: linear-gradient(90deg, transparent, rgba(255,255,255,.72), transparent);
            animation: cafeInstallShimmer 2.4s ease-in-out infinite;
          }
          @media (prefers-reduced-motion: reduce) {
            .install-cta-glow, .install-cta-shimmer { animation: none !important; }
          }
        `}</style>
      </div>

      {showInstructions && (
        <div
          className="fixed inset-0 z-[110] flex items-end justify-center bg-black/60 p-4 sm:items-center"
          role="presentation"
          onClick={() => setShowInstructions(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-help-title"
            dir="rtl"
            className="w-full max-w-md rounded-2xl border bg-card p-6 text-card-foreground shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="install-help-title" className="text-lg font-bold">
                تثبيت CAFE OS على جهازك
              </h2>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setShowInstructions(false)}
                className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
              >
                <X className="size-5" />
              </button>
            </div>
            <p className="mt-4 text-sm leading-7 text-muted-foreground">
              {/iPhone|iPad|iPod/i.test(navigator.userAgent)
                ? "اضغط على زر المشاركة في Safari، ثم اختر «إضافة إلى الشاشة الرئيسية»، وبعدها اضغط «إضافة»."
                : "افتح قائمة المتصفح (⋮)، ثم اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» حسب المتصفح."}
            </p>
            <Button
              type="button"
              className="mt-5 w-full"
              onClick={() => setShowInstructions(false)}
            >
              فهمت
            </Button>
          </section>
        </div>
      )}
    </>
  );
}

function AuthPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();

  // Protected-route redirects should open the login form, not account registration.
  const [isRegister, setIsRegister] = useState(!search.redirect && !IS_CONTROL_APP);
  const [isEmployeeLogin, setIsEmployeeLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [activeFaq, setActiveFaq] = useState<number | null>(0);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    // If a protected route redirects into an already-mounted auth page,
    // always switch the form from registration to sign-in.
    if (search.redirect || IS_CONTROL_APP) setIsRegister(false);
  }, [search.redirect]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 260);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const openRegistration = () => {
    document.getElementById("account")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  async function handleOAuth() {
    setBusy(true);

    try {
      const { error } = await authService.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: new URL(
            search.redirect ?? (IS_CONTROL_APP ? "/admin" : "/app"),
            APP_ORIGIN,
          ).toString(),
        },
      });

      if (error) throw error;
    } catch (error) {
      toast.error(
        friendlyError(error as Parameters<typeof friendlyError>[0]),
      );
      setBusy(false);
    }
  }

  async function requestPasswordReset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (resetBusy) return;

    const email = resetEmail.trim().toLowerCase();

    if (!email.includes("@")) {
      toast.error("اكتب بريد إلكتروني صحيح");
      return;
    }

    setResetBusy(true);

    try {
      const { error } = await authService.resetPasswordForEmail(email, {
        redirectTo: new URL("/reset-password", APP_ORIGIN).toString(),
      });

      if (error) throw error;

      setResetSent(true);
      toast.success("لو البريد ده مسجل عندنا، هيوصلك رابط على بريدك");
    } catch (error) {
      toast.error(
        friendlyError(error as Parameters<typeof friendlyError>[0]),
      );
    } finally {
      setResetBusy(false);
    }
  }

  async function submitEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const form = new FormData(e.currentTarget);
    const identifier = String(form.get("email") ?? "").trim();
    const email = identifier.toLowerCase();
    const password = String(form.get("password") ?? "");

    if (!identifier || !password) {
      toast.error("أدخل البريد الإلكتروني أو رقم الموبايل وكلمة المرور");
      return;
    }

    if (isRegister && !email.includes("@")) {
      toast.error("أدخل بريدًا إلكترونيًا صحيحًا لإنشاء حساب مالك الكافيه");
      return;
    }

    if (isRegister && password.length < 8) {
      toast.error("كلمة المرور يجب ألا تقل عن 8 أحرف");
      return;
    }

    setBusy(true);

    try {
      if (isRegister) {
        const { data, error } = await authService.signUp({
          email,
          password,
          options: {
            emailRedirectTo: new URL("/onboarding", APP_ORIGIN).toString(),
          },
        });

        if (error) throw error;

        if (!data.session) {
          toast.error(
            "تم إنشاء الحساب، لكن تأكيد البريد لا يزال مفعلاً في إعدادات المصادقة.",
          );
          return;
        }

        toast.success("تم إنشاء حسابك بنجاح");
        navigate({ to: "/onboarding", replace: true });
        return;
      }

      const loginEmail = identifier.includes("@") ? email : staffLoginEmail(identifier);
      if (!loginEmail) {
        toast.error("رقم الموبايل غير صحيح. استخدم رقمًا مصريًا مثل 01012345678");
        return;
      }
      const { error } = await authService.signInWithPassword({
        email: loginEmail,
        password,
      });

      if (error) throw error;

      if (IS_CONTROL_APP) {
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError || !userData.user) throw userError ?? new Error("تعذر التحقق من هوية الحساب.");
        const { data: roles, error: roleError } = await supabase.from("user_roles").select("role").eq("user_id", userData.user.id);
        if (roleError || !roles?.some((item) => item.role === "platform_admin" || item.role === "platform_support")) {
          await authService.signOut();
          throw new Error("هذا الحساب غير مصرح له بدخول مركز التحكم.");
        }
      }

      toast.success("تم تسجيل الدخول بنجاح");
      navigate({ to: search.redirect ?? (IS_CONTROL_APP ? "/admin" : "/app"), replace: true });
    } catch (error) {
      toast.error(
        friendlyError(error as Parameters<typeof friendlyError>[0]),
      );
    } finally {
      setBusy(false);
    }
  }

  if (IS_CONTROL_APP) return <ControlLoginPage busy={busy} onSubmit={submitEmail} />;

  return (
    <main
      dir="rtl"
      className="min-h-screen overflow-hidden bg-background text-foreground"
    >
      <PwaInstallButton />
      {/* HEADER */}
      <header className="sticky top-0 z-50 border-b bg-background/95 backdrop-blur-xl">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-4 md:px-8">
          <Link
            to="/auth"
            className="flex items-center gap-2 text-xl font-bold text-primary"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10">
              <Coffee className="size-6" />
            </span>
            <span>
              LITTLE CAFE
              <span className="block text-[10px] font-medium tracking-[3px] text-muted-foreground">
                COMMAND
              </span>
            </span>
          </Link>

          <nav className="hidden items-center gap-7 text-sm font-medium text-muted-foreground lg:flex">
            <a href="#features" className="hover:text-primary">المميزات</a>
            <a href="#smart-menu" className="hover:text-primary">المنيو الذكي</a>
            <a href="#how" className="hover:text-primary">كيف يعمل؟</a>
            <a href="#benefits" className="hover:text-primary">الفوائد</a>
            <a href="#faq" className="hover:text-primary">الأسئلة الشائعة</a>
          </nav>

          <div className="hidden items-center gap-3 md:flex">
            <Button
              variant="ghost"
              onClick={() => {
                setIsRegister(false);
                openRegistration();
              }}
            >
              تسجيل الدخول
            </Button>
            <Button
              onClick={() => {
                setIsRegister(true);
                openRegistration();
              }}
            >
              ابدأ الآن <ArrowLeft className="mr-2 size-4" />
            </Button>
          </div>

          <button
            type="button"
            aria-label="القائمة"
            onClick={() => setMobileMenu(!mobileMenu)}
            className="rounded-lg border p-2 lg:hidden"
          >
            {mobileMenu ? (
              <X className="size-5" />
            ) : (
              <Menu className="size-5" />
            )}
          </button>
        </div>

        {mobileMenu && (
          <div className="border-t bg-background px-5 py-5 lg:hidden">
            <nav className="flex flex-col gap-5 text-sm">
              <a href="#features" onClick={() => setMobileMenu(false)}>المميزات</a>
              <a href="#smart-menu" onClick={() => setMobileMenu(false)}>المنيو الذكي</a>
              <a href="#how" onClick={() => setMobileMenu(false)}>كيف يعمل؟</a>
              <a href="#benefits" onClick={() => setMobileMenu(false)}>الفوائد</a>
              <a href="#faq" onClick={() => setMobileMenu(false)}>الأسئلة الشائعة</a>
              <button
                type="button"
                className="text-right font-bold text-primary"
                onClick={() => {
                  setMobileMenu(false);
                  setIsRegister(false);
                  openRegistration();
                }}
              >
                تسجيل الدخول
              </button>
            </nav>
          </div>
        )}
      </header>

      {/* STICKY MINI REGISTRATION BAR */}
      <div
        className={`registration-bar-glow fixed inset-x-0 top-[72px] z-40 border-b bg-background/95 shadow-lg backdrop-blur-xl transition-all duration-300 ${
          scrolled
            ? "translate-y-0 opacity-100"
            : "pointer-events-none -translate-y-full opacity-0"
        }`}
      >
        <button
          type="button"
          onClick={openRegistration}
          className="registration-bar-content mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-3 text-right md:px-8"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Coffee className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold">
                Little Cafe Command
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                سجّل وابدأ إدارة كافيهك
              </span>
            </span>
          </span>
          <span className="registration-bar-cta flex shrink-0 items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground">
            فتح التسجيل <ArrowLeft className="size-4" />
          </span>
        </button>
      </div>

      <style>{`
        @keyframes cafeRegistrationGlow {
          0%, 100% {
            box-shadow: 0 0 0 1px rgba(214, 180, 92, .12), 0 0 12px 2px rgba(214, 180, 92, .08), 0 12px 32px rgba(0, 0, 0, .18);
            border-color: rgba(214, 180, 92, .28);
          }
          50% {
            box-shadow: 0 0 0 2px rgba(255, 226, 158, .38), 0 0 28px 7px rgba(214, 180, 92, .20), 0 14px 38px rgba(0, 0, 0, .26);
            border-color: rgba(255, 226, 158, .62);
          }
        }
        @keyframes cafeRegistrationCtaGlow {
          0%, 100% { box-shadow: 0 0 8px 1px rgba(214, 180, 92, .16); }
          50% { box-shadow: 0 0 18px 5px rgba(214, 180, 92, .38); }
        }
        .registration-bar-glow {
          animation: cafeRegistrationGlow 2.8s ease-in-out infinite;
          border-bottom-color: rgba(214, 180, 92, .38);
        }
        .registration-bar-cta {
          animation: cafeRegistrationCtaGlow 2.4s ease-in-out infinite;
          transition: background-color .2s ease, transform .2s ease;
        }
        .registration-bar-content:hover .registration-bar-cta { transform: translateX(-2px); }
        .registration-card-glow {
          animation: cafeRegistrationGlow 3.2s ease-in-out infinite;
          transition: border-color .3s ease, box-shadow .3s ease;
        }
        .registration-section-glow {
          background-image: radial-gradient(ellipse at 82% 48%, rgba(214, 180, 92, .055), transparent 48%);
        }
        @media (prefers-reduced-motion: reduce) {
          .registration-bar-glow, .registration-bar-cta, .registration-card-glow {
            animation: none !important;
          }
        }
      `}</style>

      {/* REGISTRATION */}
      <section
        id="account"
        className="registration-section-glow scroll-mt-24 border-b bg-[#10110f] px-4 py-10 text-white md:py-14"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-10 lg:grid-cols-[1fr_440px]">
          <div className="order-2 max-w-2xl lg:order-1">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#d6b45c]/30 bg-[#d6b45c]/10 px-4 py-2 text-xs font-semibold text-[#d6b45c]">
              <Zap className="size-4" />
              نظام متكامل لإدارة الكافيهات
            </span>

            <h1 className="mt-6 text-3xl font-bold leading-relaxed md:text-5xl">
              كل تفاصيل كافيهك
              <span className="block text-[#d6b45c]">في مكان واحد</span>
            </h1>

            <p className="mt-5 max-w-xl text-sm leading-8 text-gray-300 md:text-base">
              من المبيعات والمخازن إلى الموظفين والتكاليف والتقارير.
              اكتشف طريقة أكثر تنظيمًا لمتابعة تشغيل كافيهك واتخاذ قراراتك.
            </p>

            <div className="mt-7 grid gap-3 sm:grid-cols-2">
              {[
                "متابعة المبيعات والطلبات",
                "حساب تكلفة المنتجات",
                "إدارة المخزون والخامات",
                "تقارير الأداء والربحية",
              ].map((item) => (
                <div key={item} className="flex items-center gap-2 text-sm text-gray-200">
                  <Check className="size-4 shrink-0 text-[#d6b45c]" />
                  {item}
                </div>
              ))}
            </div>
          </div>

          <div className="registration-card-glow order-1 rounded-2xl border border-[#6d5525] bg-[#171715] p-5 shadow-2xl sm:p-7 lg:order-2">
            <div className="mb-4 rounded-xl border border-[#d6b45c]/30 bg-[#d6b45c]/5 p-3 text-center">
              <p className="text-sm font-semibold text-white">موظف في كافيه مشترك في النظام؟</p>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setIsRegister(false);
                  setIsEmployeeLogin(true);
                  openRegistration();
                }}
                className="mt-3 w-full border-[#d6b45c]/50 bg-transparent text-[#d6b45c] hover:bg-[#d6b45c]/10 hover:text-[#d6b45c]"
              >
                دخول الموظفين برقم الموبايل
              </Button>
            </div>

            <div className="mb-6 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-[#d6b45c]/10 text-[#d6b45c]">
                <Coffee className="size-6" />
              </div>
              <h2 className="mt-4 text-xl font-bold text-[#d6b45c]">
                {resetMode
                  ? "استعادة كلمة المرور"
                  : isRegister
                    ? "إنشاء حساب كافيه جديد"
                    : "أهلاً بك مجدداً"}
              </h2>
              <p className="mt-2 text-sm text-gray-400">
                {resetMode
                  ? "هنبعتلك رابط تختار منه كلمة مرور جديدة"
                  : isRegister
                    ? "أنشئ حسابك وابدأ إدارة الكافيه"
                    : "سجل دخولك للمتابعة"}
              </p>
            </div>

            <div className="space-y-3">
              {!isEmployeeLogin && !resetMode && <Button
                type="button"
                disabled={busy}
                onClick={() => void handleOAuth()}
                className="h-12 w-full bg-white font-bold text-black hover:bg-gray-200"
              >
                {busy ? (
                  <Loader2 className="ml-2 size-4 animate-spin" />
                ) : (
                  <span className="ml-2 text-lg font-black">G</span>
                )}
                المتابعة باستخدام Google
              </Button>}

            </div>

            {!resetMode && (
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-gray-700" />
                <span className="text-xs text-gray-500">{isRegister ? "أو بالبريد الإلكتروني" : isEmployeeLogin ? "بيانات دخول الموظف" : "بالبريد الإلكتروني أو رقم الموبايل"}</span>
                <div className="h-px flex-1 bg-gray-700" />
              </div>
            )}

            {resetMode ? (
              <form key="password-reset" onSubmit={requestPasswordReset} className="space-y-4">
                <p className="text-sm leading-7 text-gray-400">
                  اكتب بريدك الإلكتروني وهنبعتلك رابط تختار منه كلمة مرور جديدة.
                </p>

                <div className="space-y-2">
                  <Label className="text-gray-300">البريد الإلكتروني</Label>
                  <Input
                    name="reset-email"
                    type="email"
                    dir="ltr"
                    required
                    autoComplete="email"
                    placeholder="example@gmail.com"
                    value={resetEmail}
                    onChange={(event) => setResetEmail(event.target.value)}
                    className="border-gray-700 bg-[#0d0e0c] text-white"
                  />
                </div>

                {resetSent && (
                  <p className="rounded-lg border border-[#d6b45c]/30 bg-[#d6b45c]/5 p-3 text-xs leading-6 text-gray-300">
                    لو البريد ده مسجل عندنا، هيوصلك رابط لتعيين كلمة مرور جديدة خلال دقايق. لو مالقيتوش، شوف مجلد الرسائل المزعجة، وبعدين ابعت تاني من هنا.
                  </p>
                )}

                <Button
                  type="submit"
                  disabled={resetBusy}
                  className="h-12 w-full bg-[#d6b45c] text-base font-bold text-black hover:bg-[#bd9b43]"
                >
                  {resetBusy && <Loader2 className="ml-2 size-4 animate-spin" />}
                  ابعتلي رابط إعادة التعيين
                </Button>

                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => {
                    setResetMode(false);
                    setResetSent(false);
                  }}
                  className="w-full text-center text-sm text-gray-400 hover:text-[#d6b45c]"
                >
                  رجوع لتسجيل الدخول
                </button>
              </form>
            ) : (
            <form key="email-auth" onSubmit={submitEmail} className="space-y-4">
              <div className="space-y-2">
                <Label className="text-gray-300">{isRegister ? "البريد الإلكتروني" : isEmployeeLogin ? "رقم الموبايل المسجل لدى الكافيه" : "البريد الإلكتروني أو رقم الموبايل"}</Label>
                <Input
                  name="email"
                  type={isRegister ? "email" : "text"}
                  dir="ltr"
                  required
                  autoComplete={isRegister ? "email" : "username"}
                  placeholder={isRegister ? "example@gmail.com" : isEmployeeLogin ? "01012345678" : "example@gmail.com أو 01012345678"}
                  className="border-gray-700 bg-[#0d0e0c] text-white"
                />
              </div>

              <div className="space-y-2">
                <Label className="text-gray-300">كلمة المرور</Label>
                <Input
                  name="password"
                  type="password"
                  required
                  minLength={isRegister ? 8 : undefined}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  placeholder="********"
                  className="border-gray-700 bg-[#0d0e0c] text-white"
                />
                {isRegister && (
                  <p className="text-xs text-gray-500">
                    كلمة المرور يجب ألا تقل عن 8 أحرف.
                  </p>
                )}
                {!isRegister && !isEmployeeLogin && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setResetMode(true);
                      setResetEmail("");
                      setResetSent(false);
                    }}
                    className="text-xs font-semibold text-[#d6b45c] hover:underline"
                  >
                    نسيت كلمة المرور؟
                  </button>
                )}
                {isEmployeeLogin && (
                  <p className="text-xs text-gray-500">
                    نسيت كلمة المرور؟ مالك الكافيه يقدر يغيرها لك من صفحة الموظفين.
                  </p>
                )}
              </div>

              <Button
                type="submit"
                disabled={busy}
                className="h-12 w-full bg-[#d6b45c] text-base font-bold text-black hover:bg-[#bd9b43]"
              >
                {busy && <Loader2 className="ml-2 size-4 animate-spin" />}
                {isRegister ? "إنشاء الحساب والمتابعة" : "تسجيل الدخول"}
              </Button>
            </form>
            )}

            <div className={`mt-5 text-center text-sm text-gray-400 ${resetMode ? "hidden" : ""}`}>
              {isRegister ? "لديك حساب بالفعل؟" : "أول مرة تستخدم النظام؟"}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setIsRegister((value) => !value);
                  setIsEmployeeLogin(false);
                }}
                className="mr-2 font-bold text-[#d6b45c] hover:underline"
              >
                {isRegister ? "تسجيل الدخول" : "إنشاء حساب"}
              </button>
            </div>

            <p className="mt-5 border-t border-gray-800 pt-4 text-center text-xs text-gray-500">
              Little Cafe Command — نظام إدارة الكافيهات
            </p>
          </div>
        </div>
      </section>

      {/* HERO */}
      <section className="relative">
        <div className="absolute inset-0 bg-gradient-to-b from-primary/[0.07] to-transparent" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 md:grid-cols-2 md:px-8 md:py-24">
          <div>
            <span className="mb-6 inline-flex items-center gap-2 rounded-full border bg-background px-4 py-2 text-xs font-semibold text-primary">
              <Zap className="size-4" />
              تحكم أفضل في تفاصيل التشغيل
            </span>

            <h2 className="max-w-2xl text-4xl font-bold leading-[1.5] tracking-tight md:text-6xl">
              كافيهك يستحق
              <span className="block text-primary">إدارة أذكى</span>
            </h2>

            <p className="mt-6 max-w-xl text-base leading-8 text-muted-foreground md:text-lg">
              اجمع إدارة المبيعات والمخازن والموظفين والمشتريات والتقارير
              في نظام واحد. تحكم أفضل، وتنظيم أوضح، ومتابعة أسهل.
            </p>

            <Button size="lg" onClick={openRegistration} className="mt-8 h-14 gap-3 px-8 text-base">
              ابدأ الآن <ArrowLeft className="size-5" />
            </Button>
          </div>

          <div className="relative">
            <div className="absolute -inset-5 rounded-[35px] bg-primary/10 blur-3xl" />
            <div className="relative overflow-hidden rounded-3xl border bg-card p-2 shadow-2xl">
              <img
                src={heroCoffee}
                alt="القهوة داخل الكافيه"
                className="aspect-[5/4] w-full rounded-2xl object-cover"
              />
              <div className="absolute bottom-7 right-7 left-7 rounded-2xl border bg-background/95 p-4 shadow-xl backdrop-blur">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-muted-foreground">إدارة كافيهك</p>
                    <p className="mt-1 font-bold">كل شيء في مكان واحد</p>
                  </div>
                  <LayoutDashboard className="size-7 text-primary" />
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {[
                    { icon: ShoppingBag, label: "المبيعات" },
                    { icon: Package, label: "المخازن" },
                    { icon: BarChart3, label: "التقارير" },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl bg-muted p-3 text-center">
                      <item.icon className="mx-auto size-5 text-primary" />
                      <p className="mt-2 text-[11px] font-semibold">{item.label}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURES */}
      <section id="features" className="scroll-mt-24 py-20 md:py-28">
        <div className="mx-auto max-w-7xl px-4 md:px-8">
          <div className="mx-auto mb-14 max-w-2xl text-center">
            <span className="text-sm font-bold text-primary">إمكانيات النظام</span>
            <h2 className="mt-4 text-3xl font-bold md:text-4xl">
              كل أقسام كافيهك تحت سيطرتك
            </h2>
            <p className="mt-4 leading-8 text-muted-foreground">
              أدوات مترابطة تساعدك على تنظيم تفاصيل التشغيل ومتابعتها دون تشتت.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {features.map((feature) => (
              <article
                key={feature.title}
                className="group rounded-2xl border bg-card p-6 transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg"
              >
                <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <feature.icon className="size-6" />
                </div>
                <h3 className="mt-5 text-lg font-bold">{feature.title}</h3>
                <p className="mt-3 text-sm leading-7 text-muted-foreground">
                  {feature.description}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* SMART MENU AND QR ORDERING */}
      <section
        id="smart-menu"
        className="relative scroll-mt-24 overflow-hidden border-y bg-[#10120f] py-20 text-white md:py-28"
      >
        <div className="pointer-events-none absolute -right-40 top-20 size-96 rounded-full bg-[#c6a15b]/10 blur-[100px]" />
        <div className="pointer-events-none absolute -left-40 bottom-0 size-96 rounded-full bg-emerald-500/5 blur-[100px]" />

        <div className="relative mx-auto max-w-7xl px-4 md:px-8">
          <div className="mx-auto mb-16 max-w-3xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#c6a15b]/30 bg-[#c6a15b]/10 px-4 py-2 text-xs font-bold text-[#d9b86d]">
              <QrCode className="size-4" />
              المنيو الذكي والطلب بالكيو آر
            </span>

            <h2 className="mt-6 text-3xl font-bold leading-relaxed md:text-5xl">
              منيو كافيهك...
              <span className="block text-[#d9b86d]">
                مطبوع ورقمي وتفاعلي
              </span>
            </h2>

            <p className="mt-5 text-sm leading-8 text-gray-400 md:text-base">
              من تصميم المنيو بهوية كافيهك، إلى تجربة طلب ذكية من الترابيزة.
              خلي عميلك يشوف اختياراته ويطلب بسهولة، وخلي كل طلب يوصل للمكان الصحيح.
            </p>
          </div>

          {/* PRINTED AND DIGITAL MENU */}
          <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div>
              <div className="mb-5 flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-[#c6a15b]/10 text-[#d9b86d]">
                  <Printer className="size-6" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#d9b86d]">تصميم المنيو</p>
                  <h3 className="mt-1 text-2xl font-bold">منيو يليق بهوية كافيهك</h3>
                </div>
              </div>

              <p className="leading-8 text-gray-400">
                مش مجرد قائمة أسعار. صمم منيو يعكس شخصية المكان، وينظم
                الأصناف والتصنيفات والإضافات بطريقة واضحة وجذابة.
              </p>

              <div className="mt-7 space-y-4">
                {[
                  "تصميم احترافي يحمل اسم وهوية الكافيه.",
                  "تقسيم الأصناف إلى فئات منظمة وواضحة.",
                  "عرض الأسعار والوصف والإضافات المتاحة.",
                  "نسخة جاهزة للطباعة والاستخدام داخل المكان.",
                  "نسخة رقمية مناسبة لشاشات الموبايل.",
                  "تحديث المنتجات والأسعار بدل إعادة تصميم المنيو من البداية.",
                ].map((item) => (
                  <div key={item} className="flex items-start gap-3 text-sm leading-7 text-gray-300">
                    <Check className="mt-1 size-4 shrink-0 text-[#d9b86d]" />
                    {item}
                  </div>
                ))}
              </div>

              <Button
                onClick={openRegistration}
                className="mt-8 h-12 gap-2 bg-[#c6a15b] px-6 font-bold text-black hover:bg-[#d9b86d]"
              >
                اكتشف إمكانيات النظام <ArrowLeft className="size-4" />
              </Button>
            </div>

            {/* MENU MOCKUP */}
            <div className="relative">
              <div className="absolute -inset-5 rounded-[40px] bg-[#c6a15b]/10 blur-3xl" />

              <div className="relative mx-auto max-w-md rounded-2xl border border-[#c6a15b]/30 bg-[#1a1d19] p-4 shadow-2xl sm:p-7">
                <div className="rounded-xl border border-[#c6a15b]/30 bg-[#f4eee2] p-5 text-[#28251e] sm:p-7">
                  <div className="text-center">
                    <div className="mx-auto flex size-12 items-center justify-center rounded-full border border-[#9b7941] text-[#9b7941]">
                      <Coffee className="size-6" />
                    </div>
                    <p className="mt-3 text-[10px] font-semibold tracking-[4px] text-[#9b7941]">
                      هوية كافيهك
                    </p>
                    <h4 className="mt-2 text-2xl font-black tracking-wide">
                      المنيو
                    </h4>
                    <div className="mx-auto mt-3 h-px w-20 bg-[#9b7941]" />
                    <p className="mt-3 text-xs text-[#81745e]">
                      قهوة • مشروبات • وأكثر
                    </p>
                  </div>

                  <div className="mt-7 space-y-5">
                    <div>
                      <h5 className="mb-3 border-b border-[#c9b99c] pb-2 text-sm font-black text-[#9b7941]">
                        قهوة ساخنة
                      </h5>
                      {[
                        ["إسبريسو", "65"],
                        ["كابوتشينو", "95"],
                        ["لاتيه إسبانيش", "110"],
                      ].map(([name, price]) => (
                        <div key={name} className="mb-3 flex items-center justify-between text-sm">
                          <span className="font-semibold">{name}</span>
                          <span className="font-bold">{price} ج.م</span>
                        </div>
                      ))}
                    </div>

                    <div>
                      <h5 className="mb-3 border-b border-[#c9b99c] pb-2 text-sm font-black text-[#9b7941]">
                        مشروبات باردة
                      </h5>
                      {[
                        ["آيس لاتيه", "90"],
                        ["آيس إسبانيش", "115"],
                      ].map(([name, price]) => (
                        <div key={name} className="mb-3 flex items-center justify-between text-sm">
                          <span className="font-semibold">{name}</span>
                          <span className="font-bold">{price} ج.م</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-7 border-t border-[#c9b99c] pt-4 text-center">
                    <p className="text-[10px] tracking-[2px] text-[#81745e]">
                      مصمم لكافيهك
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
                  <div className="flex items-center gap-2">
                    <Printer className="size-4 text-[#d9b86d]" />
                    <span className="text-xs font-semibold text-gray-300">نسخة للطباعة</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Smartphone className="size-4 text-[#d9b86d]" />
                    <span className="text-xs font-semibold text-gray-300">نسخة رقمية</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* QR SELF ORDERING */}
          <div className="mt-24 grid items-center gap-12 border-t border-white/10 pt-20 lg:grid-cols-2">
            <div className="order-2 lg:order-1">
              <div className="mx-auto max-w-sm rounded-[32px] border border-white/10 bg-[#1b1e1a] p-4 shadow-2xl">
                <div className="rounded-[24px] bg-[#f7f6f1] p-4 text-[#242720]">
                  <div className="flex items-center justify-between border-b border-gray-200 pb-4">
                    <div>
                      <p className="text-[10px] font-bold tracking-widest text-[#9b7941]">
                        LITTLE CAFE
                      </p>
                      <p className="mt-1 text-lg font-black">القائمة</p>
                    </div>
                    <div className="rounded-xl bg-[#ece8dd] p-3 text-[#9b7941]">
                      <Coffee className="size-6" />
                    </div>
                  </div>

                  <div className="mt-4 rounded-xl bg-[#ece8dd] p-3">
                    <p className="text-xs font-bold text-[#81745e]">
                      ترابيزة رقم 08
                    </p>
                    <p className="mt-1 text-sm font-bold">
                      أهلاً بك! اختار طلبك براحتك
                    </p>
                  </div>

                  <div className="mt-5 flex gap-2 overflow-hidden">
                    {["الكل", "قهوة", "بارد", "حلويات"].map((item, index) => (
                      <span
                        key={item}
                        className={`shrink-0 rounded-full px-3 py-2 text-[10px] font-bold ${
                          index === 0
                            ? "bg-[#252b23] text-white"
                            : "bg-[#eceee8] text-gray-600"
                        }`}
                      >
                        {item}
                      </span>
                    ))}
                  </div>

                  <div className="mt-5 space-y-3">
                    {[
                      { name: "لاتيه إسبانيش", detail: "اختيارك المفضل", price: "115", icon: "☕" },
                      { name: "آيس موكا", detail: "قهوة باردة", price: "105", icon: "🧋" },
                      { name: "كابوتشينو", detail: "قهوة ساخنة", price: "95", icon: "☕" },
                    ].map((item) => (
                      <div key={item.name} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3">
                        <div className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-[#f1eee6] text-2xl">
                          {item.icon}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-black">{item.name}</p>
                          <p className="mt-1 text-[10px] text-gray-500">{item.detail}</p>
                          <p className="mt-1 text-xs font-bold text-[#9b7941]">{item.price} ج.م</p>
                        </div>
                        <span className="flex size-8 items-center justify-center rounded-lg bg-[#252b23] text-lg text-white">
                          +
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-5 flex items-center justify-between rounded-xl bg-[#252b23] p-4 text-white">
                    <div>
                      <p className="text-[10px] text-gray-300">طلبك جاهز للإرسال</p>
                      <p className="mt-1 text-sm font-bold">عرض السلة</p>
                    </div>
                    <ArrowLeft className="size-5" />
                  </div>
                </div>
              </div>
              <p className="mt-4 text-center text-xs text-gray-500">
                نموذج توضيحي لشكل تجربة الطلب على الهاتف
              </p>
            </div>

            <div className="order-1 lg:order-2">
              <div className="mb-5 flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-[#c6a15b]/10 text-[#d9b86d]">
                  <QrCode className="size-6" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#d9b86d]">امسح • اطلب • استلم</p>
                  <h3 className="mt-1 text-2xl font-bold">
                    خلي الترابيزة تستقبل الطلب بنفسها
                  </h3>
                </div>
              </div>

              <p className="leading-8 text-gray-400">
                كل ترابيزة لها كود كيو آر خاص بها. العميل يمسح الكود بكاميرا
                موبايله، يفتح المنيو مباشرة، يختار الأصناف والإضافات والكميات،
                ثم يرسل الطلب دون تحميل أي تطبيق.
              </p>

              <div className="mt-7 grid gap-4 sm:grid-cols-2">
                {[
                  {
                    icon: QrCode,
                    title: "كود مستقل لكل ترابيزة",
                    body: "تعرف الطلب جاي من أنهي ترابيزة.",
                  },
                  {
                    icon: Smartphone,
                    title: "بدون تحميل تطبيق",
                    body: "المنيو يفتح مباشرة من متصفح الموبايل.",
                  },
                  {
                    icon: UtensilsCrossed,
                    title: "اختيارات وإضافات",
                    body: "العميل يحدد الصنف والكمية والإضافات.",
                  },
                  {
                    icon: ScanLine,
                    title: "إرسال مباشر للطلب",
                    body: "الطلب ينتقل للنظام لمتابعته وتجهيزه.",
                  },
                ].map((item) => (
                  <div key={item.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                    <item.icon className="size-6 text-[#d9b86d]" />
                    <h4 className="mt-3 font-bold">{item.title}</h4>
                    <p className="mt-2 text-xs leading-6 text-gray-400">{item.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* CUSTOMER JOURNEY */}
          <div className="mt-24 border-t border-white/10 pt-16">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <span className="text-sm font-bold text-[#d9b86d]">
                رحلة العميل
              </span>
              <h3 className="mt-4 text-3xl font-bold md:text-4xl">
                أربع خطوات... والطلب وصل
              </h3>
              <p className="mt-4 leading-8 text-gray-400">
                تجربة سهلة للعميل، وتنظيم أوضح لفريق العمل.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  number: "01",
                  icon: QrCode,
                  title: "امسح الكود",
                  body: "العميل يمسح كود الترابيزة الموجودة أمامه.",
                },
                {
                  number: "02",
                  icon: Smartphone,
                  title: "تصفح المنيو",
                  body: "يشاهد الأصناف والأسعار والتفاصيل من موبايله.",
                },
                {
                  number: "03",
                  icon: ShoppingBag,
                  title: "اختار طلبك",
                  body: "يحدد المنتجات والكميات والإضافات المطلوبة.",
                },
                {
                  number: "04",
                  icon: ChefHat,
                  title: "أرسل واستقبل",
                  body: "يصل الطلب للنظام مرتبطًا برقم الترابيزة.",
                },
              ].map((step) => (
                <div
                  key={step.number}
                  className="relative rounded-2xl border border-white/10 bg-white/[0.03] p-6 transition-all hover:border-[#c6a15b]/40 hover:bg-white/[0.06]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-3xl font-black text-[#c6a15b]/30">
                      {step.number}
                    </span>
                    <step.icon className="size-7 text-[#d9b86d]" />
                  </div>
                  <h4 className="mt-6 text-lg font-bold">{step.title}</h4>
                  <p className="mt-3 text-sm leading-7 text-gray-400">
                    {step.body}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* QR VALUE PROPOSITION */}
          <div className="mt-16 grid items-center gap-8 rounded-3xl border border-[#c6a15b]/20 bg-gradient-to-l from-[#c6a15b]/10 to-white/[0.02] p-6 md:grid-cols-[1fr_auto] md:p-10">
            <div>
              <h3 className="text-2xl font-bold md:text-3xl">
                من أول ما العميل يقعد... لحد ما طلبه يوصل
              </h3>
              <p className="mt-3 max-w-2xl text-sm leading-8 text-gray-400">
                تجربة طلب ذاتي تقلل خطوات تسجيل الطلب، وتربط كل طلب بترابيزته،
                وتساعد فريق الكافيه على متابعة الطلبات بصورة منظمة.
              </p>
            </div>
            <Button
              onClick={openRegistration}
              className="h-13 gap-2 bg-[#c6a15b] px-7 font-bold text-black hover:bg-[#d9b86d]"
            >
              ابدأ مع Little Cafe <ArrowLeft className="size-4" />
            </Button>
          </div>
        </div>
      </section>

      {/* BENEFITS */}
      <section id="benefits" className="scroll-mt-24 bg-muted/40 py-20 md:py-24">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 md:grid-cols-2 md:px-8">
          <div>
            <span className="text-sm font-bold text-primary">رؤية أوضح لتشغيلك</span>
            <h2 className="mt-4 text-3xl font-bold leading-relaxed md:text-4xl">
              مش مجرد تسجيل مبيعات...
              <span className="block text-primary">دي إدارة متكاملة</span>
            </h2>
            <p className="mt-5 leading-8 text-muted-foreground">
              لما تكون بيانات التشغيل منظمة ومترابطة، يصبح من الأسهل متابعة
              التفاصيل اليومية وفهم ما يحدث داخل الكافيه.
            </p>

            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {[
                "بيانات التشغيل في مكان واحد",
                "تنظيم صلاحيات الموظفين",
                "متابعة المبيعات والمخزون",
                "تنظيم المصروفات والمشتريات",
                "تقارير تساعدك على فهم نشاطك",
                "واجهة عربية سهلة الاستخدام",
              ].map((benefit) => (
                <div key={benefit} className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Check className="size-4" />
                  </span>
                  <span className="text-sm font-medium leading-6">{benefit}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-3xl border bg-card p-7 shadow-sm md:p-10">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">منظومة واحدة</p>
                <h3 className="mt-2 text-xl font-bold">إدارة مترابطة</h3>
              </div>
              <TrendingUp className="size-7 text-primary" />
            </div>

            <div className="mt-8 space-y-3">
              {[
                { icon: ShoppingBag, title: "الطلبات والمبيعات", sub: "نقطة البيع" },
                { icon: Package, title: "الخامات والكميات", sub: "المخازن" },
                { icon: Users, title: "الفريق والصلاحيات", sub: "الموظفون" },
                { icon: Wallet, title: "الحركة المالية", sub: "المصروفات" },
                { icon: BarChart3, title: "متابعة الأداء", sub: "التقارير" },
              ].map((item, index) => (
                <div key={item.title} className="flex items-center gap-4 rounded-xl border bg-background p-4">
                  <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <item.icon className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{item.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{item.sub}</p>
                  </div>
                  <span className="text-xs text-muted-foreground">0{index + 1}</span>
                </div>
              ))}
            </div>

            <div className="mt-5 rounded-xl bg-primary/5 p-4 text-center text-sm font-medium text-primary">
              تفاصيل التشغيل في مكان واحد
            </div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section id="how" className="scroll-mt-24 py-20 md:py-28">
        <div className="mx-auto max-w-7xl px-4 md:px-8">
          <div className="mx-auto mb-14 max-w-xl text-center">
            <span className="text-sm font-bold text-primary">ابدأ بسهولة</span>
            <h2 className="mt-4 text-3xl font-bold md:text-4xl">
              من التسجيل إلى التشغيل
            </h2>
            <p className="mt-4 leading-8 text-muted-foreground">
              خطوات واضحة لتبدأ إدارة كافيهك.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {[
              {
                number: "01",
                title: "أنشئ حسابك",
                description: "سجل حسابك وابدأ إعداد مساحة العمل الخاصة بك.",
              },
              {
                number: "02",
                title: "جهز بيانات كافيهك",
                description: "أضف المنتجات والخامات والموظفين والبيانات الأساسية.",
              },
              {
                number: "03",
                title: "ابدأ التشغيل",
                description: "استخدم أدوات النظام لمتابعة وإدارة عمليات الكافيه.",
              },
            ].map((step) => (
              <div key={step.number} className="rounded-2xl border bg-card p-7">
                <span className="text-4xl font-bold text-primary/25">
                  {step.number}
                </span>
                <h3 className="mt-5 text-xl font-bold">{step.title}</h3>
                <p className="mt-3 text-sm leading-7 text-muted-foreground">
                  {step.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="bg-primary py-20 text-primary-foreground md:py-24">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 md:grid-cols-2 md:px-8">
          <div>
            <span className="text-sm font-semibold opacity-80">تحكم وتنظيم</span>
            <h2 className="mt-4 text-3xl font-bold leading-relaxed md:text-5xl">
              وقت أقل في متابعة التفاصيل.
              <br />
              ورؤية أوضح للتشغيل.
            </h2>
            <p className="mt-5 leading-8 opacity-80">
              اجمع أدوات إدارة الكافيه في تجربة واحدة، وابدأ في تنظيم العمليات اليومية.
            </p>
            <Button
              size="lg"
              variant="secondary"
              className="mt-8 h-14 gap-3 px-8"
              onClick={openRegistration}
            >
              ابدأ باستخدام النظام <ArrowLeft className="size-5" />
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {[
              { icon: Smartphone, title: "تجربة مرنة", body: "واجهة متجاوبة" },
              { icon: ShieldCheck, title: "صلاحيات منظمة", body: "لكل موظف دوره" },
              { icon: Zap, title: "خطوات واضحة", body: "تنظيم أسهل" },
              { icon: LayoutDashboard, title: "لوحة موحدة", body: "أقسام مترابطة" },
            ].map((item) => (
              <div key={item.title} className="rounded-2xl border border-white/20 bg-white/10 p-5 backdrop-blur">
                <item.icon className="size-7" />
                <h3 className="mt-5 font-bold">{item.title}</h3>
                <p className="mt-2 text-xs opacity-75">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="scroll-mt-24 py-20 md:py-28">
        <div className="mx-auto max-w-3xl px-4">
          <div className="mb-12 text-center">
            <span className="text-sm font-bold text-primary">هل لديك سؤال؟</span>
            <h2 className="mt-4 text-3xl font-bold">أسئلة شائعة</h2>
          </div>

          <div className="space-y-3">
            {faqs.map((faq, index) => (
              <div key={faq.q} className="overflow-hidden rounded-xl border bg-card">
                <button
                  type="button"
                  onClick={() => setActiveFaq(activeFaq === index ? null : index)}
                  aria-expanded={activeFaq === index}
                  className="flex w-full items-center justify-between gap-4 p-5 text-right font-semibold"
                >
                  {faq.q}
                  <ChevronDown
                    className={`size-5 shrink-0 text-muted-foreground transition-transform ${
                      activeFaq === index ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {activeFaq === index && (
                  <div className="border-t px-5 py-4 text-sm leading-8 text-muted-foreground">
                    {faq.a}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="px-4 pb-20 md:pb-28">
        <div className="mx-auto max-w-6xl rounded-3xl border bg-muted/40 px-6 py-14 text-center md:px-16">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Coffee className="size-7" />
          </div>
          <h2 className="mt-6 text-3xl font-bold md:text-4xl">
            ابدأ بتنظيم كافيهك اليوم
          </h2>
          <p className="mx-auto mt-4 max-w-xl leading-8 text-muted-foreground">
            أنشئ حسابك واكتشف أدوات الإدارة المتاحة لك في Little Cafe Command.
          </p>
          <Button
            size="lg"
            className="mt-8 h-14 gap-3 px-10 text-base"
            onClick={openRegistration}
          >
            أنشئ حساب كافيهك الآن <ArrowLeft className="size-5" />
          </Button>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="border-t bg-card">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-5 px-4 py-8 md:flex-row md:px-8">
          <Link to="/auth" className="flex items-center gap-2 font-bold text-primary">
            <Coffee className="size-5" />
            LITTLE CAFE COMMAND
          </Link>

          <div className="flex flex-wrap justify-center gap-5 text-xs text-muted-foreground">
            <a href="#features" className="hover:text-primary">المميزات</a>
            <a href="#smart-menu" className="hover:text-primary">المنيو الذكي</a>
            <a href="#how" className="hover:text-primary">طريقة العمل</a>
            <a href="#faq" className="hover:text-primary">الأسئلة الشائعة</a>
            <button
              type="button"
              onClick={() => {
                setIsRegister(false);
                openRegistration();
              }}
              className="hover:text-primary"
            >
              تسجيل الدخول
            </button>
          </div>

          <p className="text-xs text-muted-foreground">
            © {new Date().getFullYear()} Little Cafe Command
          </p>
        </div>
      </footer>
    </main>
  );
}


function ControlLoginPage({ busy, onSubmit }: { busy: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-[#09090b] px-4 py-10 text-white">
      <PwaInstallButton label="ثبّت تطبيق مركز التحكم" />
      <section className="w-full max-w-md rounded-3xl border border-amber-500/20 bg-[#111114] p-6 shadow-2xl sm:p-8">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400"><ShieldCheck className="size-6" /></div>
          <div><p className="text-xs font-semibold tracking-[0.2em] text-amber-400">CAFE OS</p><h1 className="text-xl font-bold">مركز التحكم المركزي</h1></div>
        </div>
        <p className="mb-6 text-sm leading-6 text-zinc-400">تسجيل دخول مخصص لإدارة المنصة. حسابات الكافيهات لا تملك صلاحية الوصول إلى هذا التطبيق.</p>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="control-email" className="text-zinc-200">البريد الإلكتروني</Label><Input id="control-email" name="email" type="email" autoComplete="username" required placeholder="admin@example.com" className="border-white/10 bg-black/30 text-white" /></div>
          <div className="space-y-2"><Label htmlFor="control-password" className="text-zinc-200">كلمة المرور</Label><Input id="control-password" name="password" type="password" autoComplete="current-password" required placeholder="••••••••" className="border-white/10 bg-black/30 text-white" /></div>
          <Button type="submit" disabled={busy} className="h-11 w-full bg-amber-500 font-bold text-black hover:bg-amber-400">{busy ? <Loader2 className="me-2 size-4 animate-spin" /> : <ShieldCheck className="me-2 size-4" />}تسجيل الدخول</Button>
        </form>
        <p className="mt-6 border-t border-white/10 pt-4 text-center text-xs text-zinc-500">منظومة إدارية منفصلة عن تطبيق تشغيل الكافيهات</p>
      </section>
    </main>
  );
}
