# Landing tasarım taslakları (Faz 6f, yön seçimi)

Tarih: 5 Aralık 2026. Amaç: landing için üç ayrı yön; kullanıcı birini (ya da birleşimini) seçer, sonra route ve bileşenler yazılır. Burada uygulama kodu yok.

Her taslak tek, kendi kendine yeten bir HTML dosyası: satır içi CSS, Google Fonts'tan Figtree (03 §5), dış JS yok. Token'lar `design/tokens.css` ile aynı. Açık/koyu tema `prefers-color-scheme` ile, üst çubuktaki düğme `[data-theme]` yazar (tek satır içi script, 524 B, brotli 286 B). SSS `<details>` ile, JS'siz. Metinler İngilizce (sitenin varsayılan dili) ve yalnızca bugün var olanı söyler (03 §3.1 "VizCad bugün", 03 §6): biçimler, parçalar/izole, kesit, ölçü, ekran görüntüsü, yorum pini, kayıtlı görünümler, link (Görüntüleyebilir/İndirebilir, son kullanma, parola), misafir, roller, projeler, sürümler, aktivite kaydı. "Yalnızca görüntüleme" vaadi D23'e göre yazıldı: STEP/IGES/3MF'de kaynak gitmez, STL/OBJ/PLY'de önizleme ağın kendisidir (SSS'de açıkça).

**Fiyat bloğu her üç taslakta yer tutucu** (Q10 açık): turuncu kesik çerçeve + "Placeholder · pricing not decided (Q10)" rozeti, fiyatlar "—". Yalnızca bugünkü `Entitlements` varsayılanları (5 GB, dosya başına 100 MB) "current default" notuyla yazıldı. 03 §6 tamamı büyük harf etiketi yasakladığı için "PLACEHOLDER" büyük harfle değil, rozetle işaretlendi.

3B görsel stok görüntü değil: `_part.cjs` aynı rulman yatağı montajını (gövde, mil, 4 cıvata; 6 parça) ortografik izdüşüm ve düz gölgelendirmeyle SVG olarak çizer; HTML'lerdeki `<!--@part:…-->` bölgelerini yeniden yazar. Görüntüleyici tuvali iki temada da `#1b222c` (D12).

| Denetim (320 px, `_shoot.cjs`) | A | B | C |
|---|---|---|---|
| Yatay taşma | 0 px | 0 px | 0 px |
| 44 px altı dokunma hedefi | 0 | 0 | 0 |
| HTML (brotli) | 18.4 KB | 17.3 KB | 14.6 KB |
| Bunun içindeki SVG (brotli) | 9.4 KB | 9.1 KB | 7.5 KB |

Yeniden üretmek: `node docs/design/landing/_part.cjs` (çizimler), `node docs/design/landing/_shoot.cjs [a|b|c]` (görüntüler + 320 denetimi; playwright-core yolu `PW` ortam değişkeniyle).

## A · Ürün görüntüsü önde (`a-urun-gorseli.html`)

- **Fikir:** Hero'nun kendisi uygulama: dosya adı + sürüm + Paylaş çubuğu, parça listesi, seçili mil, iki yorum pini ve yorum paneliyle görüntüleyici penceresi. Altında üç adım, gerçek paylaşım penceresi, telefonda açılan paylaşılan sayfa, firma/kişisel kartları.
- **Güçlü:** "Ne yapıyor" 5 saniyede görülür (03 §2.16 hedefi); Frame.io/Linear tarzı ama açık tema ve sade dil. Aynı ekranlar uygulamada var, mockup'tan koda yol kısa.
- **Risk:** Ekran görüntüsü dili rakiplere (CAD ROOMS, Bild) en çok benzeyen yön; uygulama arayüzü değiştikçe landing görselleri de güncellenmeli. Mobilde pencere küçülür, yorum paneli alt sayfaya iner, araç çubuğu tuvalin altına geçer.
- **Pazarlama JS etkisi:** Landing'e özel ≈ 0 KB (tema düğmesi). Hero canlı 3B'ye dönüştürülürse three.js + model tembel yüklenmeli ("3B modeli aç" dokunuşuyla); ilk yüklemede yine 0 KB, 120 KB brotli bütçesine dokunmaz.

![A 390 açık](a-urun-gorseli-390-light.png) ![A 390 koyu](a-urun-gorseli-390-dark.png)
[A 1440 açık](a-urun-gorseli-1440-light.png) · [A 1440 koyu](a-urun-gorseli-1440-dark.png)

## B · İş akışı / hikâye (`b-is-akisi.html`)

- **Fikir:** Bir revizyonun yolculuğu: "Parçayı tedarikçine gönder, ne zaman açtığını gör." Hero'da alıcının telefonu (paylaşan firma, mesaj, model, İndir) ve gönderenin aktivite kartı. Ardından 4 adımlı zaman çizelgesi (sürüm yükle → ekiple incele → dışarı paylaş → ne oldu), "kim ne görür" (link / misafir / üye), firma ve serbest tasarımcı senaryoları.
- **Güçlü:** 05-market'teki 1 numaralı ayrışma yönüne (tedarikçi işbirliği, erişim ve kayıt) en yakın anlatım; mühendis olmayan alıcıyı (D11) ve mobil linki (D14) merkeze alır. Aktivite kaydını satış argümanı yapar.
- **Risk:** En uzun sayfa; "ücretsiz görüntüleyici" arayan bugünkü kitle (05 canlı veri) için ilk ekranda "dosyamı açabilir miyim" cevabı daha geç gelir. Senaryo kişileri gerçek müşteri değil; canlıda "örnek" olarak kalmalı (sahte referans yok).
- **Pazarlama JS etkisi:** ≈ 0 KB. Zaman çizelgesi ve tablolar saf CSS; giriş animasyonu yok.

![B 390 açık](b-is-akisi-390-light.png) ![B 390 koyu](b-is-akisi-390-dark.png)
[B 1440 açık](b-is-akisi-1440-light.png) · [B 1440 koyu](b-is-akisi-1440-dark.png)

## C · Teknik föy / editoryal (`c-teknik-foy.html`)

- **Fikir:** Teknik resim sayfası gibi: ince mürekkep çizgileri, çizgi-ton çizim + antet (parça, dosya, sürüm, ölçü 88.00 mm), numaralı bölümler (01 Ne açılır, 02 Görüntüleyici: masaüstü/telefon karşılaştırması, 03 Erişim matrisi, 04 Workspace karşılaştırması, 05 Fiyat, 06 Sorular). Dar ekranda tablolar etiketli satır kartlarına döner.
- **Güçlü:** En dürüst ve en hafif yön: "yalnızca görüntüleme" sınırlarını ve telefon kapsamını tabloyla söyler; satın alma ve tedarikçi için okunur. Çizim iki temaya CSS değişkeniyle uyar. Blog/SEO sayfalarıyla aynı dil.
- **Risk:** Duygusal çekim düşük; ürün "canlı" görünmez (gerçek görüntüleyici penceresi yok). Tablo ağırlığı kişisel (B2C) ziyaretçiye kuru gelebilir.
- **Pazarlama JS etkisi:** ≈ 0 KB; en küçük HTML (14.6 KB brotli).

![C 390 açık](c-teknik-foy-390-light.png) ![C 390 koyu](c-teknik-foy-390-dark.png)
[C 1440 açık](c-teknik-foy-1440-light.png) · [C 1440 koyu](c-teknik-foy-1440-dark.png)

## Öneri

A'nın hero'su (gerçek görüntüleyici penceresi) + B'nin "kim ne görür" ve aktivite anlatımı + C'nin erişim tablosu ve dürüst SSS'si. Yani A iskelet, B ve C'den birer bölüm. Seçim kullanıcının.

## Uygulamaya geçerken notlar

- Logo burada satır içi SVG yaklaşımı; uygulamada `Logo` bileşeni ve gerçek PNG kullanılır.
- Hero SVG'si (≈ 9 KB brotli) tek dosya olarak `public/`'e alınıp `<img>` ile verilebilir; edge cache'te HTML'i küçültür. Canlı model istenirse yalnızca dokunuşla yüklenir.
- Tüm metinler `landing.*` anahtarlarına gider (CMS'ten düzenlenir, İngilizce varsayılan).
- Fiyat bloğu Q9/Q10 kararından sonra `Entitlements`'tan dolar; yer tutucu canlıya çıkmaz.
- Lighthouse, uygulanan route üzerinde çalıştırılır (CLAUDE.md); bu statik dosyalarda ölçülmedi.
