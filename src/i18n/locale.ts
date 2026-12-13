/** Locales with a full message bundle. */
export type AppLocale = "uk" | "ru";

const APP_LOCALES: readonly string[] = ["uk", "ru"] satisfies readonly AppLocale[];

export function isAppLocale(value: string): value is AppLocale {
  return APP_LOCALES.includes(value);
}

/** The product's language, from `APP_LOCALE` (default `uk`). Server only. */
export function appLocale(): AppLocale {
  const value = process.env.APP_LOCALE ?? "";
  return isAppLocale(value) ? value : "uk";
}
