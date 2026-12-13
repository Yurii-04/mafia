import { create } from "zustand";

/**
 * The player's own notes for one game: reads on others, a draft of the next speech. Kept only in
 * this browser (localStorage), never sent to the server or seen by the agents.
 */
interface NotesState {
  gameId: string | null;
  text: string;
  load(gameId: string): void;
  setText(text: string): void;
}

/** Long enough for several speeches; the speech itself is capped separately. */
export const MAX_NOTES_LENGTH = 10_000;

const key = (gameId: string) => `mafia:notes:${gameId}`;

export const useNotes = create<NotesState>((set, get) => ({
  gameId: null,
  text: "",
  load(gameId) {
    if (get().gameId === gameId) return;
    set({ gameId, text: localStorage.getItem(key(gameId)) ?? "" });
  },
  setText(text) {
    const { gameId } = get();
    const value = text.slice(0, MAX_NOTES_LENGTH);
    if (gameId) {
      if (value) localStorage.setItem(key(gameId), value);
      else localStorage.removeItem(key(gameId));
    }
    set({ text: value });
  },
}));
