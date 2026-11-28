"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { toKurus } from "@/domain/money";
import { AppError, id, requireCan } from "@/services/common";
import { requireUser } from "@/app/session";
import { addComponent, attachInvoice, consumeComponent, createCounterSale, markDelivery, markMaterialsReady, reportUnreachable, setCourierCost, updateComponent } from "@/services/fulfillment";
import { purchaseMaterial, wasteMaterial } from "@/services/stock";
import { requestRefund } from "@/services/payments";
import { closeMonth, giveAdvance, payPartner, recordOperatingExpense, settlePaytr, transferBudget } from "@/services/finance";
import { payCommissions } from "@/services/commission";

function bubble(error: unknown): string {
  if (typeof error === "object" && error && "digest" in error) throw error;
  return error instanceof AppError ? error.message : "İşlem tamamlanamadı";
}

export async function consumeAction(componentId: string, orderId: string) {
  const user = await requireUser();
  const db = await getDb();
  try { await consumeComponent(db, user, componentId); }
  catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}

export async function readyAction(orderId: string) {
  const user = await requireUser();
  try { await markMaterialsReady(await getDb(), user, orderId); }
  catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}

export async function deliveryAction(formData: FormData) {
  const user = await requireUser();
  const orderId = String(formData.get("orderId"));
  try {
    await markDelivery(await getDb(), user, {
      orderId,
      step: String(formData.get("step")) as "courier_called" | "picked_up" | "delivered" | "shipped",
      cargoCompany: String(formData.get("company") || ""),
      cargoTracking: String(formData.get("tracking") || ""),
    });
  } catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}

export async function courierCostAction(formData: FormData) {
  const user = await requireUser();
  const orderId = String(formData.get("orderId"));
  try {
    await setCourierCost(await getDb(), user, { orderId, amountKurus: toKurus(String(formData.get("amount"))), source: formData.get("source") === "bank" ? "bank" : "cash" });
  } catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}

export async function componentAction(formData: FormData) {
  const user = await requireUser();
  const orderId = String(formData.get("orderId"));
  const db = await getDb();
  try {
    if (formData.get("mode") === "add") await addComponent(db, user, { orderId, materialId: String(formData.get("materialId")), qty: String(formData.get("qty")) });
    else await updateComponent(db, user, { componentId: String(formData.get("componentId")), actualQty: String(formData.get("qty") || "") || undefined, remove: formData.get("mode") === "remove" });
  } catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}

export async function serviceMarkAction(formData: FormData) {
  const user = await requireUser();
  requireCan(user, "orders.operate");
  const orderId = String(formData.get("orderId"));
  const db = await getDb();
  await db.query("UPDATE order_services SET printed = $2, enveloped = $3 WHERE id = $1", [formData.get("serviceId"), formData.get("printed") === "on", formData.get("enveloped") === "on"]);
  redirect(`/panel/siparis/${orderId}`);
}

export async function unreachableAction(orderId: string) {
  const user = await requireUser();
  try { await reportUnreachable(await getDb(), user, orderId); }
  catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}

export async function refundAction(formData: FormData) {
  const user = await requireUser();
  const orderId = String(formData.get("orderId"));
  try { await requestRefund(await getDb(), user, { orderId, amountKurus: toKurus(String(formData.get("amount"))), reason: String(formData.get("reason") || "") }); }
  catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}

export async function counterSaleAction(formData: FormData) {
  const user = await requireUser();
  const db = await getDb();
  const materials = await db.query("SELECT id FROM materials WHERE active = true");
  const picked = materials.filter((row) => formData.get(`m-${row.id}`)).map((row) => ({ materialId: String(row.id), qty: String(formData.get(`q-${row.id}`)) }));
  try {
    const sale = await createCounterSale(db, user, {
      channel: formData.get("channel") === "instagram_dm" ? "instagram_dm" : "shop",
      method: (String(formData.get("method")) as "cash" | "pos" | "bank") || "cash",
      senderName: String(formData.get("name") || "Tezgah"),
      senderPhone: String(formData.get("phone") || ""),
      components: picked,
      laborKurus: toKurus(String(formData.get("labor") || "0")),
      finalKurus: toKurus(String(formData.get("final"))),
      deliveredNow: false,
    });
    redirect(`/panel/siparis/${sale.orderId}`);
  } catch (error) {
    redirect(`/panel/satis?hata=${encodeURIComponent(bubble(error))}`);
  }
}

export async function purchaseAction(formData: FormData) {
  const user = await requireUser();
  try { await purchaseMaterial(await getDb(), user, { materialId: String(formData.get("materialId")), qty: String(formData.get("qty")), unitCostTry: String(formData.get("cost")) }); }
  catch (error) { redirect(`/panel/malzeme?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/malzeme");
}

export async function wasteAction(formData: FormData) {
  const user = await requireUser();
  try { await wasteMaterial(await getDb(), user, { materialId: String(formData.get("materialId")), qty: String(formData.get("qty")), reason: String(formData.get("reason") || "") }); }
  catch (error) { redirect(`/panel/malzeme?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/malzeme");
}

export async function expenseAction(formData: FormData) {
  const user = await requireUser();
  try {
    await recordOperatingExpense(await getDb(), user, {
      kind: String(formData.get("kind")) as "rent" | "salary" | "general" | "supplier_payment",
      amountKurus: toKurus(String(formData.get("amount"))),
      source: formData.get("source") === "bank" ? "bank" : "cash",
      note: String(formData.get("note") || ""),
      occurredOn: String(formData.get("date") || new Date().toISOString().slice(0, 10)),
    });
  } catch (error) { redirect(`/panel/finans?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/finans");
}

export async function closeAction(formData: FormData) {
  const user = await requireUser();
  try { await closeMonth(await getDb(), user, Number(formData.get("year")), Number(formData.get("month"))); }
  catch (error) { redirect(`/panel/finans?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/finans");
}

export async function advanceAction(formData: FormData) {
  const user = await requireUser();
  try {
    await giveAdvance(await getDb(), user, {
      partner: Number(formData.get("partner")) === 2 ? 2 : 1,
      amountKurus: toKurus(String(formData.get("amount"))),
      source: formData.get("source") === "bank" ? "bank" : "cash",
      budget: formData.get("budget") === "reserve" ? "reserve" : "daily",
      note: String(formData.get("note") || "Ortak avansı"),
    });
  } catch (error) { redirect(`/panel/finans?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/finans");
}

export async function partnerPayAction(formData: FormData) {
  const user = await requireUser();
  try {
    await payPartner(await getDb(), user, {
      partner: Number(formData.get("partner")) === 2 ? 2 : 1,
      amountKurus: toKurus(String(formData.get("amount"))),
      source: formData.get("source") === "bank" ? "bank" : "cash",
      note: String(formData.get("note") || "Kâr payı"),
    });
  } catch (error) { redirect(`/panel/finans?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/finans");
}

export async function budgetAction(formData: FormData) {
  const user = await requireUser();
  try { await transferBudget(await getDb(), user, { from: formData.get("from") === "reserve" ? "reserve" : "daily", amountKurus: toKurus(String(formData.get("amount"))), note: String(formData.get("note") || "Bütçe aktarımı") }); }
  catch (error) { redirect(`/panel/finans?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/finans");
}

export async function settleAction(formData: FormData) {
  const user = await requireUser();
  try { await settlePaytr(await getDb(), user, toKurus(String(formData.get("amount"))), String(formData.get("note") || "PayTR banka aktarımı")); }
  catch (error) { redirect(`/panel/finans?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/finans");
}

export async function commissionPayAction(formData: FormData) {
  const user = await requireUser();
  requireCan(user, "commission.pay");
  const ids = formData.getAll("commission").map(String);
  try {
    await payCommissions(await getDb(), user.id, { commissionIds: ids, source: formData.get("source") === "bank" ? "bank" : "cash", paidOn: String(formData.get("date")), note: String(formData.get("note") || "Medyacı ödemesi") });
  } catch (error) { redirect(`/panel/finans?hata=${encodeURIComponent(bubble(error))}`); }
  redirect("/panel/finans");
}

export async function slideAction(formData: FormData) {
  const user = await requireUser();
  requireCan(user, "catalog.manage");
  const db = await getDb();
  await db.query("INSERT INTO slides (id, image_path, title, description, button_text, href, button2_text, button2_href, sort, published) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [
    id(), String(formData.get("image") || ""), String(formData.get("title")), String(formData.get("description") || ""), String(formData.get("button")), String(formData.get("href")), String(formData.get("button2") || ""), String(formData.get("href2") || ""), Number(formData.get("sort") || 0), formData.get("published") === "on",
  ]);
  redirect("/panel/vitrin");
}

export async function galleryAction(formData: FormData) {
  const user = await requireUser();
  requireCan(user, "catalog.manage");
  await (await getDb()).query("INSERT INTO gallery_items (id, category, image_path, caption, sort, published) VALUES ($1,$2,$3,$4,$5,$6)", [
    id(), String(formData.get("category")), String(formData.get("image")), String(formData.get("caption")), Number(formData.get("sort") || 0), formData.get("published") === "on",
  ]);
  redirect("/panel/vitrin");
}

export async function settingsAction(formData: FormData) {
  const user = await requireUser();
  requireCan(user, "catalog.manage");
  await (await getDb()).query(
    `UPDATE settings SET phone=$1, whatsapp=$2, email=$3, address=$4, team_notify_phone=$5, own_couriers_enabled=$6, meta_whatsapp_enabled=$7, updated_at=now() WHERE id=1`,
    [formData.get("phone"), formData.get("whatsapp"), formData.get("email"), formData.get("address"), formData.get("team"), formData.get("couriers") === "on", formData.get("meta") === "on"],
  );
  redirect("/panel/ayarlar");
}

export async function neighborhoodAction(formData: FormData) {
  const user = await requireUser();
  requireCan(user, "catalog.manage");
  await (await getDb()).query("UPDATE neighborhoods SET fee_kurus=$2, travel_minutes=$3 WHERE id=$1", [formData.get("id"), toKurus(String(formData.get("fee"))).toString(), Number(formData.get("travel"))]);
  redirect("/panel/ayarlar");
}

export async function invoiceUploadAction(formData: FormData) {
  const user = await requireUser();
  const orderId = String(formData.get("orderId"));
  const file = formData.get("file");
  try {
    if (!(file instanceof File) || file.type !== "application/pdf" || file.size > 8 * 1024 * 1024) throw new AppError("PDF gerekli");
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.subarray(0, 4).toString() !== "%PDF") throw new AppError("PDF içeriği doğrulanamadı");
    const { mkdir, writeFile } = await import("fs/promises");
    const { join } = await import("path");
    const fileId = id();
    await mkdir(join(process.cwd(), ".data", "private", "invoice"), { recursive: true });
    await writeFile(join(process.cwd(), ".data", "private", "invoice", `${fileId}.pdf`), bytes);
    const db = await getDb();
    await db.query("INSERT INTO stored_files (id, storage, path, mime, size_bytes, order_id, purpose) VALUES ($1,'local',$2,'application/pdf',$3,$4,'invoice')", [fileId, join("invoice", `${fileId}.pdf`), bytes.length, orderId]);
    await attachInvoice(db, user, orderId, fileId);
  } catch (error) { redirect(`/panel/siparis/${orderId}?hata=${encodeURIComponent(bubble(error))}`); }
  redirect(`/panel/siparis/${orderId}`);
}
