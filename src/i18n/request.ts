import { getRequestConfig } from "next-intl/server";

/** One locale for now; ru/en later (then the locale comes from the user's settings). */
export const LOCALE = "uk";

export default getRequestConfig(async () => ({
  locale: LOCALE,
  messages: (await import(`./messages/${LOCALE}.json`)).default,
}));
