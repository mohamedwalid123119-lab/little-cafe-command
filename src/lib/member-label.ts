// Who did it, in words the owner recognises.
//
// A membership row is the source of truth for who a person is in a tenant, but the
// profile attached to it can be empty: the demo owner has a profile row with no
// name and no phone. Showing «مستخدم غير معروف» there is wrong twice over, because
// the system does know who it was and only the display name is missing. Fall back
// to the role the person holds, and only then to the neutral label.

export type MemberLike = {
  role?: string | null;
  profile?: { full_name?: string | null; phone?: string | null } | null;
};

const roleLabels: Record<string, string> = {
  owner: "المالك",
  manager: "المدير",
  cashier: "الكاشير",
  captain: "الكابتن",
  barista: "الباريستا",
  shisha: "صنايعي الشيشة",
  inventory_manager: "مسؤول المخزون",
  employee: "موظف",
};

export function roleLabel(role?: string | null): string {
  if (!role) return "مستخدم غير معروف";
  return roleLabels[role] ?? role;
}

export function memberLabel(member: MemberLike | null | undefined): string {
  const name = member?.profile?.full_name?.trim();
  if (name) return name;
  const phone = member?.profile?.phone?.trim();
  if (phone) return phone;
  if (member?.role) return roleLabel(member.role);
  return "مستخدم غير معروف";
}

// A map from user id to the label to print beside a movement or an order.
export function memberLabelsById(members: MemberLike[] & { user_id?: string | null }[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const member of members as unknown as ({ user_id?: string | null } & MemberLike)[]) {
    if (!member.user_id) continue;
    map.set(member.user_id, memberLabel(member));
  }
  return map;
}
