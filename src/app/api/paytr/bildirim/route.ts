import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { applyPaytrNotification } from "@/services/payments";

export async function POST(request: Request) {
  const form = await request.formData();
  const merchantOid = String(form.get("merchant_oid") || "");
  const status = String(form.get("status") || "");
  const totalAmount = String(form.get("total_amount") || "");
  const hash = String(form.get("hash") || "");
  try {
    const db = await getDb();
    await applyPaytrNotification(db, { merchantOid, status, totalAmount, hash });
    return new NextResponse("OK", { headers: { "Content-Type": "text/plain" } });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return new NextResponse("ERR", { status: 400, headers: { "Content-Type": "text/plain" } });
  }
}
