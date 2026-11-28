"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { formatTry } from "@/domain/money";
import { AppError, hashToken, id, newToken, verifyPassword } from "@/services/common";
import { addCartItem, ensureCart, quoteDraft, slotsFor, placeInternetOrder, type CheckoutDraft } from "@/services/storefront";
import { saveReview } from "@/services/fulfillment";

async function cart() {
  const db = await getDb();
  const jar = await cookies();
  const current = await ensureCart(db, jar.get("pet_cart")?.value ?? null);
  if (jar.get("pet_cart")?.value !== current.token) jar.set("pet_cart", current.token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 14 });
  return { db, id: current.id, jar };
}

export async function addToCart(variantId: string) {
  const current = await cart();
  await addCartItem(current.db, current.id, variantId, 1);
  redirect("/sepet");
}

export async function chooseNeighborhood(neighborhoodId: string) {
  const jar = await cookies();
  jar.set("pet_mahalle", neighborhoodId, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  const db = await getDb();
  const info = await slotsFor(db, neighborhoodId, false);
  return { feeLabel: info.feeLabel, travelMinutes: info.travelMinutes };
}

export async function loadSlots(neighborhoodId: string, event: boolean) {
  const db = await getDb();
  const info = await slotsFor(db, neighborhoodId, event);
  return {
    feeLabel: info.feeLabel,
    slots: info.slots.map((slot) => ({ start: slot.start.toISOString(), end: slot.end.toISOString(), label: new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(slot.start) })),
  };
}

export async function placeCheckout(draft: Omit<CheckoutDraft, "expectedTotal">) {
  const db = await getDb();
  const jar = await cookies();
  const withSource = { ...draft, expectedTotal: 0n, instagramCode: draft.instagramCode || jar.get("pet_ig")?.value || null };
  try {
    const quote = await quoteDraft(db, { ...withSource, expectedTotal: 0n });
    const placed = await placeInternetOrder(db, { ...withSource, expectedTotal: quote.totalKurus });
    const cartToken = jar.get("pet_cart")?.value;
    if (cartToken) await db.query("DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE token_hash = $1)", [hashToken(cartToken)]);
    const { paytrConfig } = await import("@/services/payments");
    const config = paytrConfig();
    return { ok: true as const, orderId: placed.orderId, merchantOid: placed.merchantOid, total: formatTry(placed.total), token: placed.trackingToken, simulator: config.simulator, configured: config.configured };
  } catch (error) {
    return { ok: false as const, message: error instanceof AppError ? error.message : "Sipariş tamamlanamadı" };
  }
}

export async function simulatePayment(merchantOid: string) {
  const { simulateSignedNotification } = await import("@/services/payments");
  const db = await getDb();
  await simulateSignedNotification(db, merchantOid, "success");
  const rows = await db.query("SELECT o.tracking_token FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.merchant_oid = $1", [merchantOid]);
  redirect(`/odeme/sonuc?oid=${merchantOid}&t=${rows[0]?.tracking_token ?? ""}`);
}

export async function sendReview(token: string, formData: FormData) {
  const db = await getDb();
  await saveReview(db, token, {
    productStars: Number(formData.get("product")),
    deliveryStars: Number(formData.get("delivery")),
    comment: String(formData.get("comment") || ""),
  });
  redirect(`/takip/${token}`);
}

export async function login(formData: FormData) {
  const db = await getDb();
  const email = String(formData.get("email") || "");
  const password = String(formData.get("password") || "");
  const rows = await db.query("SELECT * FROM users WHERE lower(email) = lower($1) AND active = true", [email]);
  if (!rows[0] || !verifyPassword(password, String(rows[0].password_hash))) redirect("/panel/giris?hata=1");
  const token = newToken();
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 12);
  await db.query("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)", [id(), rows[0].id, hashToken(token), expires.toISOString()]);
  const jar = await cookies();
  jar.set("pet_session", token, { httpOnly: true, sameSite: "lax", path: "/", expires });
  redirect("/panel");
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get("pet_session")?.value;
  if (token) {
    const db = await getDb();
    await db.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  }
  jar.delete("pet_session");
  redirect("/panel/giris");
}
