import { readFile } from "fs/promises";
import { join } from "path";
import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { assertFileAccess } from "@/services/files";
import { currentUser } from "@/app/session";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = await getDb();
  const rows = await db.query("SELECT * FROM stored_files WHERE id = $1", [id]);
  if (!rows[0]) return new NextResponse("Yok", { status: 404 });
  const url = new URL(request.url);
  const token = url.searchParams.get("t");
  const user = await currentUser();
  try {
    await assertFileAccess(db, rows[0], user, token);
  } catch {
    return new NextResponse("Erişim yok", { status: 403 });
  }
  if (rows[0].storage !== "local") return new NextResponse("Dosya özel depoda", { status: 404 });
  const bytes = await readFile(join(process.cwd(), ".data", "private", String(rows[0].path)));
  return new NextResponse(bytes, { headers: { "Content-Type": String(rows[0].mime), "Cache-Control": "private, no-store" } });
}
