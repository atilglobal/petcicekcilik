import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { releaseExpiredReservations, remindTomorrow, reserveDuePerishables } from "@/services/maintenance";
import { dispatchQueued } from "@/services/notify";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || header !== `Bearer ${secret}`) return new NextResponse("Yetkisiz", { status: 401 });
  const db = await getDb();
  await releaseExpiredReservations(db);
  await reserveDuePerishables(db);
  await remindTomorrow(db);
  await dispatchQueued(db);
  return NextResponse.json({ ok: true });
}
