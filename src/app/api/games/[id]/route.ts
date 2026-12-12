import type { NextRequest } from "next/server";
import { getSnapshot } from "@/server/games/service";
import { currentUserId, notFound, unauthorized } from "@/server/session";

const UUID = /^[0-9a-f-]{36}$/i;

/** What the signed-in player sees: their view of the table and events after `?after=<seq>`. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  if (!UUID.test(id)) return notFound();
  const after = Number(request.nextUrl.searchParams.get("after") ?? 0) || 0;
  const snapshot = await getSnapshot(id, userId, after);
  return snapshot ? Response.json(snapshot) : notFound();
}
