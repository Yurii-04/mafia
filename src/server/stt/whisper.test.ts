import { describe, expect, it } from "vitest";
import { cleanTranscript } from "./whisper.ts";

describe("cleanTranscript", () => {
  it("joins segment lines and drops noise tags", () => {
    expect(cleanTranscript(" Всем привет.\n [МУЗЫКА] Я мирный.\n(шум) ")).toBe("Всем привет. Я мирный.");
  });

  it("keeps ordinary brackets", () => {
    expect(cleanTranscript("Пятый (Тарас) врёт.")).toBe("Пятый (Тарас) врёт.");
  });
});
