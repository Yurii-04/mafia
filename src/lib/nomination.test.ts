import { describe, expect, it } from "vitest";
import { nominationIn } from "./nomination";

describe("nominationIn", () => {
  it.each([
    ["Виставляю п'ятого.", 5],
    ["Я виставляю гравця номер 7", 7],
    ["виставляю номер одинадцять", 11],
    ["Тому виставляю першого гравця", 1],
    ["Виставляю №3", 3],
    ["Виставляю дев’ятого", 9],
    ["Нікого не виставляю", null],
    ["Мені не подобається шостий", null],
  ])("%s → %s", (text, seat) => {
    expect(nominationIn(text)).toBe(seat);
  });
});
