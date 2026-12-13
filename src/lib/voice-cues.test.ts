import { describe, expect, it } from "vitest";
import { withoutVoiceCues } from "./voice-cues";

describe("withoutVoiceCues", () => {
  it("removes cues anywhere in the speech", () => {
    expect(withoutVoiceCues("[sigh] Ну что ж. [pause] Выставляю пятого.")).toBe(
      "Ну что ж. Выставляю пятого.",
    );
  });

  it("keeps punctuation attached to the word before a cue", () => {
    expect(withoutVoiceCues("Ну [laughing], ладно [whisper] я мирный.")).toBe("Ну, ладно я мирный.");
  });

  it("leaves text without cues untouched", () => {
    expect(withoutVoiceCues("Игрок номер семь, объясните.")).toBe("Игрок номер семь, объясните.");
  });

  it("ignores long bracketed text that is not a cue", () => {
    const text = "Он сказал [и это важно, коллеги, потому что от этого зависит вся игра сегодня] одно.";
    expect(withoutVoiceCues(text)).toBe(text);
  });
});
