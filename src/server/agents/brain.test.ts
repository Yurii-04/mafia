import { describe, expect, it } from "vitest";
import { DEFAULT_GAME_CONFIG, type RoleId, replay, startGame } from "@/core";
import { ScriptedBrain } from "./brain";
import { PERSONAS } from "./personas";
import { taskPrompt, transcriptBlocks } from "./prompt";

const ROLES: RoleId[] = ["don", "mafia", "mafia", "sheriff", "doctor", ...Array<RoleId>(5).fill("civilian")];

describe("ScriptedBrain shot", () => {
  it("lets a lone mafioso pick a living non-mafia target", async () => {
    const state = replay(startGame({ config: DEFAULT_GAME_CONFIG, seed: 1, roles: ROLES }));
    // Only seat 3 (mafia) is left of the team; seat 5 is out too.
    for (const s of state.seats) if ([1, 2, 5].includes(s.seat)) s.alive = false;
    const persona = PERSONAS[0];
    if (!persona) throw new Error("no personas");

    for (let version = 0; version < 20; version++) {
      const decision = await new ScriptedBrain().decide({
        ctx: { seat: 3, role: "mafia", persona, config: state.config, players: [], voiceCues: false },
        task: { kind: "request", request: { kind: "shot", seat: 3 } },
        state: { ...state, version },
        events: [],
        notes: null,
      });
      const action = decision.action;
      expect(action?.kind).toBe("shot");
      expect([4, 6, 7, 8, 9, 10]).toContain(action?.kind === "shot" ? action.target : null);
    }
  });
});

describe("taskPrompt turn order", () => {
  it("tells a speaker who already spoke today and who is still to speak", () => {
    const state = replay(startGame({ config: DEFAULT_GAME_CONFIG, seed: 1, roles: ROLES }));
    const order = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    state.stage = { kind: "discussion", round: 1, order };
    state.speechQueue = order.slice(3);
    const persona = PERSONAS[0];
    if (!persona) throw new Error("no personas");
    const prompt = taskPrompt(
      {
        kind: "request",
        request: { kind: "speech", seat: 4, speech: "main", maxSeconds: 60, canNominate: true },
      },
      state,
      { seat: 4, role: "sheriff", persona, config: state.config, players: [], voiceCues: false },
      null,
    );
    expect(prompt).toContain("Already gave their main speech today: #1, #2, #3.");
    expect(prompt).toContain("(they have not had their turn yet): #5, #6, #7, #8, #9, #10.");
  });
});

describe("transcriptBlocks", () => {
  it("keeps complete blocks unchanged as the game goes on", () => {
    const state = replay(startGame({ config: DEFAULT_GAME_CONFIG, seed: 1, roles: ROLES }));
    const persona = PERSONAS[0];
    if (!persona) throw new Error("no personas");
    const ctx = {
      seat: 4,
      role: "sheriff" as const,
      persona,
      config: state.config,
      players: [],
      voiceCues: false,
    };
    const speech = (i: number) => ({
      seq: i,
      type: "speechGiven" as const,
      visibility: "public" as const,
      payload: { seat: (i % 10) + 1, speech: "main" as const, text: `line ${i}` },
    });
    const events = Array.from({ length: 45 }, (_, i) => speech(i));
    const early = transcriptBlocks(events.slice(0, 30), ctx);
    const later = transcriptBlocks(events, ctx);
    expect(early.stable).toHaveLength(1);
    expect(later.stable).toHaveLength(2);
    expect(later.stable[0]).toBe(early.stable[0]);
    expect(later.stable[0]?.startsWith("# What happened so far\n")).toBe(true);
    expect(later.tail).toContain("line 44");
    expect(transcriptBlocks([], ctx)).toEqual({ stable: [], tail: "# What happened so far\n(nothing yet)" });
  });
});
