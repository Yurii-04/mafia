import { type AppLocale, isAppLocale } from "../locale";
import ru from "./ru.json";
import uk from "./uk.json";

export type Messages = typeof uk;

/** Every bundle must have the Ukrainian bundle's shape. */
const MESSAGES: Record<AppLocale, Messages> = { uk, ru };

/** Message bundles by locale; unknown locales fall back to Ukrainian. */
export function messagesFor(locale: string): Messages {
  return isAppLocale(locale) ? MESSAGES[locale] : uk;
}
