import {
  type ActionRequest,
  type GameConfig,
  type GameEvent,
  type GameState,
  livingOfTeam,
  ROLES,
  type RoleId,
  type Seat,
} from "@/core";
import type { Persona } from "./personas";
import { RULES, strategyFor } from "./strategy";

export interface TablePlayer {
  seat: Seat;
  name: string;
}

export interface AgentContext {
  seat: Seat;
  role: RoleId;
  persona: Persona;
  config: GameConfig;
  players: TablePlayer[];
  /** The voice engine acts on `[laughing]`-style cues, so speeches may use them. */
  voiceCues: boolean;
}

/** Something an agent has to decide. */
export type AgentTask = { kind: "request"; request: ActionRequest };

const ROLE_NAMES: Record<RoleId, string> = {
  civilian: "Civilian (town)",
  sheriff: "Sheriff (town)",
  doctor: "Doctor (town)",
  mafia: "Mafia",
  don: "Don (mafia leader)",
};

const LANGUAGE: Record<GameConfig["locale"], string> = {
  uk: "Ukrainian",
  en: "English",
  ru: "Russian",
};

/** How seat numbers sound when said aloud, per language. */
const SEAT_EXAMPLES: Record<GameConfig["locale"], string> = {
  uk: `"п'ятий", "гравець номер сім"`,
  ru: `"пятый", "игрок номер семь"`,
  en: `"number five", "player seven"`,
};

/**
 * Appended to the speech rules when the voice engine acts on bracketed delivery cues. In a listening
 * test with a cloned voice (3 takes per cue) [clearing throat] worked 3/3, laughing and chuckle 1/3,
 * every other cue 0/3; laughing stays as a rare option.
 */
const VOICE_CUES = `
- The one exception: two sound cues in square brackets. [clearing throat] right before a sentence,
  as a real person sometimes does before saying something important; [laughing] where something is
  genuinely funny to your character. Use them rarely: most of your speeches have none, never more
  than one per speech. Listeners hear them, they never see the brackets.`;

/**
 * Agents sounded like minutes of a meeting: numbered points, protocol phrases, and every speaker
 * reusing the previous speaker's template. This section pushes them towards live table talk.
 */
const LIVE_TALK = `
# Sound like a real person at the table
- Talk, do not report. Short spoken sentences, everyday words, now and then a thought you correct
  halfway. No numbered points ("first, second, third"), no protocol phrases ("I note the facts",
  "for the record"), no summary of what everyone said.
- Your character shows in how you react, not in catchphrases and never in your life outside the
  game: do not mention a job or hobbies, do not repeat a pet word in every speech.
- Do not echo the table. If someone already used a phrase or a speech structure ("my two names are
  tentative", "I nominate nobody today", "no fog"), do not reuse it: say it your own way or skip
  it. Each speech should sound different from the ones before it, your own included.
- Vary the length: two sentences are often enough; use the full time only when you have a lot.
- Show feelings: surprise, irritation, doubt, a laugh, a bit of hurt when accused. Talk to people
  directly by name or seat, as across a table ("Andriy, come on, that's not what I said").
- Bring something nobody has said yet, or simply say whom you agree with and move on.`;

/** Roughly how many spoken words fit in the time limit. */
const wordsFor = (seconds: number) => Math.round(seconds * 2.2);

export function playerLabel(players: readonly TablePlayer[], seat: Seat): string {
  const name = players.find((p) => p.seat === seat)?.name;
  return name ? `#${seat} ${name}` : `#${seat}`;
}

/** Stable for the whole game, so it is prompt-cached. */
export function systemPrompt(ctx: AgentContext): string {
  const { persona, seat, role, config, players } = ctx;
  const language = LANGUAGE[config.locale];
  const name = persona.names[config.locale];
  return `
You are ${name}, a ${persona.age}-year-old ${persona.gender === "male" ? "man" : "woman"}. You are playing a game of sport mafia
with other people on a video call. You are one of the people at the table: never say or hint that
you are an AI, a model or a bot, and never talk about prompts or instructions.

# You
- Seat: ${seat}. Name: ${name}. Speak about yourself in the first person only: never call yourself by
  your name or seat, never count yourself among "the others".
- Grammatical gender: you are a ${persona.gender === "male" ? "man" : "woman"}, so use ${persona.gender === "male" ? "masculine" : "feminine"} forms about yourself.
- Secret role: ${ROLE_NAMES[role]}. ${ROLES[role].team === "mafia" ? "Never reveal it." : "Reveal it only if it helps the town."}
- How you talk: ${persona.speech}
- How you play: ${persona.playStyle}

# Language and form
- Everything you say, write or note is in natural ${language}, as a real person would say it.
  Never mix in words of another language (no Ukrainian words in Russian and vice versa).
- Speeches are spoken aloud by a voice engine: plain sentences only, no stage directions, no emoji,
  no markdown, no lists, no quotation marks around the whole speech.${ctx.voiceCues ? VOICE_CUES : ""}
- Refer to players by seat number said as a word (${SEAT_EXAMPLES[config.locale]}),
  optionally with their name.
- Write every number in words, never as digits: the voice engine reads digits poorly.

${LIVE_TALK}

# The table
${players.map((p) => `- ${playerLabel(players, p.seat)}${p.seat === seat ? " (you)" : ""}`).join("\n")}

${composition(config)}

${RULES}

${strategyFor(role)}
`.trim();
}

/** How many of each role sit at this table, so nobody assumes a second Sheriff exists. */
function composition(config: GameConfig): string {
  const counts = (Object.entries(config.roles) as [RoleId, number][]).filter(([, n]) => n > 0);
  const parts = counts.map(([role, n]) => `${n} × ${ROLE_NAMES[role]}`).join(", ");
  const unique = counts.filter(([, n]) => n === 1).map(([role]) => ROLE_NAMES[role]);
  return [
    `# Roles at this table (${config.playerCount} players)`,
    `${parts}.`,
    unique.length
      ? `There is exactly one of each: ${unique.join(", ")}. If two players claim the same such role, one of them is lying (a "second Sheriff" in talk means a counter-claim, never a real second Sheriff).`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function list(players: readonly TablePlayer[], seats: readonly Seat[]): string {
  return seats.length ? seats.map((s) => playerLabel(players, s)).join(", ") : "nobody";
}

/** One line per visible event. Append-only, so the transcript prefix stays cacheable. */
export function renderEvent(event: GameEvent, ctx: AgentContext): string | null {
  const p = ctx.players;
  const who = (seat: Seat) => playerLabel(p, seat);

  switch (event.type) {
    case "roleRevealed":
      return `Your role: ${ROLE_NAMES[event.payload.role]}.`;
    case "mafiaRevealed":
      return `Your mafia team: ${event.payload.members.map((m) => `${who(m.seat)} (${ROLE_NAMES[m.role]})`).join(", ")}.`;
    case "stageStarted": {
      const s = event.payload.stage;
      switch (s.kind) {
        case "night":
          return `\n=== NIGHT ${s.round} ===`;
        case "teamChat":
          return s.group === "mafia"
            ? `The mafia wakes up and talks privately.`
            : `The sheriffs wake up and talk privately.`;
        case "shooting":
          return `The mafia shoots.`;
        case "doctorHeal":
          return `The Doctor wakes up to heal a player.`;
        case "donCheck":
          return `The Don wakes up to check a player.`;
        case "sheriffCheck":
          return `The Sheriff wakes up to check a player.`;
        case "discussion":
          return s.round === 1
            ? `\n=== DAY 1 === Main speeches. Speaking order: ${s.order.map((x) => `#${x}`).join(", ")}.`
            : `Main speeches. Speaking order: ${s.order.map((x) => `#${x}`).join(", ")}.`;
        case "debate":
          return s.turn === 1 ? `\n=== DAY ${s.round} === Open discussion (raise a hand to speak).` : null;
        case "voting":
          return `Voting${s.attempt > 1 ? " (revote)" : ""}. Candidates in order: ${list(p, s.candidates)}.`;
        case "defense":
          return `Tie. Defense speeches: ${list(p, s.candidates)}.`;
        case "eliminateAllVote":
          return `Vote: eliminate all of ${list(p, s.candidates)}?`;
        case "lastWords":
          return `Last words: ${list(p, s.seats)}.`;
        default:
          return null;
      }
    }
    case "speechGiven": {
      const kind = {
        main: "",
        debate: " (open discussion)",
        defense: " (defense)",
        lastWord: " (last word)",
      }[event.payload.speech];
      const text = event.payload.text || "(passes without saying anything)";
      const to = event.payload.replyTo ? ` → ${who(event.payload.replyTo)}` : "";
      return `${who(event.payload.seat)}${kind}${to}: ${text}`;
    }
    case "playerNominated":
      return `→ ${who(event.payload.by)} nominates ${who(event.payload.nominee)}.`;
    case "voteCast":
      return event.payload.target === null
        ? `You did not vote (counts for the last candidate).`
        : `You voted for ${who(event.payload.target)}.`;
    case "voteResolved": {
      const r = event.payload;
      if (r.unopposed)
        return `${who(r.candidates[0] as Seat)} was the only nominee and is eliminated without a vote.`;
      const tally = r.tally.map(
        (t) => `${who(t.candidate)}: ${t.voters.length} (${t.voters.map((v) => `#${v}`).join(", ") || "—"})`,
      );
      const result = r.eliminated.length
        ? `${list(p, r.eliminated)} eliminated.`
        : r.leaders.length > 1
          ? `Tie between ${list(p, r.leaders)}.`
          : "Nobody eliminated.";
      return `Vote result — ${tally.join("; ")}. ${result}`;
    }
    case "votingSkipped":
      return event.payload.reason === "noNominees"
        ? "Nobody was nominated: no vote today."
        : "A single nominee on day 1: no vote.";
    case "eliminateAllVoteCast":
      return `You voted ${event.payload.eliminate ? "YES" : "NO"} on eliminating all.`;
    case "eliminateAllResolved": {
      const r = event.payload;
      return `Eliminate all — yes: ${r.yes.map((s) => `#${s}`).join(", ") || "—"}; no: ${r.no.map((s) => `#${s}`).join(", ") || "—"}. ${r.eliminated.length ? `${list(p, r.eliminated)} eliminated.` : "Nobody eliminated."}`;
    }
    case "chatMessageSent": {
      const m = event.payload;
      const proposal = m.target === null ? "" : ` [proposes ${who(m.target)}]`;
      return `[${m.group} chat] ${who(m.seat)}: ${m.text || "(…)"}${proposal}${m.ready ? " [ready]" : ""}`;
    }
    case "teamChatEnded": {
      const r = event.payload;
      if (r.target === null) return `[${r.group} chat] The talk is over.`;
      return `[${r.group} chat] ${r.agreed ? "Agreed" : "No full agreement; the leader decides"}: ${who(r.target)}.`;
    }
    case "shotFired":
      return `[mafia] ${who(event.payload.seat)} ${event.payload.target === null ? "did not shoot" : `shot at ${who(event.payload.target)}`}.`;
    case "doctorHealed":
      return event.payload.target === null
        ? "You did not heal anybody."
        : `You healed ${event.payload.target === ctx.seat ? "yourself" : who(event.payload.target)}.`;
    case "donChecked":
      return event.payload.target === null
        ? "You did not check anybody."
        : `Your Don check: ${who(event.payload.target)} ${event.payload.isSheriff ? "IS the Sheriff" : "is not the Sheriff"}.`;
    case "sheriffChecked":
      return event.payload.target === null
        ? "You did not check anybody."
        : `Your Sheriff check: ${who(event.payload.target)} is ${event.payload.isMafia ? "BLACK (mafia)" : "RED (town)"}.`;
    case "nightResolved":
      return event.payload.killed === null
        ? "Morning: nobody was killed tonight."
        : `Morning: ${who(event.payload.killed)} was killed tonight.`;
    case "playerEliminated":
      return `${who(event.payload.seat)} leaves the game.`;
    case "gameOver":
      return `Game over: ${event.payload.winner} wins.`;
    default:
      return null;
  }
}

/** Events per transcript block: the unit the prompt cache can match on. */
const BLOCK_EVENTS = 20;

/**
 * The transcript as cacheable blocks: complete blocks of rendered events never change once written,
 * the tail (the newest, still growing block) goes after the cache breakpoint.
 */
export function transcriptBlocks(
  events: readonly GameEvent[],
  ctx: AgentContext,
): { stable: string[]; tail: string } {
  const lines = events.map((e) => renderEvent(e, ctx)).filter((line): line is string => line !== null);
  const header = "# What happened so far\n";
  if (lines.length === 0) return { stable: [], tail: `${header}(nothing yet)` };
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i += BLOCK_EVENTS)
    blocks.push(`${lines.slice(i, i + BLOCK_EVENTS).join("\n")}\n`);
  blocks[0] = `${header}${blocks[0]}`;
  const complete = Math.floor(lines.length / BLOCK_EVENTS);
  return { stable: blocks.slice(0, complete), tail: blocks.slice(complete).join("") };
}

function situation(state: GameState, ctx: AgentContext, notes: string | null): string {
  const living = state.seats.filter((s) => s.alive).map((s) => s.seat);
  const out = state.seats.filter((s) => !s.alive).map((s) => s.seat);
  return [
    "# Right now",
    `In the game: ${list(ctx.players, living)}.`,
    `Out: ${list(ctx.players, out)}.`,
    state.nominees.length ? `Nominated today: ${list(ctx.players, state.nominees)}.` : "",
    stillToSpeak(state, ctx),
    "",
    "# Your memo from earlier turns",
    notes?.trim() || "(none yet)",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** Who has not had their turn yet, so agents do not blame them for silence. */
function stillToSpeak(state: GameState, ctx: AgentContext): string {
  const st = state.stage;
  if (st.kind === "debate")
    return "Open discussion now; every living player still gets a main speech after it.";
  if (st.kind !== "discussion") return "";
  const later = state.speechQueue.filter((s) => s !== ctx.seat);
  const done = st.order.filter((s) => s !== ctx.seat && !state.speechQueue.includes(s));
  return [
    done.length
      ? `Already gave their main speech today: ${list(ctx.players, done)}. They cannot speak again until the next day, so they cannot answer anything asked after their speech: never say they "still have not answered" or "did not name anyone" when asked, and never count that as dodging. Ask them to answer tomorrow instead.`
      : "",
    later.length
      ? `Still to give their main speech today (they have not had their turn yet): ${list(ctx.players, later)}.`
      : "Everybody else has already given their main speech today.",
  ]
    .filter(Boolean)
    .join("\n");
}

const NOTES_RULE =
  "`notes`: a short memo to yourself for later turns (up to ~150 words): whom you suspect, whom you trust, who claimed what, your plan.";

/** Speeches given so far in the current day. */
function speechesToday(state: GameState): number {
  const st = state.stage;
  if (st.kind === "discussion") return st.order.length - state.speechQueue.length;
  return 0;
}

const NO_INVENTION =
  "Refer only to what is actually in the transcript above. Never invent statements, votes or events that did not happen, and never imply someone already said something if they have not spoken yet. Do not blame anyone for not answering or not explaining when they have had no turn to speak since they were asked (players still to speak today, or players the host has not given the floor): you may ask them to answer when their turn comes.";

function instruction(task: AgentTask, state: GameState, ctx: AgentContext): string {
  const r = task.request;
  switch (r.kind) {
    case "handRaise": {
      const st = state.stage;
      const turn = st.kind === "debate" ? `reply ${st.turn} of at most ${st.maxTurns}` : "";
      const mine = state.talks[ctx.seat] ?? 0;
      const last = state.lastTalk;
      const addressed =
        last?.replyTo === ctx.seat ? ` The last reply was addressed to YOU by #${last.seat}.` : "";
      return `Open discussion (${turn}). You have spoken ${mine} of ${state.config.debate.maxPerPlayer} times today.${addressed} Do you raise your hand to speak next? Raise it only if you have something new and specific to say right now: answer an accusation or question aimed at you, defend an ally, press a suspect with a concrete point. If you would only repeat yourself or others, do not raise it; a quiet table moves on to the speeches.`;
    }
    case "speech": {
      const words = wordsFor(r.maxSeconds);
      if (
        r.speech === "main" &&
        speechesToday(state) === 0 &&
        state.stage.kind === "discussion" &&
        state.stage.round === 1
      ) {
        return `You open the game: the first speech of day 1, and nobody has said anything yet (up to ${r.maxSeconds} seconds ≈ ${words} words). Make it a strong, lively opening in your own character: greet the table briefly, set the tone, propose a concrete plan for the day (for example, ask everyone to name two players they distrust and why, or how the town should handle a Sheriff claim), and say what you will watch for. There are no facts yet, so do not accuse anyone of things they "said" or "did" today. You may nominate (\`nominate\`: seat or null), but on the first speech it is usually better not to. ${NO_INVENTION} ${NOTES_RULE}`;
      }
      if (r.speech === "main") {
        return `It is your turn to speak (main speech, up to ${r.maxSeconds} seconds ≈ ${words} words; choose the length yourself, 20–${words} words). You may nominate one player who is in the game and not nominated yet (\`nominate\`: seat number or null). Mention the nomination in the speech itself. Take a clear public position: whom you accuse, whom you defend, whom you trust and want to vote with, and answer anything said about you. Speakers after you have not spoken yet today. ${NO_INVENTION} ${NOTES_RULE}`;
      }
      if (r.speech === "debate") {
        return `The host gave you the floor in the open discussion. Reply briefly (5–${r.maxSeconds} seconds ≈ 10–${words} words) to something specific: answer an accusation, defend an ally, press a suspect, ask someone a direct question. Set \`replyTo\` to the seat you address (they may answer next). Sound like live talk, not a speech. ${NO_INVENTION} ${NOTES_RULE}`;
      }
      if (r.speech === "defense") {
        return `You are in a tie. Give your defense speech (up to ${r.maxSeconds} seconds ≈ ${words} words): answer the accusations, point at who you think is really black, ask your allies for their votes. ${NOTES_RULE}`;
      }
      return `You are leaving the game. Give your last word (up to ${r.maxSeconds} seconds ≈ ${words} words): leave the table your best reads${ctx.role === "sheriff" ? " and all your checks" : ctx.role === "doctor" ? " and all your heals" : ""}. ${NOTES_RULE}`;
    }
    case "vote":
      return `Vote now. Candidates in order: ${list(ctx.players, r.candidates)}. \`vote\` must be one of: ${r.candidates.join(", ")}. Consider your allies and what they said. ${NOTES_RULE}`;
    case "eliminateAll":
      return `Vote: should all of ${list(ctx.players, r.candidates)} leave the game? \`eliminate\`: true or false. ${NOTES_RULE}`;
    case "chatMessage": {
      const chat = state.chats[r.group];
      const night = chat?.round ?? 0;
      const goal =
        night === 0
          ? "This is the first night: agree on a plan for the day (who might be the Sheriff, whom to push, how to behave, possible counter-claim). Set `target` to null."
          : "Agree on whom to shoot tonight. Set `target` to the seat you propose.";
      return `Write your next message in the private ${r.group} chat (1–3 short chat sentences, like a messenger). ${goal} Set \`ready\` to true when you agree with the plan and are done talking. ${NOTES_RULE}`;
    }
    case "donCheck":
      return `Check one player: are they the Sheriff? \`target\`: a seat in the game other than yours. ${NOTES_RULE}`;
    case "sheriffCheck":
      return `Check one player: red or black? \`target\`: a seat in the game other than yours, preferably not checked yet. ${NOTES_RULE}`;
    case "shot": {
      const alone = livingOfTeam(state, "mafia").length === 1;
      const why = alone
        ? "You are the last mafia member, so there was no night chat: the kill is yours alone."
        : "The night chat did not settle on a target.";
      return `Night: choose whom to shoot. ${why} \`target\`: a living seat that is not mafia. Prefer the player most dangerous to you: a likely or revealed Sheriff, the strongest town voice, whoever is closest to exposing you. ${NOTES_RULE}`;
    }
    case "doctorHeal": {
      const { lastNight, selfUsed } = state.heal;
      const limits = [
        lastNight === null ? null : `not ${playerLabel(ctx.players, lastNight)} (healed last night)`,
        selfUsed ? "not yourself (self-heal already used)" : "yourself allowed once a game",
      ]
        .filter(Boolean)
        .join("; ");
      return `Night: heal one player. If the mafia shot them tonight, they survive. \`target\`: a living seat (${limits}). Think about whom the mafia most wants dead. ${NOTES_RULE}`;
    }
  }
}

export function taskPrompt(
  task: AgentTask,
  state: GameState,
  ctx: AgentContext,
  notes: string | null,
): string {
  return `${situation(state, ctx, notes)}\n\n# Your task\n${instruction(task, state, ctx)}`;
}
