import type { Seat } from "@/core";

/** Longer stems first: "одинадцят" must not match "один". */
const WORDS: [string, Seat][] = [
  ["одинадцят", 11],
  ["дванадцят", 12],
  ["перш", 1],
  ["один", 1],
  ["друг", 2],
  ["два", 2],
  ["дві", 2],
  ["трет", 3],
  ["три", 3],
  ["четверт", 4],
  ["чотир", 4],
  ["п'ят", 5],
  ["пят", 5],
  ["шост", 6],
  ["шість", 6],
  ["сьом", 7],
  ["сім", 7],
  ["восьм", 8],
  ["вісім", 8],
  ["дев'ят", 9],
  ["девят", 9],
  ["десят", 10],
];

/**
 * The seat a speech nominates in words, e.g. "виставляю п'ятого", "виставляю гравця номер 7".
 * Null when the text nominates nobody.
 */
export function nominationIn(text: string): Seat | null {
  const normalized = text.toLowerCase().replace(/[’ʼ`]/g, "'");
  const match = normalized.match(
    /виставля\S*\s+(?:(?:гравц\S*|гравчин\S*|номер|під|№)\s*)*(\d{1,2}|[а-яіїєґ']+)/u,
  );
  const word = match?.[1];
  if (!word) return null;
  if (/^\d+$/.test(word)) return Number(word);
  return WORDS.find(([stem]) => word.startsWith(stem))?.[1] ?? null;
}
