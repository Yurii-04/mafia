import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import {
  type GameEvent,
  type GameState,
  isAlive,
  type Locale,
  type PlayerAction,
  roleOf,
  type Seat,
  teamOf,
} from "@/core";
import { type AgentContext, type AgentTask, systemPrompt, taskPrompt, transcript } from "./prompt";

export interface DecideInput {
  ctx: AgentContext;
  task: AgentTask;
  state: GameState;
  /** Events this agent can see. */
  events: readonly GameEvent[];
  notes: string | null;
}

export interface AgentDecision {
  action: PlayerAction | null;
  notes: string | null;
}

export interface AgentBrain {
  readonly name: string;
  decide(input: DecideInput): Promise<AgentDecision>;
}

// ---------------------------------------------------------------------------
// Output schemas

const notes = z.string().describe("Short memo to yourself for later turns");
const seat = z.number().int();

const SCHEMAS = {
  mainSpeech: z.object({
    notes,
    speech: z.string().describe("What you say aloud"),
    nominate: seat.nullable().describe("Seat to nominate, or null"),
  }),
  speech: z.object({ notes, speech: z.string().describe("What you say aloud") }),
  debate: z.object({
    notes,
    speech: z.string().describe("Your short reply, or an empty string to pass"),
    replyTo: seat.nullable().describe("Seat you answer, or null"),
  }),
  vote: z.object({ notes, vote: seat }),
  handRaise: z.object({ raise: z.boolean().describe("true to ask for the floor now") }),
  eliminateAll: z.object({ notes, eliminate: z.boolean() }),
  chat: z.object({ notes, message: z.string(), target: seat.nullable(), ready: z.boolean() }),
  check: z.object({ notes, target: seat }),
  shot: z.object({ notes, target: seat.describe("Seat to shoot") }),
  heal: z.object({ notes, target: seat.describe("Seat to heal (may be your own)") }),
};

type SchemaKey = keyof typeof SCHEMAS;

function schemaFor(task: AgentTask): SchemaKey | null {
  const r = task.request;
  switch (r.kind) {
    case "speech":
      return r.speech === "main" ? "mainSpeech" : r.speech === "debate" ? "debate" : "speech";
    case "vote":
      return "vote";
    case "handRaise":
      return "handRaise";
    case "eliminateAll":
      return "eliminateAll";
    case "chatMessage":
      return "chat";
    case "donCheck":
    case "sheriffCheck":
      return "check";
    case "shot":
      return "shot";
    case "doctorHeal":
      return "heal";
  }
}

/** Turns raw model output into a valid action; invalid choices fall back to safe ones. */
function toDecision(
  task: AgentTask,
  state: GameState,
  ctx: AgentContext,
  out: Record<string, unknown>,
): AgentDecision {
  const notesOut = typeof out.notes === "string" ? out.notes : null;
  const validTarget = (s: unknown) =>
    typeof s === "number" && s !== ctx.seat && isAlive(state, s) ? s : null;

  const r = task.request;
  switch (r.kind) {
    case "speech": {
      const text = String(out.speech ?? "");
      if (r.speech === "debate") {
        const to = out.replyTo;
        const replyTo =
          typeof to === "number" && to !== ctx.seat && state.seats.some((s) => s.seat === to) ? to : null;
        return { action: { kind: "speech", text, replyTo: text ? replyTo : null }, notes: notesOut };
      }
      if (r.speech !== "main") return { action: { kind: "speech", text }, notes: notesOut };
      const n = out.nominate;
      const nominate = typeof n === "number" && isAlive(state, n) && !state.nominees.includes(n) ? n : null;
      return { action: { kind: "speech", text, nominate }, notes: notesOut };
    }
    case "vote": {
      const v = out.vote;
      const target = typeof v === "number" && r.candidates.includes(v) ? v : null;
      return { action: { kind: "vote", target }, notes: notesOut };
    }
    case "handRaise":
      return { action: { kind: "handRaise", raise: out.raise === true }, notes: null };
    case "eliminateAll":
      return { action: { kind: "eliminateAll", eliminate: out.eliminate === true }, notes: notesOut };
    case "chatMessage": {
      // A mafia chat never targets a teammate.
      const t = out.target;
      const ally = typeof t === "number" && r.group === "mafia" && teamOf(roleOf(state, t)) === "mafia";
      const target = typeof t === "number" && isAlive(state, t) && !ally ? t : null;
      return {
        action: { kind: "chatMessage", text: String(out.message ?? ""), target, ready: out.ready === true },
        notes: notesOut,
      };
    }
    case "donCheck":
    case "sheriffCheck":
      return { action: { kind: r.kind, target: validTarget(out.target) }, notes: notesOut };
    case "shot": {
      // Never a teammate: the mafia knows its own.
      const t = validTarget(out.target);
      const teammate = t !== null && teamOf(roleOf(state, t)) === "mafia";
      return { action: { kind: "shot", target: teammate ? null : t }, notes: notesOut };
    }
    case "doctorHeal":
      return {
        action: { kind: "doctorHeal", target: healTarget(state, ctx.seat, out.target) },
        notes: notesOut,
      };
  }
}

/** A seat the Doctor may heal tonight, or null. */
function healTarget(state: GameState, self: Seat, t: unknown): Seat | null {
  if (typeof t !== "number" || !isAlive(state, t) || t === state.heal.lastNight) return null;
  return t === self && state.heal.selfUsed ? null : t;
}

// ---------------------------------------------------------------------------
// Claude

export class ClaudeBrain implements AgentBrain {
  readonly name = "claude";
  private readonly client = new Anthropic();

  constructor(
    private readonly model: string,
    private readonly effort: "low" | "medium" | "high",
  ) {}

  async decide(input: DecideInput): Promise<AgentDecision> {
    const key = schemaFor(input.task);
    if (key === null) return toDecision(input.task, input.state, input.ctx, {});
    const { ctx, task, state } = input;

    // Votes and checks are quick calls; speeches and chats get the configured effort.
    const quick = [
      "vote",
      "handRaise",
      "eliminateAll",
      "donCheck",
      "sheriffCheck",
      "shot",
      "doctorHeal",
    ].includes(task.request.kind);
    const history = transcript(input.events, ctx) || "(nothing yet)";

    const message = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: task.request.kind === "handRaise" ? 2000 : 8000,
      // Server-side fallback: a refused request is retried on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: quick ? "low" : this.effort, format: betaZodOutputFormat(SCHEMAS[key]) },
      system: [{ type: "text", text: systemPrompt(ctx), cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `# What happened so far\n${history}`,
              cache_control: { type: "ephemeral" },
            },
            { type: "text", text: taskPrompt(task, state, ctx, input.notes) },
          ],
        },
      ],
    });

    if (message.stop_reason === "refusal" || !message.parsed_output) {
      throw new Error(
        `Claude returned no decision (stop_reason: ${message.stop_reason}, details: ${JSON.stringify(message.stop_details ?? null)}, model: ${message.model})`,
      );
    }
    return toDecision(task, state, ctx, message.parsed_output as Record<string, unknown>);
  }
}

// ---------------------------------------------------------------------------
// Scripted: no API calls. For development, tests and as a last-resort fallback.

interface ScriptedLines {
  idle: readonly string[];
  opening: string;
  disagree(seat: Seat): string;
  askSpecifics: string;
  lastWord: string;
  nominate(seat: Seat): string;
  propose(seat: Seat): string;
  careful: string;
}

const SCRIPTED_LINES: Record<Locale, ScriptedLines> = {
  uk: {
    idle: [
      "Поки що придивляюся до всіх. Прошу кожного чітко сказати, кого підозрюєте.",
      "Мені не сподобалось, як дехто ухиляється від прямих відповідей. Послухаю ще.",
      "Я мирний, ховати мені нічого. Давайте голосувати уважно.",
      "Цікаво, хто сьогодні вперше виставить. Подивимось на реакції.",
    ],
    opening:
      "Добрий день, стіл. Я починаю, тож фактів поки немає. Пропоную кожному назвати двох, кому не довіряє.",
    disagree: (seat) => `Номер ${seat}, я з тобою не згоден.`,
    askSpecifics: "Хочу почути конкретику.",
    lastWord: "Дякую за гру. Шукайте уважніше.",
    nominate: (seat) => `Виставляю гравця номер ${seat}.`,
    propose: (seat) => `Пропоную номер ${seat}.`,
    careful: "Діємо обережно.",
  },
  ru: {
    idle: [
      "Пока присматриваюсь ко всем. Прошу каждого чётко сказать, кого подозреваете.",
      "Мне не понравилось, как некоторые уходят от прямых ответов. Послушаю ещё.",
      "Я мирный, скрывать мне нечего. Давайте голосовать внимательно.",
      "Интересно, кто сегодня первым выставит. Посмотрим на реакции.",
    ],
    opening:
      "Добрый день, стол. Я начинаю, так что фактов пока нет. Предлагаю каждому назвать двоих, кому не доверяет.",
    disagree: (seat) => `Номер ${seat}, я с тобой не согласен.`,
    askSpecifics: "Хочу услышать конкретику.",
    lastWord: "Спасибо за игру. Ищите внимательнее.",
    nominate: (seat) => `Выставляю игрока номер ${seat}.`,
    propose: (seat) => `Предлагаю номер ${seat}.`,
    careful: "Действуем осторожно.",
  },
  en: {
    idle: [
      "I'm still watching everyone. Please say clearly who you suspect.",
      "I don't like how some of you dodge direct questions. I'll listen more.",
      "I'm a civilian, I have nothing to hide. Let's vote carefully.",
      "I wonder who nominates first today. Let's watch the reactions.",
    ],
    opening:
      "Good afternoon, table. I'm first, so there are no facts yet. Everyone, name two people you don't trust.",
    disagree: (seat) => `Number ${seat}, I disagree with you.`,
    askSpecifics: "I want to hear specifics.",
    lastWord: "Thanks for the game. Look more carefully.",
    nominate: (seat) => `I nominate player number ${seat}.`,
    propose: (seat) => `I propose number ${seat}.`,
    careful: "Let's be careful.",
  },
};

/** The game's first main speech: day 1, nobody has spoken yet. */
function isFirstSpeech(state: GameState, seat: Seat): boolean {
  return state.stage.kind === "discussion" && state.stage.round === 1 && state.stage.order[0] === seat;
}

function hash(...parts: number[]): number {
  return parts.reduce((h, p) => Math.imul(h ^ p, 2654435761) >>> 0, 2166136261);
}

export class ScriptedBrain implements AgentBrain {
  readonly name = "scripted";

  async decide({ ctx, task, state }: DecideInput): Promise<AgentDecision> {
    const lines = SCRIPTED_LINES[ctx.config.locale];
    const living = state.seats.filter((s) => s.alive && s.seat !== ctx.seat).map((s) => s.seat);
    const pick = <T>(items: readonly T[], salt: number): T | null =>
      items.length ? (items[hash(ctx.seat, state.version, salt) % items.length] as T) : null;

    let out: Record<string, unknown> = {};
    {
      const r = task.request;
      switch (r.kind) {
        case "speech": {
          const free = living.filter((s) => !state.nominees.includes(s));
          const nominate = r.canNominate && hash(ctx.seat, state.version) % 3 === 0 ? pick(free, 1) : null;
          if (r.speech === "debate") {
            const to = state.lastTalk?.seat ?? null;
            out = {
              speech: to ? lines.disagree(to) : lines.askSpecifics,
              replyTo: to,
            };
            break;
          }
          const opening =
            r.speech === "main" && state.nominees.length === 0 && isFirstSpeech(state, ctx.seat);
          const base =
            r.speech === "lastWord" ? lines.lastWord : opening ? lines.opening : (pick(lines.idle, 2) ?? "");
          out = { speech: nominate ? `${base} ${lines.nominate(nominate)}` : base, nominate };
          break;
        }
        case "vote":
          out = { vote: pick(r.candidates, 3) };
          break;
        case "handRaise":
          out = { raise: state.lastTalk?.replyTo === ctx.seat || hash(ctx.seat, state.version) % 4 === 0 };
          break;
        case "eliminateAll":
          out = { eliminate: hash(ctx.seat, state.version) % 2 === 0 };
          break;
        case "chatMessage": {
          const chat = state.chats[r.group];
          const leader = chat?.order[0];
          const proposal = leader !== undefined ? (chat?.latest[leader]?.target ?? null) : null;
          const outsiders =
            r.group === "mafia" ? living.filter((s) => teamOf(roleOf(state, s)) !== "mafia") : living;
          const target = chat?.round === 0 ? null : (proposal ?? pick(outsiders, 4));
          out = { message: target ? lines.propose(target) : lines.careful, target, ready: true };
          break;
        }
        case "donCheck":
        case "sheriffCheck":
          out = { target: pick(living, 5) };
          break;
        case "shot":
          out = {
            target: pick(
              living.filter((s) => teamOf(roleOf(state, s)) !== "mafia"),
              6,
            ),
          };
          break;
        case "doctorHeal": {
          const options = [...living, ctx.seat].filter((s) => healTarget(state, ctx.seat, s) !== null);
          out = { target: pick(options, 7) };
          break;
        }
        default:
          break;
      }
    }
    return toDecision(task, state, ctx, out);
  }
}

let cached: AgentBrain | null = null;

/** Claude when configured; the scripted brain without a key or with AGENT_PROVIDER=scripted. */
export function getBrain(): AgentBrain {
  if (cached) return cached;
  const scripted = process.env.AGENT_PROVIDER === "scripted" || !process.env.ANTHROPIC_API_KEY;
  const effort = (process.env.AGENT_EFFORT ?? "medium") as "low" | "medium" | "high";
  cached = scripted
    ? new ScriptedBrain()
    : new ClaudeBrain(process.env.CLAUDE_MODEL ?? "claude-sonnet-5-5", effort);
  return cached;
}
