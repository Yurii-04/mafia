"use client";

import { Loading03Icon, Mic01Icon, MicOff01Icon, Note01Icon, SentIcon } from "@hugeicons/core-free-icons";
import { motion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { MicRecorder } from "@/client/audio/recorder";
import { useNotes } from "@/client/game/notes";
import { selectMyRequest, useGame } from "@/client/game/store";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { type ActionRequest, MAX_TEXT_LENGTH, type PlayerAction, type Seat } from "@/core";
import { nominationIn } from "@/lib/nomination";

/** What the player is asked to do now. Shown only once playback has caught up. */
export function ActionPanel() {
  const request = useGame(selectMyRequest);
  if (!request) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      className="mx-auto w-full max-w-3xl rounded-2xl bg-meet-surface p-4 shadow-2xl"
    >
      <RequestForm key={JSON.stringify(request)} request={request} />
    </motion.div>
  );
}

function RequestForm({ request }: { request: ActionRequest }) {
  switch (request.kind) {
    case "speech":
      return <SpeechForm request={request} />;
    case "vote":
      return <VoteForm candidates={request.candidates} />;
    case "handRaise":
      return <HandRaiseForm />;
    case "eliminateAll":
      return <EliminateAllForm candidates={request.candidates} />;
    case "chatMessage":
      return <ChatForm />;
    case "shot":
    case "doctorHeal":
    case "donCheck":
    case "sheriffCheck":
      return <TargetForm kind={request.kind} />;
  }
}

function useSubmit() {
  const gameId = useGame((s) => s.gameId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(action: PlayerAction) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/games/${gameId}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? `HTTP ${res.status}`);
      setBusy(false);
      return;
    }
    useGame.getState().setPick(null);
  }
  return { submit, busy, error };
}

/** Lets the player choose a tile on the table; returns the current choice. */
function useTablePick(allowed: Seat[], enabled = true, initial: Seat | null = null): Seat | null {
  const setPick = useGame((s) => s.setPick);
  const selected = useGame((s) => s.pick?.selected ?? null);
  const key = allowed.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `allowed`
  useEffect(() => {
    if (!enabled) return;
    setPick(allowed, initial !== null && allowed.includes(initial) ? initial : null);
    return () => setPick(null);
  }, [key, enabled, setPick]);
  return selected;
}

function SeatChips({
  seats,
  selected,
  noneLabel,
}: {
  seats: Seat[];
  selected: Seat | null;
  noneLabel?: string;
}) {
  const choose = useGame((s) => s.choose);
  const players = useGame((s) => s.players);
  const name = (seat: Seat) => players.find((p) => p.seat === seat)?.name ?? "";
  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-sm transition ${active ? "bg-meet-accent text-meet-bg" : "bg-white/10 hover:bg-white/15"}`;
  return (
    <div className="flex flex-wrap gap-2">
      {noneLabel && (
        <button type="button" className={chip(selected === null)} onClick={() => choose(null)}>
          {noneLabel}
        </button>
      )}
      {seats.map((seat) => (
        <button key={seat} type="button" className={chip(selected === seat)} onClick={() => choose(seat)}>
          {seat}. {name(seat)}
        </button>
      ))}
    </div>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-3 font-medium">{children}</h2>;
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? <p className="mt-2 text-sm text-meet-danger">{error}</p> : null;
}

// ---------------------------------------------------------------------------

function SpeechForm({ request }: { request: Extract<ActionRequest, { kind: "speech" }> }) {
  const t = useTranslations("actions");
  const view = useGame((s) => s.view);
  const you = useGame((s) => s.you);
  const { submit, busy, error } = useSubmit();
  const [text, setText] = useState("");
  const [micError, setMicError] = useState<string | null>(null);
  const debate = request.speech === "debate";
  const living = view?.living ?? [];
  const nominees = view?.nominees ?? [];
  // Never offer yourself: your own tile is the big one in the spotlight and easy to hit by accident.
  const others = living.filter((s) => s !== you);
  const pickable = request.canNominate ? others.filter((s) => !nominees.includes(s)) : debate ? others : [];
  const picked = useTablePick(pickable, pickable.length > 0);
  const choose = useGame((s) => s.choose);
  // Generous: people type slower than they talk, and long speeches get read anyway.
  const maxChars = Math.min(MAX_TEXT_LENGTH, request.maxSeconds * 80);
  const notes = useNotes((s) => s.text.trim());
  // The notes go in as they are, after anything already typed; the notepad keeps them.
  const insertNotes = () =>
    setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${notes}` : notes).slice(0, maxChars));

  // "Виставляю п'ятого" in the text picks seat 5, unless a seat was picked by hand.
  const mentioned = request.canNominate ? nominationIn(text) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the mentioned seat changes
  useEffect(() => {
    if (mentioned !== null && picked === null && pickable.includes(mentioned)) choose(mentioned);
  }, [mentioned]);

  const title = {
    main: t("mainSpeech"),
    debate: t("debate"),
    defense: t("defense"),
    lastWord: t("lastWord"),
  }[request.speech];

  return (
    <div>
      <Title>
        {title} · {request.maxSeconds} с
      </Title>
      <div className="relative">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, maxChars))}
          placeholder={t("placeholder")}
          rows={debate ? 2 : 4}
          className="w-full resize-none rounded-xl border border-white/15 bg-black/20 p-3 pr-14 outline-none focus:border-meet-accent"
        />
        <Dictation
          onText={(chunk) => {
            setMicError(null);
            setText((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${chunk}`.slice(0, maxChars));
          }}
          onError={setMicError}
        />
      </div>
      {pickable.length > 0 && (
        <div className="mt-3 space-y-2">
          <div className="text-sm text-meet-text-muted">
            {request.canNominate ? t("nominate") : t("replyTo")} · {t("pickOnTable")}
          </div>
          <SeatChips
            seats={pickable}
            selected={picked}
            noneLabel={request.canNominate ? t("noNomination") : t("nobody")}
          />
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        {notes && (
          <Button variant="ghost" disabled={busy} onClick={insertNotes} className="mr-auto">
            <Icon icon={Note01Icon} size={18} />
            {t("insertNotes")}
          </Button>
        )}
        {debate && (
          <Button variant="secondary" disabled={busy} onClick={() => submit({ kind: "speech", text: "" })}>
            {t("pass")}
          </Button>
        )}
        <Button
          disabled={busy || (debate && !text.trim())}
          onClick={() =>
            submit({
              kind: "speech",
              text: text.trim(),
              ...(request.canNominate ? { nominate: picked } : {}),
              ...(debate ? { replyTo: picked } : {}),
            })
          }
        >
          <Icon icon={SentIcon} size={18} />
          {request.canNominate && picked !== null ? t("sayAndNominate", { seat: picked }) : t("say")}
        </Button>
      </div>
      <ErrorLine error={error ?? micError} />
    </div>
  );
}

/** Seconds before "not now" is sent for you, so the table does not wait. */
const HAND_SECONDS = 10;

function HandRaiseForm() {
  const t = useTranslations("actions");
  const { submit, busy, error } = useSubmit();
  const [left, setLeft] = useState(HAND_SECONDS);
  const sent = useRef(false);
  const send = (raise: boolean) => {
    if (sent.current) return;
    sent.current = true;
    void submit({ kind: "handRaise", raise });
  };
  useEffect(() => {
    const timer = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(timer);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fires once when time is up
  useEffect(() => {
    if (left <= 0) send(false);
  }, [left]);

  return (
    <div>
      <Title>{t("handRaise")}</Title>
      <div className="mb-4 h-1 overflow-hidden rounded-full bg-white/10">
        <motion.div
          className="h-full bg-meet-accent"
          initial={{ width: "100%" }}
          animate={{ width: "0%" }}
          transition={{ duration: HAND_SECONDS, ease: "linear" }}
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => send(false)}>
          {t("noRaise")} · {Math.max(0, left)}
        </Button>
        <Button disabled={busy} onClick={() => send(true)}>
          ✋ {t("raise")}
        </Button>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

function VoteForm({ candidates }: { candidates: Seat[] }) {
  const t = useTranslations("actions");
  const { submit, busy, error } = useSubmit();
  const picked = useTablePick(candidates);
  return (
    <div>
      <Title>{t("vote")}</Title>
      <SeatChips seats={candidates} selected={picked} />
      <div className="mt-4 flex justify-end">
        <Button disabled={busy || picked === null} onClick={() => submit({ kind: "vote", target: picked })}>
          {t("voteButton")}
        </Button>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

function EliminateAllForm({ candidates }: { candidates: Seat[] }) {
  const t = useTranslations("actions");
  const { submit, busy, error } = useSubmit();
  return (
    <div>
      <Title>{t("eliminateAll", { list: candidates.map((s) => `№${s}`).join(", ") })}</Title>
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => submit({ kind: "eliminateAll", eliminate: false })}
        >
          {t("no")}
        </Button>
        <Button
          variant="danger"
          disabled={busy}
          onClick={() => submit({ kind: "eliminateAll", eliminate: true })}
        >
          {t("yes")}
        </Button>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

function TargetForm({ kind }: { kind: "shot" | "doctorHeal" | "donCheck" | "sheriffCheck" }) {
  const t = useTranslations("actions");
  const view = useGame((s) => s.view);
  const you = useGame((s) => s.you);
  const { submit, busy, error } = useSubmit();
  const teamTarget = useGame((s) => s.table.teamTarget);
  const living = view?.living ?? [];
  const heal = view?.heal;
  // The Doctor may pick themself (once a game) but not last night's patient.
  const seats =
    kind === "doctorHeal"
      ? living.filter((s) => s !== heal?.lastNight && !(s === you && heal?.selfUsed))
      : living.filter((s) => s !== you);
  const picked = useTablePick(seats, true, kind === "shot" ? teamTarget : null);
  const title = {
    shot: t("shot"),
    doctorHeal: t("doctorHeal"),
    donCheck: t("donCheck"),
    sheriffCheck: t("sheriffCheck"),
  }[kind];
  const skip = kind === "shot" ? t("noShot") : kind === "doctorHeal" ? t("skipHeal") : t("skipCheck");
  return (
    <div>
      <Title>{title}</Title>
      <SeatChips seats={seats} selected={picked} />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => submit({ kind, target: null })}>
          {skip}
        </Button>
        <Button
          variant={kind === "shot" ? "danger" : "primary"}
          disabled={busy || picked === null}
          onClick={() => submit({ kind, target: picked })}
        >
          {t("send")}
        </Button>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

function ChatForm() {
  const t = useTranslations("actions");
  const view = useGame((s) => s.view);
  const { submit, busy, error } = useSubmit();
  const [text, setText] = useState("");
  const [ready, setReady] = useState(false);
  const you = useGame((s) => s.you);
  const team = useGame((s) => s.table.team);
  // Night 0 is for planning only: no target to pick.
  const firstNight = useGame((s) => s.table.stage?.kind === "teamChat" && s.table.stage.round === 0);
  const seats = firstNight ? [] : (view?.living ?? []).filter((s) => s !== you && !team.includes(s));
  const picked = useTablePick(seats, seats.length > 0);
  return (
    <div>
      <Title>{t("teamChat")}</Title>
      {firstNight && <div className="mb-2 text-sm text-meet-text-muted">{t("chatFirstNight")}</div>}
      <input
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 2000))}
        placeholder={t("chatPlaceholder")}
        className="h-11 w-full rounded-xl border border-white/15 bg-black/20 px-3 outline-none focus:border-meet-accent"
      />
      {!firstNight && (
        <>
          <div className="mt-3 text-sm text-meet-text-muted">
            {t("target")} · {t("pickOnTable")}
          </div>
          <div className="mt-2">
            <SeatChips seats={seats} selected={picked} noneLabel={t("noTarget")} />
          </div>
        </>
      )}
      <div className="mt-4 flex items-center justify-end gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={ready}
            onChange={(e) => setReady(e.target.checked)}
            className="size-4 accent-meet-accent"
          />
          {t("ready")}
        </label>
        <Button
          disabled={busy || (!text.trim() && picked === null)}
          onClick={() => submit({ kind: "chatMessage", text: text.trim(), target: picked, ready })}
        >
          {t("send")}
        </Button>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

// ---------------------------------------------------------------------------

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const SPEECH_LANGUAGES: Record<string, string> = { uk: "uk-UA", ru: "ru-RU", en: "en-US" };

interface DictationProps {
  onText(text: string): void;
  onError(message: string | null): void;
}

/** Dictation into the speech box: the server's speech-to-text engine if there is one, else the browser's. */
function Dictation(props: DictationProps) {
  const stt = useGame((s) => s.stt);
  return stt ? <ServerDictation {...props} /> : <BrowserDictation onText={props.onText} />;
}

function MicButton({
  state,
  title,
  onClick,
}: {
  state: "idle" | "recording" | "busy";
  title: string;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={state === "busy"}
      onClick={onClick}
      className={`absolute right-2 top-2 grid size-10 place-items-center rounded-full ${
        state === "recording" ? "animate-pulse bg-meet-danger text-white" : "bg-white/10 hover:bg-white/15"
      }`}
    >
      <Icon
        icon={state === "recording" ? MicOff01Icon : state === "busy" ? Loading03Icon : Mic01Icon}
        size={20}
        className={state === "busy" ? "animate-spin" : undefined}
      />
    </button>
  );
}

/** Records the whole speech, then the server transcribes it (Whisper): far better than the browser's. */
function ServerDictation({ onText, onError }: DictationProps) {
  const t = useTranslations("actions");
  const gameId = useGame((s) => s.gameId);
  const [state, setState] = useState<"idle" | "recording" | "busy">("idle");
  const mic = useRef<MicRecorder | null>(null);

  useEffect(() => () => mic.current?.cancel(), []);

  const start = async () => {
    onError(null);
    try {
      mic.current = await MicRecorder.start();
      setState("recording");
    } catch {
      onError(t("micDenied"));
    }
  };

  const finish = async () => {
    const recorder = mic.current;
    mic.current = null;
    if (!recorder || !gameId) return;
    setState("busy");
    try {
      const form = new FormData();
      form.set("audio", await recorder.stop(), "speech.wav");
      const res = await fetch(`/api/games/${gameId}/transcribe`, { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (!res.ok || typeof body?.text !== "string") {
        onError(body?.error === "offline" ? t("sttOffline") : t("sttFailed"));
      } else if (body.text) {
        onText(body.text);
      } else {
        onError(t("sttEmpty"));
      }
    } catch {
      onError(t("sttFailed"));
    } finally {
      setState("idle");
    }
  };

  return (
    <MicButton
      state={state}
      title={state === "recording" ? t("stopDictation") : state === "busy" ? t("transcribing") : t("dictate")}
      onClick={() => void (state === "recording" ? finish() : start())}
    />
  );
}

/** Browser speech recognition in the game's language. Hidden where the browser has none. */
function BrowserDictation({ onText }: Pick<DictationProps, "onText">) {
  const t = useTranslations("actions");
  const speechLanguage = SPEECH_LANGUAGES[useLocale()] ?? "uk-UA";
  const [on, setOn] = useState(false);
  const [supported, setSupported] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => {
    const w = window as unknown as Record<string, (new () => Recognition) | undefined>;
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    setSupported(true);
    const r = new Ctor();
    r.lang = speechLanguage;
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        if (result?.isFinal) onTextRef.current(result[0].transcript.trim());
      }
    };
    r.onend = () => setOn(false);
    rec.current = r;
    return () => r.stop();
  }, [speechLanguage]);

  if (!supported) return null;
  return (
    <MicButton
      state={on ? "recording" : "idle"}
      title={on ? t("stopDictation") : t("dictate")}
      onClick={() => {
        if (on) rec.current?.stop();
        else rec.current?.start();
        setOn(!on);
      }}
    />
  );
}
