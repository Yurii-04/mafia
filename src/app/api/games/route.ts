import { createGame, kickAgents } from "@/server/games/service";
import { currentUserId, unauthorized } from "@/server/session";

/** Creates a game for the signed-in user and lets the agents start playing. */
export async function POST() {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const id = await createGame(userId);
  kickAgents(id);
  return Response.json({ id }, { status: 201 });
}
