import { createHmac, timingSafeEqual } from "crypto";

export function hmacBase64(key: string, payload: string): string {
  return createHmac("sha256", key).update(payload).digest("base64");
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function iframeToken(input: {
  merchantId: string;
  merchantKey: string;
  merchantSalt: string;
  userIp: string;
  merchantOid: string;
  email: string;
  paymentAmount: string;
  userBasket: string;
  noInstallment: string;
  maxInstallment: string;
  currency: string;
  testMode: string;
}): string {
  const hash = [
    input.merchantId,
    input.userIp,
    input.merchantOid,
    input.email,
    input.paymentAmount,
    input.userBasket,
    input.noInstallment,
    input.maxInstallment,
    input.currency,
    input.testMode,
  ].join("");
  return hmacBase64(input.merchantKey, hash + input.merchantSalt);
}

export function callbackToken(merchantKey: string, merchantSalt: string, merchantOid: string, status: string, totalAmount: string): string {
  return hmacBase64(merchantKey, merchantOid + merchantSalt + status + totalAmount);
}

export function refundToken(merchantKey: string, merchantSalt: string, merchantId: string, merchantOid: string, returnAmount: string): string {
  return hmacBase64(merchantKey, merchantId + merchantOid + returnAmount + merchantSalt);
}

export function statusToken(merchantKey: string, merchantSalt: string, merchantId: string, merchantOid: string): string {
  return hmacBase64(merchantKey, merchantId + merchantOid + merchantSalt);
}

export function kurusToPaytr(kurus: bigint): string {
  const negative = kurus < 0n;
  const abs = negative ? -kurus : kurus;
  const whole = abs / 100n;
  const cents = abs % 100n;
  return `${negative ? "-" : ""}${whole.toString()}.${cents.toString().padStart(2, "0")}`;
}

/** Bildirimdeki total_amount kuruşun tam sayı halidir: 34,56 TL => "3456". */
export function callbackAmountToKurus(totalAmount: string): bigint {
  if (!/^\d+$/.test(totalAmount)) throw new Error("Bildirim tutarı geçersiz");
  return BigInt(totalAmount);
}
