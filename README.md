# PET Çiçekçilik

Konya’da tek şubeli canlı çiçek, yapay çiçek ve dekorasyon mağazası. Site ve dükkân paneli aynı Next.js uygulamasında, aynı sunucu kurallarıyla çalışır.

## Çalışan akışlar

- Mağaza: slider, üç eşit giriş, mahalle ücreti, karma vitrin, filtreler, varyant, sepet, misafir ödeme, takip.
- Teslimat: mahalle ücreti ve yol süresi, hazırlık ve çalışma saatine göre saat aralığı, etkinlikte en geç saat, şehir dışında yalnız kargoya uygun yapay çiçek.
- Ödeme: PayTR bildiriminin imzası doğrulanır. Tarayıcı dönüşü tahsilat yazmaz. Aynı bildirim ikinci kez stok ve tahsilat üretmez.
- Panel: sipariş, A4 fiş, fiilî tüketim, kurye durumları, kargo, malzeme alımı ve fire, tezgah ve Instagram DM tahsilatı.
- Finans: kasa, banka, PayTR bekleyen, gider, avans, kâr payı, bütçe aktarımı, medyacı toplu ödemesi, ay kapanışı. Çalışan bu ekrana giremez.

## Komutlar

```bash
npm test
npm run dev
npm run db:migrate
npm run db:seed
```

`npm test` sonucu: `tests/domain.test.ts` ve `tests/scenarios.test.ts`, 16 test geçti.

## Veritabanı

Sürümlü migration: `src/db/migrations/0001_init.sql`. Uygulama açılışında bir kez işlenir ve `schema_migrations` tablosuna yazılır.

`DATABASE_URL` yoksa ve ortam Vercel değilse geliştirme verisi `.data/pglite` içindedir. Vercel’de `DATABASE_URL` yoksa uygulama açılmaz. Önizleme ve canlı için ayrı Neon veritabanı kullanın.

## Ortam değişkenleri

Adlar `.env.example` içindedir. Değerler koda yazılmaz.

`DATABASE_URL`, `APP_URL`, `CRON_SECRET`, `PAYTR_MERCHANT_ID`, `PAYTR_MERCHANT_KEY`, `PAYTR_MERCHANT_SALT`, `PAYTR_MODE`, `PAYTR_SIMULATOR`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `META_WHATSAPP_ENABLED`, `META_WHATSAPP_TOKEN`, `META_WHATSAPP_PHONE_ID`, `META_WHATSAPP_TEMPLATE`, `BLOB_READ_WRITE_TOKEN`, `SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_PASSWORD`, `SEED_PARTNER1_EMAIL`, `SEED_PARTNER1_PASSWORD`, `SEED_PARTNER2_EMAIL`, `SEED_PARTNER2_PASSWORD`, `SEED_STAFF_EMAIL`, `SEED_STAFF_PASSWORD`, `SEED_MEDIA_EMAIL`, `SEED_MEDIA_PASSWORD`, `SEED_COURIER_EMAIL`, `SEED_COURIER_PASSWORD`.

Hesaplar `npm run db:seed` ile, yalnızca bu değişkenler doluysa oluşur.

## Canlı kullanım için eksikler

Bunlar üretim hesabına bağlanmadan test edildi:

- PayTR: imza ve iade kuralları simülatörle doğrulandı. Canlı tahsilat için mağaza kimliği, anahtar, salt, `PAYTR_MODE=live` ve bildirim adresi `APP_URL/api/paytr/bildirim` gerekir. `PAYTR_SIMULATOR` canlıda çalışmaz.
- WhatsApp: Meta şablon onayı ve telefon kimliği yokken gönderim `skipped_disabled` kalır. Başarılı ödeme geri alınmaz.
- E-posta: SMTP yokken gönderim `skipped_no_provider` kalır.
- Dosyalar: token yokken özel klasör `.data/private` kullanılır. Canlıda `BLOB_READ_WRITE_TOKEN` ile özel Vercel Blob gerekir.
- Zamanlanmış işler: Vercel Schedules `CRON_SECRET` ile `/api/cron/bakim` çağırır. Rezervasyon çözümü, tedarik ayırma, bir gün önceki ekip hatırlatması ve bildirim kuyruğu buradadır.

Katalog fiyatları, mahalle ücretleri ve çizimler başlangıç ayarıdır. Referans görsellerdeki fiyat, telefon ve fotoğraflar işletme bilgisi olarak yayınlanmaz. Telefon ve adres panelden girilir.
