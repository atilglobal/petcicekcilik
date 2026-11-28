"use client";

import { useState } from "react";
import Link from "next/link";

export function AlertBanner({ orders }: { orders: Array<{ id: string; no: string; date: string }> }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div className="bg-[#efe4d2] px-4 py-3">
      <div className="shell flex flex-wrap items-center gap-3 text-sm">
        <strong>7 gün içindeki hazırlıksız siparişler</strong>
        {orders.map((order) => <Link key={order.id} href={`/panel/siparis/${order.id}`}>{order.no} · {order.date}</Link>)}
        <button className="ml-auto" type="button" onClick={() => setOpen(false)}>Kapat</button>
      </div>
    </div>
  );
}
