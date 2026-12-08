import type { ReactNode } from "react";

const BIDI_CONTROLS = /[\u200e\u200f\u061c]/g;

export type MoneyOptions = {
  currency?: string | undefined;
  locale?: string | undefined;
  unavailable?: ReactNode;
  fractionDigits?: number | undefined;
};

/**
 * Splits a money value into its sign and its formatted digits.
 *
 * Under RTL the sign used to fall at the trailing end of the number, so
 * "-11,579.53" read as a positive with a dash after it. Everything renders the
 * sign separately, in front of the digits, inside an LTR run.
 */
export function splitMoney(value: number, options: MoneyOptions = {}) {
  const { currency = "EGP", locale = "ar-EG", fractionDigits = 2 } = options;
  const digits = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })
    .format(Math.abs(value))
    .replace(BIDI_CONTROLS, "");
  return { negative: value < 0, digits };
}

/** Money as a plain string, for toasts, titles, print and anything not JSX. */
export function moneyText(value: number | null | undefined, options: MoneyOptions = {}) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const { negative, digits } = splitMoney(Number(value), options);
  // U+2066 LRI ... U+2069 PDI: an isolated LTR run keeps the minus in front.
  return negative ? `\u2066−${digits}\u2069` : digits;
}

export function Money({
  value,
  currency,
  locale,
  unavailable = "غير متاح",
  className,
  tone = true,
  fractionDigits,
}: {
  value: number | null | undefined;
  currency?: string | undefined;
  locale?: string | undefined;
  unavailable?: ReactNode;
  className?: string | undefined;
  tone?: boolean;
  fractionDigits?: number | undefined;
}) {
  if (value == null || !Number.isFinite(Number(value))) {
    return <span className="text-muted-foreground">{unavailable}</span>;
  }

  const { negative, digits } = splitMoney(Number(value), { currency, locale, fractionDigits });

  return (
    <span
      dir="ltr"
      className={`inline-block tabular-nums${negative && tone ? " text-red-600" : ""}${className ? ` ${className}` : ""}`}
    >
      {negative ? "−" : ""}
      {digits}
    </span>
  );
}
