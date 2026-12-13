import { describe, expect, it } from "vitest";
import { DEFAULT_GAME_CONFIG, type GameConfig } from "./config";
import { defaultAction, startGame, submitAction } from "./engine";
import type { GameEvent, PlayerAction } from "./events";
import { createRng } from "./rng";
import { checkWinner, type GameState, livingSeats, replay } from "./state";
import type { RoleId, Seat } from "./types";
import { canSee, seatView, viewerFor, visibleEvents } from "./view";

// Seats: 1 Don, 2–3 Mafia, 4 Sheriff, 5–10 Civilians.
const ROLES: RoleId[] = [
  "don",
  "mafia",
  "mafia",
  "sheriff",
  "civilian",
  "civilian",
  "civilian",
  "civilian",
  "civilian",
  "civilian",
];

/** The FIIM table without a Doctor: most scenarios test the classic core. */
const CLASSIC: GameConfig = {
  ...DEFAULT_GAME_CONFIG,
  roles: { don: 1, mafia: 2, sheriff: 1, doctor: 0, civilian: 6 },
};

/** Most scenarios test the FIIM core without the open discussion. */
const NO_DEBATE: GameConfig = { ...CLASSIC, debate: { maxTurns: 0, maxPerPlayer: 2 } };

class Table {
  events: GameEvent[];
  state: GameState;

  constructor(config: GameConfig = NO_DEBATE, roles: RoleId[] = ROLES) {
    this.events = startGame({ config, seed: 1, roles });
    this.state = replay(this.events);
  }

  act(seat: Seat, action: PlayerAction): GameEvent[] {
    const result = submitAction(this.state, seat, action);
    if (!result.ok) throw new Error(result.error);
    this.events.push(...result.events);
    this.state = result.state;
    return result.events;
  }

  /** Night group chat: each member proposes `targets[seat]` and is ready. */
  chat(targets: Record<Seat, Seat | null> = {}): void {
    for (let r = this.state.awaiting[0]; r?.kind === "chatMessage"; r = this.state.awaiting[0]) {
      this.act(r.seat, {
        kind: "chatMessage",
        text: "Пропоную так",
        target: targets[r.seat] ?? null,
        ready: true,
      });
    }
  }

  /** The mafia agree on a plan on night 0. */
  passNightZero(): void {
    this.chat();
  }

  /** Everyone in the queue speaks; `nominations` maps speaker → nominee. */
  speakAll(nominations: Record<Seat, Seat> = {}): void {
    while (this.state.stage.kind === "discussion" && this.state.awaiting[0]?.kind === "speech") {
      const seat = this.state.awaiting[0].seat;
      this.act(seat, { kind: "speech", text: `Промова гравця ${seat}`, nominate: nominations[seat] ?? null });
    }
  }

  /** Each living voter votes per `choose`. */
  voteAll(choose: (voter: Seat) => Seat | null): void {
    for (const r of [...this.state.awaiting]) {
      if (r.kind === "vote") this.act(r.seat, { kind: "vote", target: choose(r.seat) });
    }
  }

  skipSpeeches(): void {
    for (let r = this.state.awaiting[0]; r?.kind === "speech"; r = this.state.awaiting[0]) {
      this.act(r.seat, { kind: "speech", text: "" });
    }
  }

  night(
    shots: Record<Seat, Seat | null>,
    donCheck: Seat | null = null,
    sheriffCheck: Seat | null = null,
    heal: Seat | null = null,
  ) {
    this.chat(shots);
    for (const r of [...this.state.awaiting]) {
      if (r.kind === "shot") this.act(r.seat, { kind: "shot", target: shots[r.seat] ?? null });
    }
    for (const r of [...this.state.awaiting]) {
      if (r.kind === "doctorHeal") this.act(r.seat, { kind: "doctorHeal", target: heal });
    }
    for (const r of [...this.state.awaiting]) {
      if (r.kind === "donCheck") this.act(r.seat, { kind: "donCheck", target: donCheck });
    }
    for (const r of [...this.state.awaiting]) {
      if (r.kind === "sheriffCheck") this.act(r.seat, { kind: "sheriffCheck", target: sheriffCheck });
    }
  }

  last<T extends GameEvent["type"]>(type: T): Extract<GameEvent, { type: T }> {
    const found = [...this.events].reverse().find((e) => e.type === type);
    if (!found) throw new Error(`No ${type} event`);
    return found as Extract<GameEvent, { type: T }>;
  }
}

describe("opening", () => {
  it("reveals roles privately and opens the mafia chat on night 0, Don first", () => {
    const t = new Table();
    expect(t.state.stage).toEqual({ kind: "teamChat", round: 0, group: "mafia", order: [1, 2, 3] });
    expect(t.state.awaiting).toEqual([{ kind: "chatMessage", seat: 1, group: "mafia" }]);

    const civilianView = visibleEvents(t.events, viewerFor(t.state, 5));
    expect(civilianView.filter((e) => e.type === "roleRevealed")).toHaveLength(1);
    expect(civilianView.some((e) => e.type === "mafiaRevealed" || e.type === "gameStarted")).toBe(false);
    expect(civilianView.some((e) => e.type === "actionRequested")).toBe(false);
    t.passNightZero();
    expect(visibleEvents(t.events, viewerFor(t.state, 5)).some((e) => e.type === "chatMessageSent")).toBe(
      false,
    );
    expect(
      visibleEvents(t.events, viewerFor(t.state, 3)).filter((e) => e.type === "chatMessageSent"),
    ).toHaveLength(3);

    const mafiaView = visibleEvents(t.events, viewerFor(t.state, 2));
    expect(mafiaView.some((e) => e.type === "mafiaRevealed")).toBe(true);
  });

  it("deals roles from the seed when none are given", () => {
    const a = startGame({ config: CLASSIC, seed: 42 });
    const b = startGame({ config: CLASSIC, seed: 42 });
    expect(a).toEqual(b);
    const roles = replay(a).seats.map((s) => s.role);
    expect(roles.filter((r) => r === "civilian")).toHaveLength(6);
    expect(roles.filter((r) => r === "mafia")).toHaveLength(2);
  });

  it("rejects invalid configs and role lists", () => {
    expect(() => startGame({ config: { ...CLASSIC, playerCount: 9 }, seed: 1 })).toThrow(
      /Invalid game config/,
    );
    expect(() => startGame({ config: CLASSIC, seed: 1, roles: ROLES.slice(1) })).toThrow();
  });
});

describe("day", () => {
  it("day 1 starts with seat 1 and everyone speaks once", () => {
    const t = new Table();
    t.passNightZero();
    expect(t.state.stage).toMatchObject({
      kind: "discussion",
      round: 1,
      order: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    });
    expect(t.state.awaiting).toEqual([
      { kind: "speech", seat: 1, speech: "main", maxSeconds: 60, canNominate: true },
    ]);
  });

  it("has no targets on the first night", () => {
    const t = new Table();
    expect(t.state.stage).toMatchObject({ kind: "teamChat", round: 0 });
    t.chat({ 1: 9, 2: 9, 3: 9 });
    expect(t.last("chatMessageSent").payload.target).toBeNull();
    expect(t.last("teamChatEnded").payload.target).toBeNull();
    expect(t.state.stage.kind).toBe("discussion");
  });

  it("eliminates a single nominee without a vote, even on day 1", () => {
    const t = new Table();
    t.passNightZero();
    t.speakAll({ 3: 7 });
    expect(t.last("voteResolved").payload).toMatchObject({ eliminated: [7], unopposed: true });
    expect(t.state.stage).toMatchObject({ kind: "lastWords", seats: [7], next: "night" });
    t.act(7, { kind: "speech", text: "Я мирний!" });
    expect(t.state.stage).toMatchObject({ kind: "teamChat", round: 1, group: "mafia" });
    t.chat({ 1: 9, 2: 9, 3: 9 });
    expect(t.state.stage).toEqual({ kind: "shooting", round: 1 });
    expect(t.state.awaiting.map((r) => r.seat)).toEqual([1, 2, 3]);
  });

  it("shows everyone's roles to a player once they are out", () => {
    const t = new Table();
    t.passNightZero();
    expect(seatView(t.state, 7).roles).toBeNull();
    t.speakAll({ 3: 7 });
    expect(seatView(t.state, 7).roles).toHaveLength(10);
    expect(seatView(t.state, 6).roles).toBeNull();
  });

  it("skips a single nominee on day 1 when the rule is enabled", () => {
    const config = {
      ...NO_DEBATE,
      rules: { ...NO_DEBATE.rules, firstDaySingleNomineeSkip: true },
    };
    const t = new Table(config);
    t.passNightZero();
    t.speakAll({ 3: 7 });
    expect(t.last("votingSkipped").payload.reason).toBe("singleNomineeFirstDay");
    expect(t.state.stage.kind).toBe("teamChat");
  });

  it("goes to night when nobody is nominated", () => {
    const t = new Table();
    t.passNightZero();
    t.speakAll();
    expect(t.last("votingSkipped").payload.reason).toBe("noNominees");
    expect(t.state.stage).toMatchObject({ kind: "teamChat", round: 1, group: "mafia" });
  });

  it("rejects bad nominations and actions out of turn", () => {
    const t = new Table();
    t.passNightZero();
    expect(submitAction(t.state, 2, { kind: "speech", text: "не моя черга" }).ok).toBe(false);
    t.act(1, { kind: "speech", text: "", nominate: 5 });
    expect(submitAction(t.state, 2, { kind: "speech", text: "", nominate: 5 })).toMatchObject({ ok: false });
    expect(submitAction(t.state, 2, { kind: "speech", text: "", nominate: 11 })).toMatchObject({ ok: false });
    expect(submitAction(t.state, 2, { kind: "vote", target: 5 })).toMatchObject({ ok: false });
  });

  it("the plurality leader is eliminated; non-voters count for the last nominee", () => {
    const t = new Table();
    t.passNightZero();
    t.speakAll({ 1: 5, 2: 6, 3: 7 });
    expect(t.state.stage).toMatchObject({ kind: "voting", candidates: [5, 6, 7], attempt: 1 });
    // 3 for 5, 2 for 6, 5 abstain → 7.
    t.voteAll((v) => (v <= 3 ? 5 : v <= 5 ? 6 : null));
    const resolved = t.last("voteResolved").payload;
    expect(resolved.tally).toEqual([
      { candidate: 5, voters: [1, 2, 3] },
      { candidate: 6, voters: [4, 5] },
      { candidate: 7, voters: [6, 7, 8, 9, 10] },
    ]);
    expect(resolved.eliminated).toEqual([7]);
  });

  it("car crash: tie → defense → revote tie → eliminate-all vote passes with a majority", () => {
    const t = new Table();
    t.passNightZero();
    t.speakAll({ 1: 5, 2: 6 });
    t.voteAll((v) => (v % 2 === 0 ? 5 : 6));
    expect(t.last("voteResolved").payload.leaders).toEqual([5, 6]);
    expect(t.state.stage).toMatchObject({ kind: "defense", candidates: [5, 6], attempt: 2 });
    expect(t.state.awaiting[0]).toMatchObject({ seat: 5, speech: "defense", maxSeconds: 30 });

    t.skipSpeeches();
    expect(t.state.stage).toMatchObject({ kind: "voting", candidates: [5, 6], attempt: 2 });
    t.voteAll((v) => (v % 2 === 0 ? 5 : 6));
    expect(t.state.stage).toMatchObject({ kind: "eliminateAllVote", candidates: [5, 6] });

    for (const r of [...t.state.awaiting]) t.act(r.seat, { kind: "eliminateAll", eliminate: r.seat <= 6 });
    expect(t.last("eliminateAllResolved").payload.eliminated).toEqual([5, 6]);
    expect(t.state.stage).toMatchObject({ kind: "lastWords", seats: [5, 6] });
    expect(livingSeats(t.state)).not.toContain(5);
  });

  it("car crash: eliminate-all needs more than half", () => {
    const t = new Table();
    t.passNightZero();
    t.speakAll({ 1: 5, 2: 6 });
    t.voteAll((v) => (v % 2 === 0 ? 5 : 6));
    t.skipSpeeches();
    t.voteAll((v) => (v % 2 === 0 ? 5 : 6));
    for (const r of [...t.state.awaiting]) t.act(r.seat, { kind: "eliminateAll", eliminate: r.seat <= 5 });
    expect(t.last("eliminateAllResolved").payload.eliminated).toEqual([]);
    expect(t.state.stage).toMatchObject({ kind: "teamChat", round: 1, group: "mafia" });
  });

  it("car crash: a narrower tie gets another defense round", () => {
    const t = new Table();
    t.passNightZero();
    t.speakAll({ 1: 5, 2: 6, 3: 7 });
    // 4 / 4 / 2 → defense of 5 and 6.
    t.voteAll((v) => (v <= 4 ? 5 : v <= 8 ? 6 : 7));
    expect(t.state.stage).toMatchObject({ kind: "defense", candidates: [5, 6] });
    t.skipSpeeches();
    t.voteAll((v) => (v <= 5 ? 5 : 6));
    expect(t.state.stage).toMatchObject({ kind: "eliminateAllVote", candidates: [5, 6] });
  });

  it("with tieBreak 'nobody' a tie eliminates nobody", () => {
    const config = {
      ...NO_DEBATE,
      rules: { ...NO_DEBATE.rules, tieBreak: "nobody" as const },
    };
    const t = new Table(config);
    t.passNightZero();
    t.speakAll({ 1: 5, 2: 6 });
    t.voteAll((v) => (v % 2 === 0 ? 5 : 6));
    expect(t.last("voteResolved").payload.eliminated).toEqual([]);
    expect(t.state.stage.kind).toBe("teamChat");
  });
});

describe("night", () => {
  function toFirstNight(): Table {
    const t = new Table();
    t.passNightZero();
    t.speakAll();
    return t;
  }

  it("kills when all mafia shoot the same target; the next day starts one seat further", () => {
    const t = toFirstNight();
    t.night({ 1: 9, 2: 9, 3: 9 });
    expect(t.last("nightResolved").payload.killed).toBe(9);
    t.act(9, { kind: "speech", text: "Прощавайте" });
    expect(t.state.stage).toMatchObject({
      kind: "discussion",
      round: 2,
      order: [2, 3, 4, 5, 6, 7, 8, 10, 1],
    });
  });

  it("misses when the mafia disagree", () => {
    const t = toFirstNight();
    t.night({ 1: 9, 2: 9, 3: 8 });
    expect(t.last("nightResolved").payload.killed).toBeNull();
    expect(t.state.stage).toMatchObject({ kind: "discussion", round: 2 });
  });

  it("the first speaker skips an eliminated seat", () => {
    const t = toFirstNight();
    t.night({ 1: 2, 2: 2, 3: 2 }); // the mafia shoot their own seat 2
    t.act(2, { kind: "speech", text: "" });
    expect(t.state.stage).toMatchObject({
      kind: "discussion",
      round: 2,
      order: [3, 4, 5, 6, 7, 8, 9, 10, 1],
    });
  });

  it("Don and Sheriff checks are private and correct", () => {
    const t = toFirstNight();
    t.night({}, 4, 2);
    expect(t.last("donChecked").payload).toEqual({ seat: 1, target: 4, isSheriff: true });
    expect(t.last("sheriffChecked").payload).toEqual({ seat: 4, target: 2, isMafia: true });

    expect(canSee(t.last("donChecked").visibility, viewerFor(t.state, 2))).toBe(false);
    expect(canSee(t.last("sheriffChecked").visibility, viewerFor(t.state, 4))).toBe(true);
    expect(canSee(t.last("shotFired").visibility, viewerFor(t.state, 4))).toBe(false);
    expect(canSee(t.last("shotFired").visibility, viewerFor(t.state, 1))).toBe(true);
  });

  it("checks cannot target yourself or eliminated players", () => {
    const t = toFirstNight();
    t.chat();
    for (const r of [...t.state.awaiting]) t.act(r.seat, { kind: "shot", target: null });
    expect(submitAction(t.state, 1, { kind: "donCheck", target: 1 })).toMatchObject({ ok: false });
    expect(submitAction(t.state, 1, { kind: "donCheck", target: 42 })).toMatchObject({ ok: false });
  });
});

describe("night chat", () => {
  function toFirstNight(): Table {
    const t = new Table();
    t.passNightZero();
    t.speakAll();
    return t;
  }

  it("ends as soon as everyone is ready with the same target", () => {
    const t = toFirstNight();
    expect(t.state.stage).toMatchObject({ kind: "teamChat", round: 1, group: "mafia" });
    t.act(1, { kind: "chatMessage", text: "Стріляємо 9", target: 9, ready: false });
    t.act(2, { kind: "chatMessage", text: "Я за 8", target: 8, ready: true });
    t.act(3, { kind: "chatMessage", text: "Згоден з Доном", target: 9, ready: true });
    t.act(1, { kind: "chatMessage", text: "Добре, 9", target: 9, ready: true });
    expect(t.state.stage.kind).toBe("teamChat");
    t.act(2, { kind: "chatMessage", text: "Ок, 9", target: 9, ready: true });
    expect(t.last("teamChatEnded").payload).toEqual({ group: "mafia", agreed: true, target: 9 });
    expect(t.state.stage).toEqual({ kind: "shooting", round: 1 });
  });

  it("falls back to the leader's proposal after the message limit", () => {
    const t = toFirstNight();
    for (let i = 0; i < 9; i++) {
      const seat = t.state.awaiting[0]?.seat as Seat;
      t.act(seat, { kind: "chatMessage", text: "…", target: seat === 1 ? 7 : 6, ready: false });
    }
    expect(t.last("teamChatEnded").payload).toEqual({ group: "mafia", agreed: false, target: 7 });
  });

  it("a lone mafioso skips the chat but the stage is still announced", () => {
    const t = toFirstNight();
    t.night({ 1: 2, 2: 2, 3: 2 });
    t.act(2, { kind: "speech", text: "" });
    t.speakAll({ 3: 3 });
    t.act(3, { kind: "speech", text: "" });
    expect(t.state.stage).toEqual({ kind: "shooting", round: 2 });
    expect(t.last("stageStarted").payload.stage).toEqual({ kind: "shooting", round: 2 });
    expect(
      t.events.some(
        (e) =>
          e.type === "stageStarted" && e.payload.stage.kind === "teamChat" && e.payload.stage.round === 2,
      ),
    ).toBe(true);
  });
});

describe("open discussion", () => {
  /** Day 1 with no nominations, a quiet night, then day 2 opens with the discussion. */
  function toDay2(maxTurns = 8, maxPerPlayer = 2): Table {
    const t = new Table({ ...CLASSIC, debate: { maxTurns, maxPerPlayer } });
    t.passNightZero();
    expect(t.state.stage.kind).toBe("discussion"); // day 1: speeches only
    t.speakAll();
    t.night({});
    return t;
  }

  /** Answers the current hand raise: `raise` lists who wants the floor. */
  function hands(t: Table, raise: Seat[]) {
    for (const r of [...t.state.awaiting]) {
      if (r.kind === "handRaise") t.act(r.seat, { kind: "handRaise", raise: raise.includes(r.seat) });
    }
  }

  it("day 1 has no discussion; day 2 opens with raised hands", () => {
    const t = toDay2();
    expect(t.state.stage).toMatchObject({ kind: "debate", round: 2, turn: 1, maxTurns: 8 });
    expect(t.state.awaiting.every((r) => r.kind === "handRaise")).toBe(true);
    expect(t.state.awaiting).toHaveLength(10);
  });

  it("forgets yesterday's nominees before the day-2 discussion", () => {
    const t = new Table({ ...CLASSIC });
    t.passNightZero();
    t.speakAll({ 3: 7 });
    t.act(7, { kind: "speech", text: "Я мирний!" });
    t.night({});
    expect(t.state.stage).toMatchObject({ kind: "debate", round: 2 });
    expect(t.state.nominees).toEqual([]);
  });

  it("gives the floor to a raised hand and takes a short reply without nominations", () => {
    const t = toDay2();
    hands(t, [4, 7]);
    expect(t.last("floorGiven").payload.seat).toBe(4); // clockwise from the day's first speaker (2)
    expect(t.state.awaiting).toEqual([
      { kind: "speech", seat: 4, speech: "debate", maxSeconds: 20, canNominate: false },
    ]);
    expect(submitAction(t.state, 4, { kind: "speech", text: "Ні", nominate: 7 })).toMatchObject({
      ok: false,
    });
    t.act(4, { kind: "speech", text: "Сьомий, ти вчора мовчав", replyTo: 7 });
    expect(t.state.stage).toMatchObject({ kind: "debate", turn: 2 });
    // The last speaker is not asked again right away.
    expect(t.state.awaiting.some((r) => r.seat === 4)).toBe(false);
  });

  it("lets the addressed player answer first", () => {
    const t = toDay2();
    hands(t, [4]);
    t.act(4, { kind: "speech", text: "Дев'ятий, поясни", replyTo: 9 });
    hands(t, [3, 9]);
    expect(t.last("floorGiven").payload.seat).toBe(9);
  });

  it("moves on to the speeches when nobody raises a hand", () => {
    const t = toDay2();
    hands(t, []);
    expect(t.state.stage).toMatchObject({
      kind: "discussion",
      round: 2,
      order: [2, 3, 4, 5, 6, 7, 8, 9, 10, 1],
    });
    expect(t.state.awaiting[0]).toMatchObject({ kind: "speech", seat: 2, speech: "main", canNominate: true });
  });

  it("caps replies per day and per player", () => {
    const t = toDay2(3, 1);
    for (let i = 0; i < 3; i++) {
      hands(t, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      const seat = t.last("floorGiven").payload.seat;
      t.act(seat, { kind: "speech", text: "Репліка" });
    }
    expect(t.state.stage.kind).toBe("discussion");
    const speakers = t.events.filter((e) => e.type === "floorGiven").map((e) => e.payload.seat);
    expect(new Set(speakers).size).toBe(3);
  });
});

describe("game end", () => {
  it("town wins when the last mafia is voted out", () => {
    const roles: RoleId[] = ["don", "sheriff", "civilian", "civilian", "civilian", "civilian"];
    const config: GameConfig = {
      ...NO_DEBATE,
      playerCount: 6,
      roles: { don: 1, mafia: 0, sheriff: 1, doctor: 0, civilian: 4 },
    };
    const t = new Table(config, roles);
    t.passNightZero();
    t.speakAll({ 2: 1 });
    t.act(1, { kind: "speech", text: "Ви помиляєтесь" });
    expect(t.state.winner).toBe("town");
    expect(t.last("gameOver").payload.roles).toEqual(roles);
    expect(seatView(t.state, 3).roles).toEqual(roles);
  });

  it("mafia wins at parity", () => {
    const roles: RoleId[] = ["don", "mafia", "sheriff", "civilian", "civilian", "civilian"];
    const config: GameConfig = {
      ...NO_DEBATE,
      playerCount: 6,
      roles: { don: 1, mafia: 1, sheriff: 1, doctor: 0, civilian: 3 },
    };
    const t = new Table(config, roles);
    t.passNightZero();
    t.speakAll({ 1: 6 });
    t.act(6, { kind: "speech", text: "" }); // 2 mafia vs 3 town
    t.night({ 1: 5, 2: 5 });
    t.act(5, { kind: "speech", text: "" }); // 2 vs 2
    expect(t.state.winner).toBe("mafia");
    expect(t.state.awaiting).toEqual([]);
  });
});

/** The default table has a Doctor in place of one civilian. */
const WITH_DOCTOR: GameConfig = DEFAULT_GAME_CONFIG;

describe("doctor", () => {
  // Seats: 1 Don, 2–3 Mafia, 4 Sheriff, 5 Doctor, 6–10 Civilians.
  const DOCTOR_ROLES: RoleId[] = [
    "don",
    "mafia",
    "mafia",
    "sheriff",
    "doctor",
    ...Array<RoleId>(5).fill("civilian"),
  ];
  const config: GameConfig = { ...WITH_DOCTOR, debate: { maxTurns: 0, maxPerPlayer: 2 } };

  /** Day 1 with no nominations, so night 1 starts. */
  function toNight1(): Table {
    const t = new Table(config, DOCTOR_ROLES);
    t.passNightZero();
    t.speakAll();
    return t;
  }

  it("wakes after the shot, before the Don, privately", () => {
    const t = toNight1();
    t.chat({ 1: 7, 2: 7, 3: 7 });
    for (const seat of [1, 2, 3]) t.act(seat, { kind: "shot", target: 7 });
    expect(t.state.stage).toEqual({ kind: "doctorHeal", round: 1 });
    expect(t.state.awaiting).toEqual([{ kind: "doctorHeal", seat: 5 }]);
    t.act(5, { kind: "doctorHeal", target: 8 });
    expect(t.last("doctorHealed").visibility).toBe("seat:5");
    expect(t.state.stage.kind).toBe("donCheck");
  });

  it("saves the mafia's target; the table only hears that nobody died", () => {
    const t = toNight1();
    t.night({ 1: 7, 2: 7, 3: 7 }, null, null, 7);
    expect(t.last("nightResolved").payload).toEqual({ killed: null });
    expect(t.state.seats[6]?.alive).toBe(true);
  });

  it("does not stop a kill on someone else", () => {
    const t = toNight1();
    t.night({ 1: 7, 2: 7, 3: 7 }, null, null, 8);
    expect(t.last("nightResolved").payload).toEqual({ killed: 7 });
  });

  it("cannot heal the same player two nights in a row", () => {
    const t = toNight1();
    t.night({ 1: 7, 2: 7, 3: 7 }, null, null, 7);
    t.speakAll();
    t.chat({ 1: 8, 2: 8, 3: 8 });
    for (const seat of [1, 2, 3]) t.act(seat, { kind: "shot", target: 8 });
    expect(seatView(t.state, 5).heal).toEqual({ lastNight: 7, selfUsed: false });
    expect(submitAction(t.state, 5, { kind: "doctorHeal", target: 7 })).toMatchObject({ ok: false });
    t.act(5, { kind: "doctorHeal", target: 8 });
  });

  it("heals themself only once a game", () => {
    const t = toNight1();
    t.night({}, null, null, 5); // the mafia misses; the Doctor heals themself
    t.speakAll();
    t.night({}, null, null, 6);
    t.speakAll();
    t.chat();
    for (const r of [...t.state.awaiting]) t.act(r.seat, { kind: "shot", target: null });
    expect(seatView(t.state, 5).heal).toEqual({ lastNight: 6, selfUsed: true });
    expect(submitAction(t.state, 5, { kind: "doctorHeal", target: 5 })).toMatchObject({ ok: false });
  });

  it("is still announced at night once the Doctor is out, so nobody learns it", () => {
    const t = toNight1();
    t.night({ 1: 5, 2: 5, 3: 5 }); // the Doctor is shot
    t.act(5, { kind: "speech", text: "Прощавайте" });
    t.speakAll();
    t.chat({ 1: 7, 2: 7, 3: 7 });
    for (const r of [...t.state.awaiting]) t.act(r.seat, { kind: "shot", target: 7 });
    const announced = t.events.some(
      (e) =>
        e.type === "stageStarted" && e.payload.stage.kind === "doctorHeal" && e.payload.stage.round === 2,
    );
    expect(announced).toBe(true);
    expect(t.state.stage.kind).toBe("donCheck"); // nobody to wake, the night goes on
  });

  it("has no night step at a table without a Doctor", () => {
    const t = new Table();
    t.passNightZero();
    t.speakAll();
    t.chat({ 1: 7, 2: 7, 3: 7 });
    for (const seat of [1, 2, 3]) t.act(seat, { kind: "shot", target: 7 });
    expect(t.state.stage.kind).toBe("donCheck");
  });
});

describe("random full games", () => {
  function randomAction(state: GameState, seat: Seat, random: () => number): PlayerAction {
    const req = state.awaiting.find((r) => r.seat === seat);
    if (!req) throw new Error("no request");
    const living = livingSeats(state);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    switch (req.kind) {
      case "speech": {
        const free = living.filter((s) => !state.nominees.includes(s));
        const nominate = req.canNominate && free.length > 0 && random() < 0.4 ? pick(free) : null;
        return { kind: "speech", text: "…", nominate };
      }
      case "vote":
        return { kind: "vote", target: random() < 0.1 ? null : pick(req.candidates) };
      case "handRaise":
        return { kind: "handRaise", raise: random() < 0.3 };
      case "eliminateAll":
        return { kind: "eliminateAll", eliminate: random() < 0.5 };
      case "chatMessage":
        return { kind: "chatMessage", text: "…", target: pick(living), ready: random() < 0.7 };
      case "shot":
        return { kind: "shot", target: random() < 0.8 ? (living[0] ?? null) : pick(living) };
      case "donCheck":
      case "sheriffCheck": {
        const others = living.filter((s) => s !== seat);
        return { kind: req.kind, target: others.length ? pick(others) : null };
      }
      case "doctorHeal": {
        const allowed = living.filter(
          (s) => s !== state.heal.lastNight && !(s === seat && state.heal.selfUsed),
        );
        return { kind: "doctorHeal", target: allowed.length && random() < 0.9 ? pick(allowed) : null };
      }
      default:
        return defaultAction(req);
    }
  }

  it.each(Array.from({ length: 200 }, (_, i) => i + 1))("seed %i ends with a correct winner", (seed) => {
    const random = createRng(seed);
    // Every other game is the classic table without a Doctor.
    const config = seed % 2 === 0 ? WITH_DOCTOR : CLASSIC;
    const events = startGame({ config, seed });
    let state = replay(events);

    for (let steps = 0; state.stage.kind !== "gameOver"; steps++) {
      expect(steps).toBeLessThan(5000);
      const req = state.awaiting[Math.floor(random() * state.awaiting.length)];
      if (!req) throw new Error("Game is stuck with no requests");
      const result = submitAction(state, req.seat, randomAction(state, req.seat, random));
      if (!result.ok) throw new Error(result.error);
      events.push(...result.events);
      state = result.state;
    }

    expect(state.winner).toBe(checkWinner(state));
    expect(replay(events)).toEqual(state);
    for (const e of events) {
      expect(e.visibility).toMatch(/^(public|system|group:(mafia|sheriff)|seat:\d+)$/);
    }
  });
});
