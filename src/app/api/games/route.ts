import * as z from "zod";
import { ROLE_IDS } from "@/core";
import { warmAvatar } from "@/server/avatar";
import { createGame, kickAgents } from "@/server/games/service";
import { currentUserId, unauthorized } from "@/server/session";

const Body = z.object({ role: z.enum(ROLE_IDS).optional() }).catch({});

/** Creates a game for the signed-in user (optionally with the role they picked) and starts the agents. */
export async function POST(request: Request) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const { role } = Body.parse(await request.json().catch(() => ({})));
  const id = await createGame(userId, role);
  kickAgents(id);
  warmAvatar(); // a face container starts while the player is on the join screen
  return Response.json({ id }, { status: 201 });
}
