import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Room } from "@/components/game/room";
import { auth } from "@/server/auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return (
    <main className="h-full">
      <Room gameId={id} />
    </main>
  );
}
