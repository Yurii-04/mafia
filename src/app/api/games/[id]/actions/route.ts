import * as z from "zod";
import { GameNotFoundError, submitHumanAction } from "@/server/games/service";
import { currentUserId, notFound, unauthorized } from "@/server/session";

const seat = z.number().int().min(1).max(20);
const target = seat.nullable();

const ActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("speech"),
    text: z.string().max(4000),
    nominate: target.optional(),
    replyTo: target.optional(),
  }),
  z.object({ kind: z.literal("vote"), target }),
  z.object({ kind: z.literal("handRaise"), raise: z.boolean() }),
  z.object({ kind: z.literal("eliminateAll"), eliminate: z.boolean() }),
  z.object({ kind: z.literal("chatMessage"), text: z.string().max(4000), target, ready: z.boolean() }),
  z.object({ kind: z.literal("shot"), target }),
  z.object({ kind: z.literal("donCheck"), target }),
  z.object({ kind: z.literal("sheriffCheck"), target }),
  z.object({ kind: z.literal("doctorHeal"), target }),
]);

/** The signed-in player answers the request addressed to their seat. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const { id } = await ctx.params;

  const parsed = ActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid action" }, { status: 400 });

  try {
    const error = await submitHumanAction(id, userId, parsed.data);
    return error ? Response.json({ error }, { status: 409 }) : Response.json({ ok: true });
  } catch (error) {
    if (error instanceof GameNotFoundError) return notFound();
    throw error;
  }
}
