import type { Db } from "@/db/client";
import { id } from "@/services/common";

export async function ensureDemoCampaign(db: Db) {
  const products = await db.query("SELECT id FROM products WHERE slug = 'kirmizi-gul-buketi'");
  if (!products[0]) return;
  const existing = await db.query("SELECT id FROM campaigns WHERE product_id = $1 AND active = true", [products[0].id]);
  if (existing.length) return;
  await db.query(
    `INSERT INTO campaigns (id, product_id, title, starts_at, ends_at, discount_bps, allow_coupon, active)
     VALUES ($1,$2,'Sezon indirimi', now() - interval '1 day', now() + interval '365 day', 1000, true, true)`,
    [id(), products[0].id],
  );
}

export async function seedIfEmpty(db: Db) {
  const existing = await db.query("SELECT id FROM products LIMIT 1");
  if (existing.length) return;
  const districts = ["Selçuklu", "Meram", "Karatay"];
  const neighborhoods = [
    ["Selçuklu", "Yazır", 9000, 25],
    ["Selçuklu", "Bosna", 11000, 30],
    ["Meram", "Havzan", 13000, 35],
    ["Karatay", "Fetih", 10000, 28],
  ] as const;
  const districtIds = new Map<string, string>();
  for (const name of districts) {
    const districtId = id();
    districtIds.set(name, districtId);
    await db.query("INSERT INTO districts (id, name) VALUES ($1,$2)", [districtId, name]);
  }
  for (const [district, name, fee, travel] of neighborhoods) {
    await db.query("INSERT INTO neighborhoods (id, district_id, name, fee_kurus, travel_minutes) VALUES ($1,$2,$3,$4,$5)", [id(), districtIds.get(district), name, fee, travel]);
  }
  const flowers = [
    ["gul", "Gül"],
    ["lale", "Lale"],
    ["zambak", "Zambak"],
    ["orkide", "Orkide"],
  ];
  const flowerIds = new Map<string, string>();
  for (const [slug, name] of flowers) {
    const flowerId = id();
    flowerIds.set(slug, flowerId);
    await db.query("INSERT INTO flower_types (id, slug, name) VALUES ($1,$2,$3)", [flowerId, slug, name]);
  }
  const collections = [
    ["kendime", "Kendime"],
    ["hediye", "Hediye"],
    ["toren", "Tören"],
  ];
  const collectionIds = new Map<string, string>();
  for (const [slug, name] of collections) {
    const collectionId = id();
    collectionIds.set(slug, collectionId);
    await db.query("INSERT INTO collections (id, slug, name) VALUES ($1,$2,$3)", [collectionId, slug, name]);
  }
  const rose = await material(db, "Kırmızı gül", "stem", true, "primary", 3500);
  const lily = await material(db, "Beyaz zambak", "stem", true, "primary", 4200);
  const green = await material(db, "Pistacia yeşillik", "leaf", true, "greenery", 400);
  const orchid = await material(db, "Yapay orkide dalı", "piece", false, "primary", 9000);
  const peony = await material(db, "Yapay şakayık", "piece", false, "primary", 2500);
  await db.query("UPDATE materials SET stock_qty = 40, stock_value_try = 800 WHERE id = $1", [rose]);
  await db.query("UPDATE materials SET stock_qty = 24, stock_value_try = 600 WHERE id = $1", [lily]);
  await db.query("UPDATE materials SET stock_qty = 80, stock_value_try = 160 WHERE id = $1", [green]);
  await db.query("UPDATE materials SET stock_qty = 12, stock_value_try = 1440 WHERE id = $1", [orchid]);
  await db.query("UPDATE materials SET stock_qty = 20, stock_value_try = 700 WHERE id = $1", [peony]);
  const liveRose = await product(db, "kirmizi-gul-buketi", "Kırmızı Gül Buketi", "Canlı gül buketi. Dal sayısı varyantta seçilir.", "live", false, "gul", "hediye");
  await variant(db, liveRose, "11 dal", "GUL11", 92000, "11", rose, "11", green, "8");
  await variant(db, liveRose, "21 dal", "GUL21", 164000, "21", rose, "21", green, "12");
  const liveLily = await product(db, "beyaz-zambak", "Beyaz Zambak", "Canlı zambak aranjmanı.", "live", false, "zambak", "kendime");
  await variant(db, liveLily, "5 dal", "ZAM5", 78000, "", lily, "5", green, "6");
  const wreath = await product(db, "toren-celengi", "Tören Çelengi", "İleri tarihli tören çelengi. Canlı gül, teslimata yakın ayrılır.", "live", false, "gul", "toren");
  await variant(db, wreath, "Tek kat", "CEL1", 450000, "", rose, "40", green, "20");
  const artOrchid = await product(db, "yapay-orkide", "Yapay Orkide", "Kargoya uygun yapay orkide.", "artificial", true, "orkide", "hediye");
  await variant(db, artOrchid, "Tek dal", "ORK1", 240000, "", orchid, "1", green, "0");
  const artPeony = await product(db, "yapay-sakayik", "Yapay Şakayık Buketi", "Dayanıklı yapay şakayık.", "artificial", true, "gul", "kendime");
  await variant(db, artPeony, "Orta", "SAK1", 118000, "", peony, "7", green, "0");
  await db.query("INSERT INTO slides (id, image_path, title, description, button_text, href, button2_text, button2_href, sort, published) VALUES ($1,'/photos/hero-shop.jpg','Buketler, çelenkler ve mekân çiçekleri','Canlı ve yapay çiçek, tek vitrinde','Çiçekleri gör','/vitrin','Dekorasyon','/dekorasyon',1,true)", [id()]);
  await db.query("INSERT INTO slides (id, image_path, title, button_text, href, sort, published) VALUES ($1,'/art/artificial.svg','Canlı ve yapay çiçek, tek vitrinde','Yapay çiçek','/kategori/yapay',2,true)", [id()]);
  await db.query("INSERT INTO gallery_items (id, category, image_path, caption, sort, published) VALUES ($1,'İç mekân','/art/decor.svg','Örnek yerleşim. Gerçek proje fotoğrafı panelden yüklenir.',1,true), ($2,'Dış mekân','/art/live.svg','Başlangıç galerisi, işletme arşivi değildir.',2,true)", [id(), id()]);
  const photo = id();
  const note = id();
  const pack = id();
  const ribbon = id();
  await db.query("INSERT INTO services (id, name, price_kurus, local_ok, cargo_ok, kind, requires_upload, requires_text) VALUES ($1,'Fotoğraf baskısı',15000,true,false,'photo',true,false), ($2,'Notlu zarf',5000,true,true,'envelope',false,true), ($3,'Kraft paket',4000,true,true,'packaging',false,false), ($4,'Çelenk şeridi',7500,true,false,'ribbon',false,true)", [photo, note, pack, ribbon]);
  await db.query("INSERT INTO services (id, name, price_kurus, local_ok, cargo_ok, kind) VALUES ($1,'Hediye seti',20000,true,false,'set')", [id()]);
  await db.query("INSERT INTO coupons (id, code, discount_bps, min_subtotal_kurus, starts_at, ends_at) VALUES ($1,'ORNEK10',1000,0, now() - interval '1 day', now() + interval '365 day')", [id()]);
  await db.query("INSERT INTO instagram_links (id, code, label) VALUES ($1,'vitrin','Örnek vitrin bağlantısı')", [id()]);
}

async function material(db: Db, name: string, unit: string, perishable: boolean, role: string, sale: number) {
  const materialId = id();
  await db.query("INSERT INTO materials (id, name, unit, perishable, reusable, component_role, suggested_sale_kurus) VALUES ($1,$2,$3,$4,true,$5,$6)", [materialId, name, unit, perishable, role, sale]);
  return materialId;
}

async function product(db: Db, slug: string, name: string, description: string, line: string, cargo: boolean, flower: string, collection: string) {
  const productId = id();
  await db.query("INSERT INTO products (id, slug, name, description, line, cargo_eligible) VALUES ($1,$2,$3,$4,$5,$6)", [productId, slug, name, description, line, cargo]);
  const flowerRow = await db.query("SELECT id FROM flower_types WHERE slug = $1", [flower]);
  const collectionRow = await db.query("SELECT id FROM collections WHERE slug = $1", [collection]);
  if (flowerRow[0]) await db.query("INSERT INTO product_flower_types (product_id, flower_type_id) VALUES ($1,$2)", [productId, flowerRow[0].id]);
  if (collectionRow[0]) await db.query("INSERT INTO product_collections (product_id, collection_id) VALUES ($1,$2)", [productId, collectionRow[0].id]);
  await db.query("INSERT INTO product_images (id, product_id, path, sort) VALUES ($1,$2,$3,0)", [id(), productId, line === "live" ? "/art/live.svg" : "/art/artificial.svg"]);
  return productId;
}

async function variant(db: Db, productId: string, name: string, sku: string, price: number, stem: string, primary: string, primaryQty: string, green: string, greenQty: string) {
  const variantId = id();
  await db.query("INSERT INTO product_variants (id, product_id, name, sku, price_kurus, stem_count, image_path) VALUES ($1,$2,$3,$4,$5,$6,$7)", [variantId, productId, name, sku, price, stem || null, "/art/live.svg"]);
  await db.query("INSERT INTO recipe_lines (id, variant_id, material_id, qty, component_role) VALUES ($1,$2,$3,$4::numeric,'primary')", [id(), variantId, primary, primaryQty]);
  if (Number(greenQty) > 0) await db.query("INSERT INTO recipe_lines (id, variant_id, material_id, qty, component_role) VALUES ($1,$2,$3,$4::numeric,'greenery')", [id(), variantId, green, greenQty]);
}
