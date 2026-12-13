import { getRequestConfig } from "next-intl/server";
import { appLocale } from "./locale";
import { messagesFor } from "./messages";

/** One locale per deployment (`APP_LOCALE`); later it comes from the user's settings. */
export default getRequestConfig(async () => {
  const locale = appLocale();
  return { locale, messages: messagesFor(locale) };
});
