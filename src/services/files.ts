import { createHash } from "crypto";
import type { Db, Row } from "@/db/client";
import { AppError, hashToken, type SessionUser } from "@/services/common";

export async function assertFileAccess(db: Db, file: Row, user: SessionUser | null, trackingToken: string | null) {
  if (!file.order_id) {
    if (trackingToken && file.owner_token_hash && file.owner_token_hash === hashToken(trackingToken)) return;
    throw new AppError("Dosyaya erişilemez", "forbidden");
  }
  if (trackingToken) {
    const orders = await db.query("SELECT id FROM orders WHERE id = $1 AND tracking_token = $2", [file.order_id, trackingToken]);
    if (orders.length && file.purpose === "invoice") return;
    throw new AppError("Dosyaya erişilemez", "forbidden");
  }
  if (!user?.active) throw new AppError("Dosyaya erişilemez", "forbidden");
  if (user.role === "media") throw new AppError("Dosyaya erişilemez", "forbidden");
  if (user.role === "courier") {
    if (file.purpose !== "delivery_photo") throw new AppError("Dosyaya erişilemez", "forbidden");
    const assigned = await db.query("SELECT id FROM courier_assignments WHERE order_id = $1 AND courier_id = $2", [file.order_id, user.id]);
    if (!assigned.length) throw new AppError("Dosyaya erişilemez", "forbidden");
    return;
  }
  if (user.role === "super_admin" || user.role === "partner" || user.role === "staff") return;
  throw new AppError("Dosyaya erişilemez", "forbidden");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
