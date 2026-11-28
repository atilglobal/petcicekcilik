# PET Çiçekçilik — veri modeli, durumlar, finans ve yetki

Bu belge uygulamanın iş kurallarının kaynağıdır. Sipariş, stok ve finans aynı kuralları mağazada ve panelde kullanır. Para müşteri tutarlarında kuruş (bigint), stok değerinde 6 ondalık TRY (`numeric(20,6)`) olarak tutulur. Kuruş yuvarlaması yalnızca `src/domain/money.ts` içindeki `toKurus` fonksiyonundadır. Saatler `Europe/Istanbul` iş gününe göredir.

## Varlıklar

- **Kullanıcı ve oturum:** `super_admin`, `partner` (slot 1 veya 2), `staff`, `media`, `courier`.
- **Katalog:** ürün çizgisi (`live` | `artificial`), varyant (beden, renk, dal), reçete, çiçek türü, gönderim amacı koleksiyonu.
- **Kampanya ve kupon:** ürüne tarihli kampanya (`allow_coupon`), sepete kupon. Ödeme öncesi sunucu yeniden fiyatlar. Sipariş satırı işlem anındaki ad, varyant, fiyat ve indirimi saklar.
- **Ek hizmet:** tekil veya set. Yerel teslimat / kargo uygunluğu, fotoğraf, zarf, paket, şerit.
- **Bölge:** Konya ilçe ve mahalle. Mahalle ücreti ve yol süresi ayrıdır.
- **Sipariş:** kanal (`shop` | `internet` | `instagram_dm`) ve kaynak (`direct` | `instagram`) ayrıdır. Takipli Instagram bağlantısından biten sipariş `internet` + `instagram` olur.
- **Ödeme:** sitede yalnız PayTR. Panel tahsilatı (`cash`, `pos`, `bank`) ayrı iş akışıdır ve sitede açılmaz.
- **Stok:** malzeme, rezervasyon, hareket, tedarik ihtiyacı. Hareketler düzeltilemez; hatalı kayıt yeni düzeltme hareketidir.
- **Dosya:** müşteri fotoğrafı, fatura PDF, teslimat fotoğrafı. Özel depoda; erişim sunucuda kontrol edilir.
- **Bildirim kuyruğu:** işlemle bağlı, `dedupe_key` tekil. Başarısız bildirim ödemeyi geri almaz.
- **Finans olayı:** eklenir, güncellenmez, silinmez. Kasa, banka, PayTR bekleyen, tedarikçi borcu, bütçe ve ortak bakiyelerinin deltası aynı satırdadır.
- **Hak ediş ve ay kapanışı:** sipariş başına kayıt; kapanış `(yıl, ay)` tekildir.

## Sipariş ve ödeme durumları

Teslimat durumu ile ödeme durumu ayrıdır.

Teslimat: `pending_payment` → `paid` → `preparing` → `ready` → (`courier_called` → `picked_up` | `shipped`) → `delivered`.

Yan yollar: `review` (ödeme alındı, stok veya teslimat yeniden doğrulamada karşılanamadı), `contact_failed`, `cancelled`.

Ödeme: `unpaid` → `pending` → `paid` | `failed`. İade sonrası `partial_refund` veya `refunded`.

Geçişler `src/domain/states.ts` içindedir. Tarayıcı dönüşü ödemeyi kesinleştirmez.

## Stok

Kullanılabilir = `stock_qty - reserved_qty`. Aynı malzeme satırı kilitlenir; koşullu güncelleme son stoğu tek işleme ayırır.

- Bugün karşılanan sipariş, PayTR’ye geçerken malzemeyi kısa süreli rezerve eder. Başarısız veya süresi dolan ödeme rezervasyonu bırakır. Geçerli ödeme rezervasyonu korur.
- Süre dolduktan sonra geçerli bildirim gelirse ödeme kaydedilir, stok eksiye düşmez. Stok ve teslimat yeniden doğrulanır. Karşılanamazsa sipariş `review` olur.
- İleri tarihli dayanıksız (canlı) malzeme bugün kilitlenmez; teslimat günü için tedarik ihtiyacı açılır. Hazırlığa `perishable_reserve_lead_days` kala stoktan ayrılır.
- Dayanıklı malzeme ödeme anında ayrılabilir.
- Ana çiçek, seçilen teslimatın stoktan karşılanacağı durumda yetmiyorsa varyant o teslimat için satılmaz. Yardımcı çiçek ve yeşillik yalnız müşteri izin verdiyse değiştirilir.
- Kesin düşüm, fiilî kullanım kaydında olur. Aynı kalemin ikinci tüketim anahtarı etkisizdir.
- Firede kalan stok varsa toplam stok değeri korunur, birim maliyet = değer / kalan adet. Stok sıfırlanırsa kalan değer bir kez fire gideri olur.
- İptalde iade edilen adet, siparişteki birim maliyetle stoğa döner. Kişiye özel baskı ve `reusable = false` malzeme iptal maliyetinde kalır. Para iadesi ayrı harekettir.

## Teslimat hesabı

Normal pencerede hazırlık (varsayılan 60 dk) + mahalle yol süresi + çalışma saati + kapatılan aralık uygulanır. Sipariş adedi limiti yoktur.

Etkinlikte müşteri en geç saati seçer. Uygunluk: şimdi + hazırlık + yol + kurye alış payı + etkinlik payı, ve mekân kabul başlangıcı verilmişse ondan önce olamaz.

Kargo yalnız `cargo_eligible` yapay çiçektedir. Kargo ücreti sitede tahsil edilmez; alıcı kargo firmasına öder. Bu metin ödeme öncesi gösterilir.

## PayTR

- Token ve iade isteği sunucuda imzalanır.
- Bildirim hash’i: `HMAC-SHA256(merchant_oid + merchant_salt + status + total_amount, merchant_key)`, Base64.
- Aynı `merchant_oid` + bildirim için tahsilat, stok ve bildirim bir kez işlenir; tekrarında yalnız `OK`.
- `total_amount` sipariş tutarının altındaysa ödeme onaylanmaz.
- İade `https://www.paytr.com/odeme/iade`. Toplam iade, doğrulanmış tahsilatı geçemez.
- Zaman aşımı `unknown` bırakır. Yeni iade, durum sorgu ile sağlayıcı teyidinden önce tetiklenmez.
- Simülatör yalnız `PAYTR_SIMULATOR=1` ve üretim dışı ortamda aynı hash yolunu kullanır. Anahtarsız işlem başarılı tahsilat sayılmaz.

## Hak ediş

Instagram kaynağı: `(gerçekleşen satış − fiilî malzeme maliyeti − dış kurye) × %5`. PayTR komisyonu düşülmez. İşçilik satış tutarının içindedir. Pozitif matrah yoksa yeni hak ediş açılmaz. Teslimat ve maliyet tamamlanınca kesinleşir. Ödenmiş kayıt değiştirilmez; fark düzeltme satırıdır. Aynı hak ediş ikinci ödemeye giremez.

## Ay kapanışı

Satış, teslimat ayına yazılır. Tahsilat, ödeme tarihine yazılır. PayTR’den bankaya aktarım ikinci satış değildir.

Dönem sonucu: teslim satışları − dönem iadeleri − teslim siparişlerinin fiilî malzeme maliyeti − dış kurye − dönem PayTR komisyonu − kesinleşen medyacı hak edişi − kira/maaş/genel gider − fire gideri. Stok alımı dönem gideri değildir.

Sonuç negatifse veya geçmiş zararı kapatmaya yetmiyorsa zarar devreder. Dağıtılan pozitif kâr: %20 günlük bütçe, %20 yedek, %30 ortak 1, %30 ortak 2. Yuvarlama en büyük kalan payıyladır; eşitlikte sıra günlük, yedek, ortak 1, ortak 2. Dört payın toplamı dağıtılan kâra eşittir.

Avans kasa veya bankadan çıkar, kaynak bütçede izlenir, gider yazılmaz. Kapanışta `min(avans, pay)` mahsup edilir; bu tutar kaynak bütçeye geri ayrılır, ikinci nakit çıkışı olmaz. Aşan avans devreder. Ödenebilir = hak edilen − mahsup − nakit ödenen.

Kâr payı, para bankaya geçmeden kesinleşebilir. Ortak ödemesi kullanılabilir para (kasa + banka, PayTR bekleyen hariç) ve ödenebilir tutarı aşamaz.

Kapanış satırı ve finans olayı güncellenemez. Kapanış sonrası iade ve düzeltme yeni kayıt olarak, gerekçe ve önceki referansla durur.

## Yetki matrisi

| İşlem | Süper Admin | Ortak | Çalışan | Medyacı | Kurye |
| --- | --- | --- | --- | --- | --- |
| Sipariş, hazırlık, tüketim, teslimat | evet | evet | evet | hayır | yalnız atanan |
| Stok alımı, fire | evet | evet | evet | hayır | hayır |
| Katalog, vitrin, bölge, ayar | evet | evet | hayır | hayır | hayır |
| Kira, maaş, genel gider, tedarikçi ödemesi | evet | evet | hayır | hayır | hayır |
| Finans raporları | evet | salt okunur | hayır | hayır | hayır |
| Düzeltme, kapanış, avans, bütçe aktarımı, ortak ödemesi, medyacı ödemesi, PayTR iadesi | evet | hayır | hayır | hayır | hayır |
| Kendi hak edişi | evet | görür | hayır | yalnız kendi | hayır |
| Müşteri dosyası | sipariş yetkisi | sipariş yetkisi | sipariş yetkisi | hayır | yalnız atanan teslimat fotoğrafı |

Müşteri, yalnız kendi takip jetonuyla o siparişin fotoğrafına ve faturasına erişir. Buton gizlemek yetki sayılmaz; her servis ve dosya yolu rolü yeniden kontrol eder.
