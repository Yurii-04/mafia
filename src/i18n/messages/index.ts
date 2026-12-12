import uk from "./uk.json";

const MESSAGES = { uk } as const;

/** Message bundles by locale (only Ukrainian for now; ru/en later). */
export function messagesFor(locale: string): typeof uk {
  return MESSAGES[locale as keyof typeof MESSAGES] ?? uk;
}
