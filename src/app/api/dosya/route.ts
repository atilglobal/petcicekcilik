import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { hashToken, id } from "@/services/common";

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export async function POST(request: Request) {
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ message: "Dosya yok" }, { status: 400 });
  if (!TYPES[file.type] || file.size > 8 * 1024 * 1024) return NextResponse.json({ message: "Dosya türü veya boyutu uygun değil" }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const webp = bytes.toString("ascii", 0, 4) === "RIFF";
  if ((file.type === "image/jpeg" && !jpeg) || (file.type === "image/png" && !png) || (file.type === "image/webp" && !webp)) {
    return NextResponse.json({ message: "Dosya içeriği türle uyuşmuyor" }, { status: 400 });
  }
  const jar = await cookies();
  const cart = jar.get("pet_cart")?.value;
  if (!cart) return NextResponse.json({ message: "Sepet bulunamadı" }, { status: 400 });
  const fileId = id();
  const relative = join("customer", `${fileId}.${TYPES[file.type]}`);
  const folder = join(process.cwd(), ".data", "private", "customer");
  await mkdir(folder, { recursive: true });
  await writeFile(join(process.cwd(), ".data", "private", relative), bytes);
  const db = await getDb();
  await db.query(
    "INSERT INTO stored_files (id, storage, path, mime, size_bytes, purpose, owner_token_hash) VALUES ($1,'local',$2,$3,$4,'customer_photo',$5)",
    [fileId, relative, file.type, bytes.length, hashToken(cart)],
  );
  return NextResponse.json({ id: fileId });
}
