import { headers } from "next/headers";
import { auth } from "./auth";

/** The signed-in user's id, or null. */
export async function currentUserId(): Promise<string | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
}

export const unauthorized = () => Response.json({ error: "Sign in first" }, { status: 401 });
export const notFound = () => Response.json({ error: "Game not found" }, { status: 404 });
