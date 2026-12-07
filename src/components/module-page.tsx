
import { getRouteApi, Link, useRouterState } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";

import { useAppPreferences } from "@/components/app-preferences";
import { homePathFor, NAV_ITEMS, navItem } from "@/lib/nav";
import { hasModule, type ModuleKey, type TenantRole } from "@/lib/permissions";
import { q } from "@/lib/queries";

const authRoute = getRouteApi("/_authenticated");

/** Standalone page frame for one sidebar section; checks the user's access to that module. */
export function ModulePage({
  module,
  children,
  wide,
  titleOverride,
  descriptionOverride,
}: {
  module: ModuleKey;
  children?: ReactNode;
  wide?: boolean;
  titleOverride?: string;
  descriptionOverride?: string;
}) {
  const { user } = authRoute.useRouteContext();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const { language } = useAppPreferences();

  const isArabic = language === "ar";
  const membership = memberships[0];
  const item = navItem(module);

  const allowed =
    pathname === "/app/account" ||
    !membership ||
    hasModule(
      {
        role: membership.role as TenantRole,
        modules: membership.modules,
      },
      module,
    );

  const sectionTitle = titleOverride ?? (isArabic ? item.title : item.titleEn);

  if (!allowed && membership) {
    const access = { role: membership.role as TenantRole, modules: membership.modules };
    const homePath = homePathFor(access);
    const home = NAV_ITEMS.find((navItemEntry) => navItemEntry.path === homePath);

    return (
      <div dir={isArabic ? "rtl" : "ltr"} className="mx-auto w-full max-w-2xl p-4 md:p-6">
        <div role="alert" className="rounded-xl border bg-card p-8 text-center">
          <ShieldAlert aria-hidden className="mx-auto size-10 text-amber-600" />
          <h1 className="mt-4 text-xl font-bold text-foreground">
            {isArabic ? "ليس لديك صلاحية لفتح هذا القسم" : "You do not have permission for this section"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {isArabic
              ? `قسم «${sectionTitle}» مقفول على حسابك. مالك الكافيه هو اللي يقدر يفعّله لك من شاشة الموظفين.`
              : `The "${sectionTitle}" section is closed for your account. Only the cafe owner can enable it, from the Employees screen.`}
          </p>
          {homePath !== pathname && (
            <Link
              // The generated route tree is stale in this repo; the barista route exists at runtime.
              to={homePath as any}
              className="mt-5 inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              {isArabic
                ? `العودة إلى ${home?.title ?? "الشاشة الرئيسية"}`
                : `Back to ${home?.titleEn ?? "home"}`}
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      dir={isArabic ? "rtl" : "ltr"}
      className={`mx-auto w-full p-4 md:p-6 ${wide ? "max-w-7xl" : "max-w-5xl"}`}
    >
      <div className="flex items-start gap-3">
        <item.icon className="mt-1 size-6 shrink-0 text-primary" />
        <div>
          <h1 className="text-2xl font-bold text-foreground">{sectionTitle}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {descriptionOverride ?? (isArabic ? item.description : item.descriptionEn)}
          </p>
        </div>
      </div>

      {!membership ? (
        <div className="mt-6 rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          <p>
            {isArabic
              ? "لا يوجد كافيه مرتبط بحسابك بعد، لذلك لا توجد بيانات لعرضها في هذا القسم."
              : "No cafe is linked to your account yet, so there is no data to display in this section."}
          </p>
        </div>
      ) : wide && children ? (
        <div className="mt-6">{children}</div>
      ) : (
        <div className="mt-6 rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          {children ?? (
            <p>
              {isArabic
                ? "شاشة هذا القسم قيد الإنشاء، وستعرض بيانات كافيهك الحقيقية فور تجهيزها."
                : "This section is under construction and will display your cafe's actual data once ready."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
