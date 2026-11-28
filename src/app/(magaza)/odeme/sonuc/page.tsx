import { getDb } from "@/db/client";
import { formatTry, bi } from "@/domain/money";
import { headers } from "next/headers";
import { iframeToken } from "@/domain/paytr";
import { paytrConfig } from "@/services/payments";
import { simulatePayment } from "@/app/magaza/actions";

export default async function PaymentResultPage({ searchParams }: { searchParams: Promise<{ oid?: string; t?: string }> }) {
  const { oid = "", t = "" } = await searchParams;
  const db = await getDb();
  const rows = oid ? await db.query("SELECT p.status, p.amount_kurus, o.public_no, o.payment_status, o.review_required FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.merchant_oid = $1", [oid]) : [];
  const payment = rows[0];
  const config = paytrConfig();
  const paid = payment?.status === "paid";
  return (
    <div className="shell py-10">
      <h1 className="text-5xl">{paid ? "Ödeme bildirimi alındı" : "Ödeme bekleniyor"}</h1>
      {payment ? <p className="mt-3">Sipariş {String(payment.public_no)} · {formatTry(bi(payment.amount_kurus))} · ödeme durumu {String(payment.payment_status)}</p> : <p>İşlem bulunamadı.</p>}
      {payment?.review_required ? <p>Ödeme kaydedildi. Stok veya teslimat yeniden doğrulanamadı; sipariş ekip incelemesinde.</p> : null}
      {!paid && config.simulator ? (
        <form className="mt-6" action={simulatePayment.bind(null, oid)}>
          <p className="mb-3 text-sm">Bu ortam PayTR üretim hesabı değildir. Aşağıdaki düğme, imzalı test bildirimi üretir. Tarayıcı dönüşü ödemeyi kesinleştirmez.</p>
          <button className="btn" type="submit">İmzalı PayTR test bildirimi gönder</button>
        </form>
      ) : null}
      {!paid && !config.configured ? <p className="mt-4">PayTR anahtarları tanımlı değil. Ödeme başarılı gösterilmez.</p> : null}
      {!paid && config.configured && !config.simulator ? <PayFrame oid={oid} /> : null}
      {t ? <a className="btn light mt-6" href={`/takip/${t}`}>Takip bağlantısı</a> : null}
    </div>
  );
}

async function PayFrame({ oid }: { oid: string }) {
  const db = await getDb();
  const rows = await db.query("SELECT p.amount_kurus, o.sender_email, o.sender_name, o.sender_phone, o.address_line, o.public_no FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.merchant_oid = $1", [oid]);
  if (!rows[0]) return null;
  const config = paytrConfig();
  const headerStore = await headers();
  const userIp = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
  const amount = bi(rows[0].amount_kurus).toString();
  const basket = Buffer.from(JSON.stringify([[String(rows[0].public_no), (Number(amount) / 100).toFixed(2), 1]])).toString("base64");
  const testMode = config.live ? "0" : "1";
  const token = iframeToken({
    merchantId: config.merchantId, merchantKey: config.merchantKey, merchantSalt: config.merchantSalt,
    userIp, merchantOid: oid, email: String(rows[0].sender_email), paymentAmount: amount, userBasket: basket,
    noInstallment: "1", maxInstallment: "0", currency: "TL", testMode,
  });
  const body = new URLSearchParams({
    merchant_id: config.merchantId, user_ip: userIp, merchant_oid: oid, email: String(rows[0].sender_email),
    payment_amount: amount, paytr_token: token, user_basket: basket, debug_on: "1", no_installment: "1",
    max_installment: "0", user_name: String(rows[0].sender_name), user_address: String(rows[0].address_line || "Konya"),
    user_phone: String(rows[0].sender_phone), merchant_ok_url: `${process.env.APP_URL || ""}/odeme/sonuc?oid=${oid}`,
    merchant_fail_url: `${process.env.APP_URL || ""}/odeme/sonuc?oid=${oid}`, timeout_limit: "30", currency: "TL", test_mode: testMode, lang: "tr",
  });
  const response = await fetch("https://www.paytr.com/odeme/api/get-token", { method: "POST", body, cache: "no-store" });
  const json = await response.json() as { status?: string; token?: string; reason?: string };
  if (json.status !== "success" || !json.token) return <p>PayTR ödeme sayfası açılamadı. Tahsilat yapılmadı. {json.reason || ""}</p>;
  return (
    <div className="mt-6">
      <iframe title="PayTR" src={`https://www.paytr.com/odeme/guvenli/${json.token}`} className="h-[640px] w-full rounded-2xl border" />
      <p className="mt-2 text-sm">Bu sayfaya geri dönmek ödemeyi kesinleştirmez. Tahsilat yalnız imzalı bildirime yazılır.</p>
    </div>
  );
}
