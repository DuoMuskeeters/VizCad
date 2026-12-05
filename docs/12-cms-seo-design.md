# Faz 6 · CMS, pazarlama ve SEO tasarımı

Durum **teknik tasarım, inceleme bulgularıyla revize edildi** (26 Kasım 2026). D3, D4, D5, D6, D9 ve D14 bağlayıcıdır. Çelişki olursa `01-decisions.md` kazanır. [Kararlar](01-decisions.md) · [Plan, Faz 6](00-refactor-plan.md) · [Tasarım §2.15–2.18](03-design.md) · [Faz 4 tasarımı](09-files-sharing-design.md) · [Faz 5 tasarımı](11-viewer-design.md)

Her başlıkta önce **karar**, sonra **gerekçe** ve reddedilen **alternatif** gelir. Kod adları öneridir, davranış bağlayıcıdır.

Kısaca: blog, yazarlar, site metinleri, sayfa SEO'su ve yasal metinler D1'de, 5 dilde tutulur. Pazarlama sayfaları Worker'da SSR ile çizilir ve Cloudflare Cache API'de saklanır. Önbellek isabeti Effect'i ve router'ı hiç yüklemez. Admin yayınlayınca etkilenen URL'ler saf bir fonksiyonla hesaplanır ve temizlenir. Temizleme başarısız olursa kuyruğa girer. İngilizce önek almaz (`/blog/x`), diğer diller önek alır (`/tr/blog/x`). Böylece canlıdaki her blog URL'si aynı kalır. Mevcut yazılar `posts` tablosunda durur ve bir script'le `post_translations`'a `en` olarak kopyalanır: production'da cutover'da, staging'de örnek veri yüklenir yüklenmez. Genel istek hiçbir zaman markdown çevirmez. Admin bundan sonra İngilizceyi yayınladığında aynı batch'te `posts` sütunlarına da yazar, böylece eski Worker'a geri dönüş blogu kırmaz.

### Uygulamaya başlamadan önce düzeltilmesi gerekenler

| # | Zorunlu kural |
|---|---|
| 1 | Önbelleğe giren HTML çereze, oturuma, sorgu dizgisine ve `Accept-Language`'a bağlı olamaz: ıskada SSR'a sorgusuz ve çerezsiz, temizlenmiş bir istek gider (§7.1). Önbelleği yalnız `GET` ıskası doldurur. `HEAD`, `Set-Cookie` taşıyan ya da 200/301 olmayan yanıt önbelleğe girmez. Anahtar build kimliğini içerir, deploy eski HTML'i geçersiz kılar. Pazarlama başlığı oturumlu ve oturumsuz ziyaretçide aynıdır. |
| 2 | `Cache.live.ts`'teki TODO kapatılır: `CF_ZONE_ID`/`CF_PURGE_TOKEN` yoksa yayın `CacheError` ile **başarısız sayılır**. Yalnız yerel silme, yayın için başarı değildir. `purge_everything` hiç kullanılmaz, çünkü zone legacy siteyle ortak. |
| 3 | Legacy `GET /api/blog?status=draft` ve `GET /api/blog/{id}` taslakları kimlik doğrulamadan veriyor. `POST /api/blog` gövdeyi `...data` ile olduğu gibi yazıyor. Bu uçlar yeni Worker'da yok (404). Yerine admin uçları gelir (§3). |
| 4 | Markdown güvenli çevrilir: ham HTML kaçışlanır, `javascript:`/`data:` bağlantıları atılır, görsel yalnız kendi alan adımızdan gelir (§4.3). JSON-LD içinde `<` → `\u003c`, `>` → `\u003e`, `&` → `\u0026` olarak yazılır (`JSON.stringify` bunları kaçışlamaz; `</script>` içeren bir başlık betiği kapatamaz). |
| 5 | Legacy blog görselleri (`/api/blog/image/{kodlanmış anahtar}`, R2 `blog/...`) aynı URL'de çalışmaya devam eder. Yeni yüklemeler de **aynı biçimde** URL alır (`/media/...` yok), böylece eski Worker'a geri dönüşte görseller kırılmaz. R2 anahtarı yeniden adlandırılmaz. SVG yüklemesi kapanır. Var olan SVG'ler `CSP: sandbox` ve `nosniff` ile verilir. |
| 6 | `posts.authorId` kullanıcı silinince `CASCADE` ile yazıları siliyor (legacy 0006). `user` **ve** `account` tablolarına `BEFORE DELETE` trigger'ı eklenir: yazısı olan kullanıcı silinemez. better-auth `deleteUser` önce oturumları, sonra hesapları, en son kullanıcıyı ayrı komutlarla siler; yalnız `user` korunursa hesap yarım silinir (giriş yöntemleri gider, kullanıcı kalır). Yeni kod SDK'yı çağırmadan önce de reddeder (§1.4). |

## 0. Kapsam

| Var (Faz 6) | Yok (sonra) |
|---|---|
| Blog: liste, yazı, yazar sayfası (`en`). Şema, editör, çözümleme ve temizleme 5 dile hazır | D9: blog çevirileri ve dil başına blog sayfaları sonra. `/{locale}/blog/**`, `/{locale}/authors/*` ve dil RSS'i, dil `blogLocales` listesine eklenene kadar 404 (K14) |
| Admin CMS: yazılar, yazarlar, site metinleri, sayfa SEO'su, yasal metinler, görseller, önbellek günlüğü | Zamanlanmış yayın, çok kişili editör rolleri (yalnız platform admini yazar) |
| SSR + edge cache + yayında temizleme (D4), başarısız temizleme kuyruğu | Kategori ve etiket sayfaları (zayıf içerik; kategori yalnız etiket olarak görünür) |
| SEO: canonical, hreflang (5 dil + `x-default`), JSON-LD, dil başına sitemap, robots, `llms.txt`, RSS, OG | Worker'da dinamik OG görseli üretimi (Free plan CPU) |
| Landing, fiyatlandırma iskeleti, SSS, iletişim (Turnstile + e-posta), yasal sayfalar ve kabul kaydı | Fiyat verisi ve ödeme sayfaları (Faz 8, Q9/Q10). Bülten (legacy EmailJS, K8) |
| Legacy URL'lerin korunması ve yönlendirmeler | Uygulama içi metinlerin adminden değiştirilmesi (K4) |

## 1. Veri modeli ve migration

### 1.1 Legacy tabloların bugünkü şekli

Kaynak: `src/server/db/schema.ts` (legacy `0006`, `0007`, `0008`) ve `legacy/src/lib/blog.server.ts`, `legacy/src/routes/api/blog*.ts`, `legacy/src/components/admin/BlogEditor.tsx`.

| Tablo | Canlı alanlar | Legacy davranışı (önemli olanlar) |
|---|---|---|
| `posts` | `id`, `slug` (UQ), `title`, `excerpt`, `content` (markdown), `coverImage?` (URL metni), `metaTitle?`, `metaDescription?`, `keywords?` (JSON dizi), `tableOfContents` (bool, varsayılan 1), `publishedAt?`, `status` (`draft/published/archived`), `category` (serbest metin, zorunlu), `tags?` (JSON), `readTime` (dk, zorunlu), `featured`, `views` (0008), `authorId` → `user.id` **ON DELETE CASCADE**, `createdAt`, `updatedAt` | Tek dilli. Yazar oturumdaki kullanıcı. Yayına geçişte `publishedAt` boşsa doldurulur. `views` her ziyarette okunup bir artırılarak yazılır (yarışlı). Markdown `@uiw/react-md-editor` ile istemcide çizilir; ham HTML içerebilir. |
| `author_profiles` | `id`, `userId` (UQ, cascade), `name`, `bio?`, `role?`, `avatarUrl?` (serbest URL), `socialLinks?` (JSON nesne), `createdAt`, `updatedAt` | `posts.authorId = author_profiles.userId` ile birleşir. Yazar sayfası yok; JSON-LD'deki `/author/{userId}` bağlantısı 404'e gidiyor. |
| `survey_responses` | `id`, `source`, `createdAt` | D6: soru onboarding'e taşındı. Faz 6 dokunmaz, rapor Faz 7'de. |

**URL'ler (canlı).** `/`, `/blog`, `/blog/{slug}`, `/faq`, `/contact`, `/ModelSnap` (sitemap'te `/modelsnap`), `/sitemap.xml`. Dil URL'de yok: legacy dili istemcide tarayıcıdan seçiyor, SSR her zaman İngilizce. Yasal sayfa yok. Yeni giriş/kayıt ekranları `/legal/privacy` ve `/legal/terms`'e bağlantı veriyor; ikisi bugün 404.

**R2.** Blog görselleri `blog/{yazı slug'ı ya da general}/{ad}` anahtarında, `/api/blog/image/{encodeURIComponent(key)}` ile `public, max-age=31536000, immutable` veriliyor. Yazı içerikleri ve `coverImage` bu URL'leri barındırıyor. Silme işçisi `blog/` önekine dokunmuyor (09 §5.3, `storageCleanup.ts`).

### 1.2 URL şeması

**Karar.**

| Sayfa | `en` | Diğer diller (`tr`, `de`, `es`, `fr`) |
|---|---|---|
| Landing | `/` | `/tr` |
| Blog listesi | `/blog`, `/blog/page/2` | `/tr/blog`, `/tr/blog/page/2` |
| Yazı | `/blog/{slug}` | `/tr/blog/{dile özgü slug}` |
| Yazar | `/authors/{slug}` | `/tr/authors/{slug}` |
| Fiyatlandırma, SSS, iletişim | `/pricing`, `/faq`, `/contact` | `/tr/pricing` … |
| Yasal | `/legal/privacy`, `/legal/terms`, `/legal/cookies`, `/legal/subprocessors` | `/tr/legal/...`; `kvkk` yalnız `/tr/legal/kvkk` |
| RSS | `/blog/rss.xml` | `/tr/blog/rss.xml` |
| Sitemap, robots, llms | `/sitemap.xml` (dizin), `/sitemaps/{locale}.xml`, `/robots.txt`, `/llms.txt` | aynı dosyalar |

- **D9 sınırı.** Tablodaki blog, yazar ve RSS satırlarının `en` dışı sütunu bugün kapalıdır: kodda tek liste `blogLocales = ['en']`. Listede olmayan dilde bu rotalar 404 döner, sitemap'e ve hreflang'e girmez, `publishTranslation` o dil için `PublishBlocked` döner (taslak kaydedilebilir). Dil başına blog sayfaları K14 cevabıyla açılır. Landing, fiyatlandırma, SSS, iletişim ve yasal sayfalar D9'un dışındadır ve 5 dilde çalışır.
- Rota parçaları her dilde İngilizce kalır; yalnız yazı slug'ı dile özgüdür (D3). `/en/...` → `/...` 301. Sondaki `/` → `/` olmayan sürüme 301. Büyük harfli dil öneki (`/TR`) 404.
- TanStack Router'da isteğe bağlı parametre: `src/routes/{-$locale}/...`. `params.parse` yalnız `tr|de|es|fr` kabul eder, `en` 301'e, diğeri 404'e gider. Statik rotalar (`/app`, `/s/...`, `/sign-in`) parametreli rotadan önce eşleşir. 6a'da rota sıralama testiyle doğrulanır.
- Pazarlama sayfaları arası bağlantılar `reloadDocument` ile tam sayfa gezinmesidir. İstemci router'ı pazarlamada sunucu fonksiyonu çağırmaz; her gezinme edge cache'ten gelir.
- **Gerekçe.** Canlı blog URL'leri ve Search Console kaydı aynen kalır, hiçbir yazı için yönlendirme gerekmez. Dil başına çevrilmiş rota parçaları (`/tr/fiyatlandirma`) her rotayı beş kez tanımlamayı ve temizleme listesini büyütmeyi gerektirir, SEO kazancı küçüktür.
- **Alternatif.** Her dil önekli (`/en/blog/x`): tüm legacy URL'ler 301 olur. Reddedildi. Alt alan adı (`tr.viz-cad.com`): ayrı sertifika ve çerez kapsamı, reddedildi.
- **Dil seçimi.** Otomatik yönlendirme yok: `Accept-Language`'a göre yönlendirmek önbellek anahtarını böler ve tarayıcıları (çoğu `en-US`) yanıltır. Üst çubukta ve alt bilgide dil seçici var. Seçici, aynı sayfanın o dildeki URL'sine gider; sayfa o dilde yoksa o dilin ana sayfasına. Uygulama içi dil tercihi (`vizcad_locale`) ayrıdır ve URL'yi etkilemez (K2).

### 1.3 Yeni tablolar

Migration `0016_cms` (5b `0015_viewer`'ı alıyor; numara birleştirme sırasına göre). Tümü yeni tablo ya da legacy tabloda izinli işlem (§1.4). Zaman damgaları mevcut şemadaki gibi `integer` ve **Unix saniyesi**dir: Drizzle `mode: "timestamp"` saniye yazar, şemada `timestamp_ms` hiç yok. Birim sütun sütun:

- Legacy, saniye: `posts.publishedAt`, `posts.createdAt`, `posts.updatedAt`, `author_profiles.createdAt`, `author_profiles.updatedAt`, `user.*`. Legacy bunları Drizzle üzerinden `new Date()` ile yazdı, yani saniye.
- Yeni, saniye (aynı `mode: "timestamp"`): `post_translations.publishedAt/updatedAt`, `post_drafts.updatedAt`, `post_slug_redirects.createdAt`, `author_translations.updatedAt`, `site_texts.updatedAt/publishedAt`, `page_seo.updatedAt/publishedAt`, `cms_assets.createdAt`, `legal_documents.effectiveAt/publishedAt/createdAt`, `legal_acceptances.acceptedAt`, `cache_purges.createdAt/notBefore`, `contact_messages.createdAt/emailedAt`, `site_settings.updatedAt`.
- Drizzle sütunu üzerinden okuyan kod `Date` alır. Ham SQL'e bağlanan her değer (migration, `materializeLegacyTranslations`, cron eşikleri, `--source-wins` karşılaştırması, `notBefore`) tek yardımcıdan geçer: `toUnixSeconds(date) = Math.floor(date.getTime() / 1000)`. `Date.now()` ham SQL'e hiç doğrudan bağlanmaz.
- Saniye çözünürlüğünde aynı saniyedeki iki yazım `>` karşılaştırmasında eşit sayılır: `--source-wins` o satırı güncellemez ve raporda ayrıca listeler.
 `locale` sütunlarında `CHECK (locale IN ('en','tr','de','es','fr'))`.

**`post_translations`** (yayındaki çeviri, dil başına bir satır)

| Sütun | Not |
|---|---|
| `postId` → `posts.id` ON DELETE CASCADE, `locale` | PK (`postId`, `locale`) |
| `slug` | `UNIQUE (locale, slug)`. Biçim §4.2 |
| `title`, `excerpt` | Zorunlu. Başlık ≤ 120, özet ≤ 300 |
| `contentMd` | Kaynak markdown, ≤ 200 KB |
| `contentHtml` | Kayıtta sunucuda üretilmiş güvenli HTML (§4.3). SSR yalnız bunu basar |
| `toc` | JSON: `[{ depth, id, text }]`, kayıtta üretilir |
| `readTimeMin` | Kayıtta hesaplanır (dil başına kelime hızı) |
| `metaTitle?`, `metaDescription?`, `keywords?` (JSON) | Boşsa başlık ve özet kullanılır |
| `coverAlt?` | Kapak görselinin bu dildeki alt metni |
| `ogAssetId?` → `cms_assets.id` ON DELETE SET NULL | Kapaktan farklı OG görseli istenirse |
| `publishedAt`, `updatedAt`, `updatedByUserId` → `user.id` SET NULL | `publishedAt` bu dilin ilk yayını; `updatedAt` son yayın |

**`post_drafts`** (çalışma kopyası). `post_translations` ile aynı içerik sütunları (`contentHtml`/`toc` yok, önizlemede üretilir) + `revision INTEGER NOT NULL`, `updatedAt`, `updatedByUserId`. PK (`postId`, `locale`). Yayın taslağı `post_translations`'a kopyalar ve taslak satırını siler. Yayındaki yazıyı düzenlemek canlı sayfayı değiştirmez.

**`post_slug_redirects`**: `locale`, `slug`, `postId` → `posts.id` CASCADE, `createdAt`. PK (`locale`, `slug`). Slug değişince eskisi buraya yazılır; eski URL 301 ile yeniye gider. Aynı slug yeni bir yazıya verilirse yönlendirme satırı silinir (yayın batch'inde).

**`author_translations`**: `authorId` → `author_profiles.id` CASCADE, `locale`, `bio?` (≤ 600), `jobTitle?` (≤ 80), `updatedAt`. PK (`authorId`, `locale`). `en` satırı yoksa legacy `bio` ve `role` okunur.

**`site_texts`**: `key`, `locale`, `value?`, `draftValue?`, `updatedAt`, `updatedByUserId`, `publishedAt?`. PK (`key`, `locale`). Anahtar kod kaydında olmalı (§5.1). `value` yayında olan, `draftValue` yayınlanmamış değişiklik.

**`page_seo`**: `pageKey`, `locale`, `title?`, `description?`, `ogAssetId?`, aynı üç alanın `draft*` karşılıkları, `live INTEGER NOT NULL DEFAULT 0`, `updatedAt`, `updatedByUserId`, `publishedAt?`. PK (`pageKey`, `locale`). `pageKey` kod kaydında olmalı. `live = 1` o sayfanın o dilde yayında (dizine açık) olduğunu söyler (§6.2).

**`cms_assets`**: `id` (ULID), `r2Key` UQ, `mime` (`image/webp|png|jpeg|gif|avif`), `bytes`, `width`, `height`, `sha256` UQ (aynı dosya ikinci kez yüklenmez), `variants` (JSON: `{ "800": "<r2Key>" }`), `alt?` (varsayılan, İngilizce), `createdAt`, `createdByUserId`. R2 anahtarı `blog/a/{id}.{ext}`, varyant `blog/a/{id}-800.webp`. `blog/` öneki silme işçisinin korunan öneki olarak kalır.

**`legal_documents`**: `id`, `kind` (`privacy`, `terms`, `cookies`, `subprocessors`, `kvkk`), `locale`, `version INTEGER`, `title`, `contentMd`, `contentHtml`, `changeSummary?`, `effectiveAt`, `publishedAt?`, `createdAt`, `createdByUserId`. `UNIQUE (kind, locale, version)`. Yayınlanmış satır değişmez: `BEFORE UPDATE … WHEN OLD.publishedAt IS NOT NULL` ve `BEFORE DELETE` aynı koşulla `RAISE(ABORT)`. Yeni metin yeni sürümdür.

**`legal_acceptances`**: `userId` → `user.id` CASCADE, `kind`, `version`, `locale`, `acceptedAt`. PK (`userId`, `kind`, `version`). Kayıtta `terms` ve `privacy` için yazılır (§8.3).

**`cache_purges`** (temizleme kuyruğu, `storage_deletions` kalıbı): `id` PK, `kind` (`url` \| `host`), `target` (URL ya da hostname), `reason`, `createdAt`, `notBefore`, `attempts`, `lastError?`. `UNIQUE (kind, target, notBefore)`, ekleme `ON CONFLICT DO NOTHING`. İndeks `(notBefore)`. Aynı hedef hem hemen hem 60 s sonra temizlensin diye iki satır taşıyabilir (§7.4).

**`cache_purge_log`** (0019, 6c-3): `id` PK, `reason`, `subject?` (≤ 200, ör. yazı başlığı · dil), `sample` (ilk hedef), `targets`, `host`, `createdAt`, `purged`, `dropped`, `lastError?`. Kuyruk satırı yeni `cache_purges.logId` ile kendi değişikliğine bağlıdır (FK yok, indeks var). Önbellek ekranının "son 50 değişiklik" listesi; ekleyen ifade en yeni 200 kaydı bırakıp gerisini siler (§9, 6c-3 notları).

**`contact_messages`**: `id`, `name` (≤ 80), `email`, `company?` (≤ 120), `message` (≤ 4000), `locale`, `createdAt`, `emailedAt?`, `emailAttempts INTEGER NOT NULL DEFAULT 0`. IP ve tarayıcı bilgisi yok (hız sınırı DO'da tutulur). 365 günde silinir (günlük cron).

**`site_settings`**: `key` PK, `value` (JSON), `updatedAt`, `updatedByUserId`. Anahtarlar kodda tipli: `organization.legalName`, `organization.sameAs` (URL dizisi), `organization.logoAssetId`, `contact.recipient`, `defaultOg.{locale}`, `legal.controller` (veri sorumlusu adı, adresi, iletişim). Değerler `Schema` ile çözülür.

### 1.4 Legacy tablolarda değişiklik (yalnız izinli işlemler)

| Tablo | İşlem | NULL yedek anlamı / not |
|---|---|---|
| `posts` | `ADD COLUMN revision INTEGER` | NULL = 0. Yazı düzeyindeki alanlarda (kategori, etiketler, yazar, kapak, öne çıkan) iyimser kilit |
| `posts` | `ADD COLUMN coverAssetId TEXT REFERENCES cms_assets(id) ON DELETE SET NULL` | NULL: `coverImage` URL'si kullanılır (legacy) |
| `posts` | `ADD COLUMN updatedByUserId TEXT REFERENCES user(id) ON DELETE SET NULL` | NULL: "bilinmiyor" |
| `author_profiles` | `ADD COLUMN slug TEXT` + `CREATE UNIQUE INDEX author_profiles_slug_uq ON author_profiles(slug)` | NULL: yazar sayfası yok, `Person` JSON-LD'de `url` atlanır. Yeni sütun tamamen NULL olduğu için benzersiz indeks legacy veride çakışmaz |
| `author_profiles` | `ADD COLUMN avatarAssetId TEXT REFERENCES cms_assets(id) ON DELETE SET NULL` | NULL: `avatarUrl` kullanılır, o da yoksa baş harfler |
| `user` | `CREATE TRIGGER user_delete_guard_author BEFORE DELETE ON user WHEN EXISTS (SELECT 1 FROM posts WHERE authorId = OLD.id) BEGIN SELECT RAISE(ABORT, 'author_has_posts'); END` | Legacy admin panelinden yazar silinirse işlem hata verir. İstenen davranış budur: yazılar sessizce silinmez |
| `account` | `CREATE TRIGGER account_delete_guard_author BEFORE DELETE ON account WHEN EXISTS (SELECT 1 FROM posts WHERE authorId = OLD.userId) BEGIN SELECT RAISE(ABORT, 'author_has_posts'); END` | better-auth 1.4.7 `internalAdapter.deleteUser` (legacy `admin.removeUser` da bunu çağırır) sırayla `session`, `account`, `user` siler, transaction yok. `account` korunmazsa yazarın giriş yöntemleri silinir, `user` satırı kalır. Bu trigger'la yalnız oturumlar silinir (kullanıcı çıkış yapmış olur), hesap ve kullanıcı yerinde kalır. Yan etki: yazar bir giriş yöntemini (ör. Google bağlantısı) kaldıramaz; yazarlar yalnız platform adminleri olduğu için kabul edilir |
| indeksler | `post_translations(locale, publishedAt DESC)`, `posts(status, publishedAt)` (benzersiz değil) | Liste ve sitemap sorguları |

**Yeni kodda silme.** Rewrite'ta `deleteUser` kapalı (`authOptions.ts`, 08 §2). Faz 7'nin hesap silme akışı SDK'yı çağırmadan önce `posts` sorgular ve yazısı olan kullanıcıyı `AuthorHasPosts` (409) ile reddeder: "Önce yazılarını başka bir yazara devret." Trigger'lar ikinci kat ve legacy yolu içindir.

`scripts/check-migrations.ts` değişmez; `0016` onun izin listesinden geçmelidir (`UPDATE`, `DELETE`, `INSERT … SELECT` kopyası migration'da yok). Ek test: 0016 uygulandıktan sonra legacy'nin yazdığı her `posts`/`author_profiles` şekli hâlâ başarılı. Legacy `POST /api/blog` gövdeyi aynen yazdığı için fixture yeni sütunları **içermeyen** satırla koşar. Trigger testi gerçek silme sırasıyla koşar: memory D1 üzerinde kurulan better-auth (`Auth.init.test` kalıbı) `internalAdapter.deleteUser` ile yazarı siler. Beklenen: hata, `user` ve `account` satırları yerinde, `posts` yerinde. Yazısı olmayan kullanıcıda üç tablo da temizlenir. Ayrıca `account` satırını tek başına silmek de yazar için reddedilir.

### 1.5 Mevcut yazıların `en` çevirisine geçişi

**Karar.** Kopya migration'da değil, cutover'da yapılır. O zamana kadar okuma tarafında bir yedek kural çalışır.

1. **Okuma yedeği yok.** Genel programlar yalnız `post_translations`'tan okur. `en` satırı olmayan yazı genel tarafta yoktur (404). Böylece genel istek hiçbir zaman markdown çevirmez (§7.5). Staging'de legacy biçimli örnek yazılar yüklendikten hemen sonra aynı script staging D1'e karşı koşar; production'da cutover'da, trafik yeni Worker'a geçmeden önce. Cutover kapısı: yayındaki `posts` sayısı = `en` çeviri satırı sayısı, değilse geçiş durur.
2. **Cutover adımı (`materializeLegacyTranslations`, script).** Yazımlar dondurulmuşken, production kopyasında provadan sonra koşar (08 §3 sırasının içinde): her yazı için `INSERT … ON CONFLICT (postId, locale) DO NOTHING` ile `en` satırı yazılır, `contentHtml`/`toc`/`readTimeMin` §4.3 çeviricisinden üretilir. İdempotent. Sonuç raporu: yazı sayısı, kopyalanan satır, ham HTML içeren yazılar (§4.3, kaçışlanan etiketlerin listesi), kuraldışı slug'lar. Rapor kullanıcıya gösterilir; ham HTML'li yazı varsa yayına ayrı onay gelir.
3. **Ayna kuralı.** Cutover'dan sonra admin `en` çevirisini yayınladığında aynı `db.batch` içinde `posts.slug/title/excerpt/content/metaTitle/metaDescription/keywords/readTime/status/publishedAt/updatedAt` da yazılır. `updatePostMeta` kapak değiştirince `posts.coverImage` da `/api/blog/image/{encodeURIComponent(r2Key)}` olarak yazılır; kapak kaldırılınca `NULL`. Yeni yazı oluşturmak da `posts`'un zorunlu legacy sütunlarını doldurur (`category` boşsa `general`, `slug` geçici `draft-{postId}`, gerçek slug'ı rezerve etmez). Böylece eski Worker sürümüne geri dönüşte (Faz 9 geri dönüş planı) blog, kapaklar ve içerik görselleri çalışır: içerik görselleri zaten legacy URL biçimindedir (§7.3).
   - **Slug denetimi.** `posts.slug` legacy'de tablo genelinde `UNIQUE`. `en` slug'ı yayında yalnız `post_translations(en)` ile değil, diğer yazıların `posts.slug` değeriyle de karşılaştırılır (taslaklar ve `en` satırı olmayan legacy yazılar dahil). Çakışma `SlugConflict` döner; denetim olmasa batch `UNIQUE` hatasıyla `DbError` olurdu.
4. **Geri dönüşten sonra yeniden ileri.** Legacy geri dönüş sırasında `posts`'u değiştirdiyse, `materializeLegacyTranslations --source-wins` yalnız `posts.updatedAt > post_translations.updatedAt` olan `en` satırlarını günceller. Aynı script, ayrı bayrak.
5. **Yazarlar.** `author_profiles.slug` cutover adımında addan üretilir (§4.2, çakışmada `-2`). `bio`/`role` `en` yedeği olarak okunur; ayna kuralı yazarda da geçerli.

- **Gerekçe.** `0016` cutover'dan önce production'a uygulanabilir (09 §1.3). Migration içinde kopya, legacy'nin sonradan yazdığı yazıları kaçırır ve iki kaynak oluşturur. Script tek ve idempotenttir; Node'da koştuğu için uzun yazının çevirisi Worker CPU sınırına takılmaz. Yeni Worker production'a cutover'dan önce hizmet vermediği için okuma yedeğine gerek yoktur.
- **Alternatif.** `posts`'a dil sütunları eklemek ya da `posts`'u yeniden oluşturmak. İlki tabloyu şişirir; ikincisi yasak (`__new_` kopya, 08 §3).

## 2. Görünürlük kuralları

- Bir yazı `L` dilinde yayındadır: `posts.status = 'published'` **ve** `post_translations(post, L)` var **ve** (`L = 'en'` ya da `en` de yayında). `en` yayında değilse hiçbir dil yayında olamaz (K3). Böylece `x-default` her zaman vardır ve ayna kuralı tutarlı kalır.
- `en` yayından kaldırılınca `posts.status = 'draft'` olur, tüm dillerin URL'leri 404 döner.
- **Arşiv:** `posts.status = 'archived'` → tüm dillerin URL'leri **410** döner, sitemap ve listelerden çıkar. Arşivden çıkarılınca eski hâline döner.
- Taslak hiçbir genel uçta görünmez. Önizleme yalnız admin rotasında (§7.2).
- Bir sayfa (`pageKey`) `L` dilinde dizine açıktır: `page_seo(pageKey, L).live = 1`. `en` her zaman açık. Kapalı dilde sayfa yine çizilir (İngilizce yedek metinlerle), ama canonical `en` sürümünü gösterir, hreflang listesinde ve sitemap'te yer almaz (§6.2).

## 3. Programlar, uçlar ve servisler

### 3.1 Genel (önbellekli SSR, oturumsuz)

`src/server/programs/cms/public.ts`. Route loader'ları `createServerFn` üzerinden `#/server/http/entry.cms`'i dinamik `import()` ile yükler (CLAUDE.md kuralı). Her program sayfa başına en çok 3 D1 sorgusu yapar (`db.batch` ile tek gidiş). Free planda çağrı başına 50 D1 sorgusu sınırı var.

| Program | Girdi → çıktı | Hata etiketleri |
|---|---|---|
| `getPublicPage` | `pageKey, locale` → `{ texts, seo, alternates, canonical, live }` | `PageUnavailable` |
| `listPublicPosts` | `locale, page` → `{ cards, total, alternates }` (12 kart/sayfa, öne çıkan en üstte) | `PageUnavailable` (sayfa aralık dışı) |
| `getPublicPost` | `locale, slug` → `PostView` \| `Redirect(url)` | `PostUnavailable` (404), `PostGone` (410) |
| `getPublicAuthor` | `locale, slug` → `{ author, posts, alternates }` | `AuthorUnavailable` |
| `getLegalDocument` | `kind, locale` → en güncel yayınlanmış sürüm (+ sürüm listesi) | `LegalUnavailable` |
| `buildSitemapIndex`, `buildSitemap(locale)` | → XML | — |
| `buildRss(locale)` | → RSS 2.0 (son 20 yazı) | — |
| `buildLlmsTxt` | → metin | — |
| `buildRobotsTxt` | `appEnv` → metin | — |
| `submitContactMessage` | `name, email, company?, message, locale, turnstileToken` → `void`. `name` ve `email` CR/LF içeremez (`email` `Reply-To` başlığına girer), `Schema` reddeder | `CaptchaFailed`, `RateLimitExceeded`, `ValidationError`, `EmailError` (mesaj yine kaydedilir, `emailedAt` boş kalır, saatlik cron çalışma başına en çok 5 mesajı yeniden dener; `emailAttempts` 5'e ulaşınca durur ve Ayarlar ekranında "N mesaj iletilemedi" görünür) |

`PostView` = başlık, özet, `contentHtml`, `toc`, okuma süresi, kapak (URL, boyut, alt), yazar (ad, slug, görsel, bio, unvan), tarih, kategori, ilgili yazılar (aynı dilde, kategori + etiket puanı, legacy algoritması, en çok 3), `alternates` (yayında olan diller ve URL'leri). İlgili yazılar yayında hesaplanmaz; liste küçük olduğu için sorguda sıralanır.

### 3.2 Admin (yalnız platform admini)

`POST /api/cms/<operation>` dağıtıcısı (`http/cms.ts`, `entry.cms.ts`). `/api/app` ile aynı katmanlar: CSRF (`http/csrf.ts`), oturum, hız sınırı (`cmsWrite`), `Schema`, `private, no-store`. Ek olarak `requirePlatformAdmin`: oturum özetine `platformRole` (`user.role = 'admin'`, better-auth admin eklentisinin legacy alanı) eklenir; karar `permissions.ts`'te `canManageContent(session)` olarak tek yerde durur: `platformRole = 'admin'` **ve** `accountStatus = 'active'` (askıya alınmış değil) **ve** `emailVerified`. Üçü de `SessionSummary`'de var. Biri eksikse 403 `PermissionDenied`, oturum yoksa 401. Test üç koşulun her birini ayrı ayrı düşürür.

| Program | Girdi → çıktı | Hata etiketleri (ortak `DbError`, `ValidationError`, `RateLimitExceeded`, `PermissionDenied` hariç) |
|---|---|---|
| `listPostsAdmin` | `status?, missingLocale?, q?, cursor` → satırlar (dil kapsaması, taslak var mı, görüntülenme) | — |
| `getPostAdmin` | `postId` → yazı + her dil için yayın ve taslak | `PostUnavailable` |
| `createPost` | `title` (en) → `postId` | — |
| `saveDraft` | `postId, locale, fields, revision` → `{ revision }` | `PostUnavailable`, `ContentConflict` (409) |
| `updatePostMeta` | `postId, category, tags, authorId, coverAssetId, featured, revision` | `ContentConflict`, `AuthorUnavailable`, `AssetUnavailable` |
| `previewDraft` | `postId, locale` → `PostView` (taslaktan) | `PostUnavailable` |
| `publishTranslation` | `postId, locale, revision` → `{ urls, purge }` | `ContentConflict`, `SlugConflict` (409), `PublishBlocked` (422: `en` yayında değil, zorunlu alan eksik) |
| `unpublishTranslation` | `postId, locale` → `{ urls, purge }` | `PublishBlocked` (`en` kaldırılırken diğer diller yayındaysa onay bayrağı ister) |
| `archivePost`, `restorePost` | `postId` → `{ urls, purge }` | — |
| `deletePost` | `postId` → `void`, yalnız hiç yayınlanmamış yazı | `PublishBlocked` |
| `listAuthors`, `saveAuthor`, `saveAuthorTranslation` | yazar alanları, `userId` | `AuthorUnavailable`, `SlugConflict` |
| `listSiteTexts` | `pageKey?, locale, missingOnly?` → anahtar, kod varsayılanı, yayındaki, taslak, sınır | — |
| `saveTextDrafts` | `[{ key, locale, draftValue }]` (≤ 200) | `UnknownTextKey`, `TextTooLong`, `PlaceholderMismatch` (422) |
| `publishTexts`, `discardTextDrafts` | `pageKey \| 'shared', locale` → `{ urls, purge }` | — |
| `listPages`, `savePageSeoDraft`, `publishPageSeo` | `pageKey, locale, title, description, ogAssetId` | `UnknownPage`, `TextTooLong` |
| `setPageLive` | `pageKey, locale, live` → `{ urls, purge }` | `TranslationIncomplete` (422, eksik anahtarlar listesiyle) |
| `listLegal`, `createLegalDraft`, `saveLegalDraft`, `publishLegal` | `kind, locale, contentMd, effectiveAt, changeSummary` | `LegalImmutable` (409), `LegalUnavailable` |
| `listAssets`, `updateAssetAlt`, `deleteAsset` | — | `AssetInUse` (409). Kullanım denetimi şunları tarar: `post_translations` ve `post_drafts` (`contentMd`, `ogAssetId`), `legal_documents` (her sürümün `contentMd`'si), `page_seo` (`ogAssetId`, `draftOgAssetId`), `posts` (`coverAssetId` ve legacy `content`, `coverImage` metni), `author_profiles.avatarAssetId`, `site_settings` (`logoAssetId`, `defaultOg.*`). Metin sütunlarında hem kodlanmış URL'ye hem ham anahtara bakılır; varyant anahtarları da sayılır |
| `getSettings`, `saveSettings` | §1.3 `site_settings` anahtarları | `ValidationError` |
| `listPurges`, `drainPurges`, `purgeUrls` | — / `limit` / `urls` (yalnız kendi hostumuz) | `CacheError` |

**Yayın batch'i.** Her yayın tek `db.batch`: içerik satırları, (dil `en` ise) `posts` aynası, slug yönlendirmesi, `cache_purges` satırları (etkilenen URL'ler). Batch'ten sonra temizleme hemen denenir (§7.4). D1 yazısı temizlemeden önce gelir; temizleme başarısızsa içerik yine yayındadır, kuyrukta bekleyen URL'ler admin ekranında görünür.

**İkili uçlar.**

| Uç | Kim | Ne yapar |
|---|---|---|
| `POST /api/cms/assets` | platform admini, CSRF | Gövde ≤ 5 MB görsel (istemci önceden küçültür, §7.3). Sihirli baytlar (PNG, JPEG, WebP, GIF, AVIF), boyut başlıktan okunur (≤ 4096 px), SHA-256 ile tekilleştirme. SVG ve diğer türler 415. R2'ye `put` (`httpMetadata.contentType` doğru MIME ile), sonra `cms_assets` satırı. Varyant ikinci istekle (`?variant=800&of={id}`) |
| `GET /api/blog/image/{key}` | herkes | **Tek görsel ucu**, eski ve yeni görseller için. Yalnız `blog/` öneki, R2 akışı, `public, max-age=31536000, immutable`, `nosniff`, `Content-Security-Policy: sandbox`, MIME R2 `httpMetadata.contentType`'tan (legacy uç da buradan okur; yükleme bunu yazar). Yalnız GET. Ayrı bir `/media/...` ucu yok: legacy Worker onu tanımaz ve geri dönüşte görseller kırılırdı |
| `POST /api/contact` | herkes | CSRF (Origin), Turnstile (`contact` eylemi), hız sınırı (IP başına saatte 5), `Schema` |

**Yeni tagged error'lar ve durumlar** (`respond.ts` `STATUS`, tam eşleme): `PageUnavailable` 404, `PostUnavailable` 404, `PostGone` 410, `AuthorUnavailable` 404, `LegalUnavailable` 404, `AssetUnavailable` 404, `UnknownPage` 404, `ContentConflict` 409, `SlugConflict` 409, `AssetInUse` 409, `LegalImmutable` 409, `PublishBlocked` 422, `TranslationIncomplete` 422, `UnknownTextKey` 422, `TextTooLong` 422, `PlaceholderMismatch` 422, `InvalidAsset` 422. `CacheError` admin uçlarında 502 olarak döner, genel sayfalarda hiç dönmez.

### 3.3 Servisler

| Servis | Faz 6'daki rolü | Değişiklik |
|---|---|---|
| `Db` | tüm tablolar | yok. `Db.memory` 0016 dahil tüm migration'larla |
| `Storage` | `blog/` görselleri: `put`, `get`, `head` | yok |
| `Cache` | yayında temizleme (`purge`, yeni `purgeHost`) | yapılandırma yoksa `CacheError` (kural 2). `purge` URL listesini, `purgeHost` hostname'i yalnız `siteUrl` hostuyla kabul eder. Yerel `cache.delete` kalkar, çağrı başına 100 URL (§7.4) |
| `EdgeCache` (yeni, **Effect'siz**) | isabet yolu: `match`, `put`, anahtar (`BUILD_ID` ekiyle), `sanitizeForSsr` | `services/EdgeCache.ts`. `D1Health` gibi bilinçli istisna (CLAUDE.md'ye eklenir): isabette Effect, Drizzle ve router yüklenmez |
| `AppConfig` | `siteUrl`, `appEnv`, `cachePurge`, `turnstile` | ek: `contactRecipient` (yoksa iletişim formu `ConfigError` ile kapalı) |
| `Auth` | oturum özeti | `SessionSummary.platformRole` (`'admin' \| 'user'`), aynı sorgudan |
| `Email` | iletişim mesajı | şablon `emails/contact.ts` (düz metin, kullanıcı girdisi kaçışlı, `Reply-To` gönderen) |
| `Turnstile`, `RateLimit` | iletişim, görsel yükleme, admin yazımları | yeni eylemler: `contact`, `cmsWrite`, `cmsAsset` |

Markdown çeviricisi, slug, metin çözümleyici, SEO kurucuları ve `affectedUrls` saf modüllerdir (`src/server/cms/*.ts`, `src/shared/seo/*.ts`), servis değildir. `Entitlements` ve `Billing` CMS'e girmez (D2: CMS workspace bilmez).

## 4. İçerik işleme

### 4.1 Editör ve biçim

**Karar.** Kaynak biçim markdown (GFM: tablo, görev listesi, üstü çizili) olarak kalır. Admin editörü CodeMirror 6 (markdown modu), `/admin/cms` chunk'ında tembel yüklenir. Önizleme sunucudaki aynı çeviricinin çıktısıdır (`previewDraft`), istemcide ayrı çevirici yok.

- **Gerekçe.** Legacy içerik markdown. Tek çevirici, önizleme ile yayının farklı görünmesini engeller. `@uiw/react-md-editor` hem ağır hem de yayın sayfasına da giriyordu (legacy `blog.$slug.tsx` editör paketini okuyucuya yüklüyordu).
- **Alternatif.** Blok editör (TipTap/Lexical) ve JSON içerik: legacy içeriği dönüştürme gerektirir, reddedildi.

### 4.2 Slug

`^[a-z0-9]+(?:-[a-z0-9]+)*$`, ≤ 96 karakter. Başlıktan üretilir: küçük harf, Türkçe/Almanca/İspanyolca/Fransızca harf eşlemesi (`ı→i`, `ğ→g`, `ş→s`, `ç→c`, `ö→o`, `ü→u`, `ß→ss`, `ñ→n`, aksanlar düşer), diğer her şey `-`. Ayrılmış: `page`, `rss.xml`. Legacy slug kurala uymasa da okunur ve değiştirilmedikçe korunur. Değişen slug `post_slug_redirects`'e yazılır.

### 4.3 Güvenli çeviri (`renderMarkdown`)

**Karar.** `mdast-util-from-markdown` + `micromark-extension-gfm`/`mdast-util-gfm` ile sözdizimi ağacı, ağaç üzerinde son işlem, sonra `mdast-util-to-hast` (ham HTML **kapalı**: HTML düğümleri kaçışlanmış metin olur) ve `hast-util-to-html`. Son işlem (dizgi üzerinde değil, ağaçta):

- Başlıklara `id` (slug kuralı, sayfa içinde tekil) ve `toc` çıkarımı (h2–h3).
- Bağlantılar: yalnız `https:`, `mailto:` ve göreli. Dış bağlantıya `rel="noopener"`; `nofollow` yok (editoryal içerik).
- Görseller: yalnız `/api/blog/image/...` ya da `https://viz-cad.com/...`. Diğer görsel adresi metin bağlantısına çevrilir ve kayıtta uyarı döner. `loading="lazy"`, `decoding="async"`, `cms_assets`'ten (URL'deki anahtar çözülüp `r2Key` ile) bilinen `width`/`height` (CLS), varyant varsa `srcset`.
- Kod blokları: sözdizimi renklendirmesi yok (ilk sürüm), `<pre><code class="language-x">`.
- Okuma süresi: kelime / dil hızı (en 230, tr 190, de 200, es 220, fr 210 kelime/dk), en az 1.

`contentHtml` kayıtta üretilir, SSR hiç markdown çevirmez (Free plan CPU, §7.5). Çevirici saftır ve sabit girdide sabit çıktı verir (test). Legacy içerikte ham HTML varsa kaçışlanmış metin olarak görünür; cutover raporu bunları listeler (§1.5 adım 2).

- **Gerekçe.** Admin tek yazar olsa da oturumu çalınan bir admin hesabının tüm ziyaretçilere betik basması kabul edilemez. HTML'i kapatmak ayrı bir temizleyici (DOMPurify, sanitize-html) çalıştırmaktan hem daha güvenli hem Worker'da daha ucuzdur.
- **Alternatif.** `marked` + `sanitize-html`: iki kütüphane, temizleyici Worker'da CPU harcar. Reddedildi. Çeviri yalnız önizlemede, yayında (admin isteği) ve cutover script'inde çalışır; genel sayfa isteğinde hiç çalışmaz (§1.5). Admin isteğindeki maliyet 6a CPU kapısıyla ölçülür (§7.5).

## 5. Site metinleri

### 5.1 Kayıt (kodda, tipli)

`src/i18n/marketing.ts`: CMS'ten değiştirilebilen her anahtar burada İngilizce varsayılanıyla tanımlıdır. Her anahtarın kaydında `page` (`landing`, `pricing`, `faq`, `contact`, `blog`, `legal`, `shared` = üst çubuk ve alt bilgi), `maxLength` ve izinli parametreler (`{count}`) vardır. Anahtar adı tipli olduğu için yazım hatası derleme hatasıdır (D3). Kodda Türkçe çeviri de bulunabilir (mevcut `app.ts`/`files.ts` kalıbı).

SSS ilk sürümde sabit bir anahtar listesidir (`faq.items` = kodda sıralı kimlikler, her biri `faq.{id}.q` ve `faq.{id}.a`). Admin metni değiştirir; soru eklemek kod değişikliğidir. Bir dilde sorusu boş kalan madde o dilde gizlenir.

**Kapsam (K4).** Yalnız genel sayfaların metinleri: landing, fiyatlandırma, SSS, iletişim, blog arayüzü, yasal sayfa kabuğu, üst çubuk ve alt bilgi, `llms.txt` özeti. Uygulama içi metinler (`auth.*`, `files.*`, `viewer.*`) kodda kalır.

### 5.2 Çözümleme sırası

`resolveText(key, locale)`: `site_texts[locale].value` → kod[`locale`] → `site_texts['en'].value` → kod[`en`]. Parametreli metinde parametre kümesi İngilizce varsayılanla aynı olmalıdır; değilse kayıt `PlaceholderMismatch` ile reddedilir. Metin düz metindir; HTML ve markdown yok. Bağlantı gereken yerler kodda bileşen olarak kurulur, metin yalnız etiketi verir.

Bir dilin metni İngilizce metinden eski kaldığında (`site_texts[en].publishedAt > site_texts[L].publishedAt`) admin tablosunda "İngilizce sonradan değişti" işareti çıkar.

### 5.3 Taslak ve yayın

Kayıt `draftValue`'ya yazar. "Yayınla" bir sayfa grubunun bir dildeki tüm taslaklarını tek batch'te `value`'ya taşır ve etkilenen URL'leri kuyruğa yazar. Önizleme (`/admin/cms/preview/page/{pageKey}/{locale}`) taslakları gösterir. Böylece birden çok değişiklik tek temizlemeyle yayınlanır.

## 6. SEO

### 6.1 Ortak `<head>` kurucusu

`src/shared/seo/head.ts` (saf, istemci ve sunucuda aynı). Route `head()` loader verisinden şunu üretir:

| Etiket | Kural |
|---|---|
| `<html lang>` | URL'deki dil. Kök belge SSR'da doğru `lang` ile çizilir (bugün istemcide ayarlanıyor) |
| `title` | `page_seo.title` → sayfa varsayılanı. Yazıda `metaTitle` → `title`, sonuna ` · VizCad Blog`. ≤ 60 karakter uyarısı adminde |
| `description` | `page_seo.description` / `metaDescription` → özet. ≤ 160 uyarısı |
| `canonical` | Mutlak, `siteUrl` + yol, sorgu dizgisi yok. Yayındaki dilde kendisi, kapalı dilde `en` sürümü |
| `alternate hreflang` | Yayında olan her dil için bir satır + `x-default` (`en`). Her sayfa kendini de listeler. Kapalı dil sayfası hiç hreflang basmaz |
| `robots` | Pazarlama: yok (varsayılan index). Uygulama rotaları, admin, önizleme, `/s/*`, giriş ekranları: `noindex, nofollow` meta **ve** `X-Robots-Tag` başlığı. Staging'de her yanıtta `X-Robots-Tag: noindex, nofollow` |
| Open Graph | `og:type` (`website` / `article`), `og:url` = canonical, `og:title`, `og:description`, `og:image` (mutlak, 1200×630, `og:image:width/height/alt`), `og:site_name`, `og:locale` (`en_US`, `tr_TR`, `de_DE`, `es_ES`, `fr_FR`) ve yayındaki diğer diller için `og:locale:alternate`. Yazıda `article:published_time`, `article:modified_time`, `article:author` (yazar sayfası URL'si), `article:section` |
| X | `twitter:card = summary_large_image`, `twitter:site` `site_settings`'ten |
| JSON-LD | §6.3 |

### 6.2 Kapalı dil sayfası ve yinelenen içerik

Bir sayfa `L` dilinde `live = 0` ise sayfa İngilizce yedekle çizilir: kullanıcı kırık sayfa görmez, ama arama motoru bunu `en` sürümünün kopyası olarak görür. Bu yüzden canonical `en`'i gösterir, sayfa hreflang'e ve sitemap'e girmez, iç bağlantılar (dil seçici hariç) bu sayfaya gitmez. `noindex` konmaz; canonical ile `noindex` birlikte çelişen sinyaldir.

`setPageLive(L, true)` sayfanın tüm zorunlu anahtarları `L` dilinde (D1 ya da kod) varsa geçer, yoksa eksik listesiyle `TranslationIncomplete`. Yazıda dilin varlığı zaten çeviri satırıdır; bu kural yalnız sayfalar içindir.

### 6.3 JSON-LD

`src/shared/seo/jsonld.ts`, her biri saf fonksiyon, `@id`'ler sabit (`{siteUrl}/#organization`, `{siteUrl}/#website`, `{yazar URL'si}#person`). Serileştirme `JSON.stringify` sonrası üç değiştirme: `<` → `\u003c`, `>` → `\u003e`, `&` → `\u0026` (altı karakterlik JSON Unicode kaçışları; çıktı geçerli JSON kalır ve `JSON.parse` aynı değeri verir). Test: başlığı `</script><script>alert(1)</script>` olan yazının çıktısında `</script` ve `<` hiç geçmez, `JSON.parse` başlığı aynen geri verir.

| Sayfa | Türler | Not |
|---|---|---|
| Landing | `Organization` (ad, `url`, `logo`, `sameAs`, `legalName` ayardan), `WebSite` (`inLanguage`, `publisher` → org), `SoftwareApplication` (`name`, `applicationCategory: BusinessApplication`, `operatingSystem: Web`, `url`) | `offers` yalnız Faz 8'de gerçek fiyat gelince. Uydurma `aggregateRating` hiçbir zaman yok |
| Fiyatlandırma | `SoftwareApplication` + `offers` (Faz 8) | Faz 6'da iskelet, `offers` yok |
| Yazı | `BlogPosting` (`headline`, `description`, `image` [1200 px genişlik], `datePublished`, `dateModified`, `inLanguage`, `author` → `Person` `@id`, `publisher` → org `@id`, `mainEntityOfPage`, `isPartOf` → `Blog`), `BreadcrumbList` (Ana sayfa › Blog › yazı) | Legacy kırıntıdaki `?category=` bağlantısı kalkar |
| Blog listesi | `Blog` (`blogPost`: sayfadaki yazılar, yalnız `@id` + `headline` + `url`) | |
| Yazar | `ProfilePage` + `mainEntity: Person` (`name`, `jobTitle`, `image`, `description`, `sameAs`, `url`) | D5 (E-E-A-T) |
| SSS | `FAQPage` | Google zengin sonucu bu tür siteler için 2023'ten beri göstermiyor; işaretleme yine geçerli, sohbet motorları okuyor. Vaat değil |
| Yasal | `BreadcrumbList` | |

### 6.4 Sitemap

- `/sitemap.xml` = sitemap dizini (Search Console'daki kayıtlı adres korunur) → `/sitemaps/{locale}.xml`, her dil için bir dosya.
- Her `<url>`: `loc`, gerçek `lastmod` (yazıda çevirinin `updatedAt`'i, sayfada `page_seo` ve sayfa metinlerinin en yeni `publishedAt`'i), ve yayındaki her dil + `x-default` için `xhtml:link rel="alternate" hreflang`. `changefreq`/`priority` yok (arama motorları yok sayıyor).
- Yalnız dizine açık URL'ler: yayındaki yazılar, `live` sayfalar, yazısı olan yazarlar, yasal sayfalar. Sayfalanmış blog listeleri (`/blog/page/2`) girmez.
- XML kaçışı (`&`, `<`, `'`, `"`) tek fonksiyonda. 50.000 URL sınırı uzak; tek dosyada kalır.

### 6.5 robots.txt

Kodda üretilir (`buildRobotsTxt`), statik `public/robots.txt` silinir.

- **Production:** `User-agent: *` → `Allow: /`, `Allow: /api/blog/image/`; `Disallow: /app`, `/admin`, `/api/`, `/s/`, `/dev/`, `/onboarding`, `/invite/`, `/guest-invite/`; `Sitemap: https://viz-cad.com/sitemap.xml`. Uygulama rotaları ayrıca `X-Robots-Tag: noindex` gönderir. Giriş/kayıt sayfaları taranabilir ama `noindex`. Blog görselleri `/api/` altında olduğu için `Allow: /api/blog/image/` şarttır; en uzun eşleşen kural kazandığından bu satır `Disallow: /api/`'yi o önek için geçersiz kılar, yoksa yazı görselleri ve OG görselleri taranmaz. Legacy dosyadaki `/src/`, `/node_modules/` gibi satırlar kalkar (öyle yollar yok).
- **Yapay zekâ tarayıcıları (K11):** GPTBot, ClaudeBot, PerplexityBot, Google-Extended için aynı kurallar: pazarlama ve blog açık, uygulama kapalı. Cloudflare zone'undaki "AI botlarını engelle" ve "Managed robots.txt" ayarları bu dosyanın önüne geçebilir; 6a'da salt okunur kontrol edilir, değişiklik kullanıcı onayıyla.
- **Staging:** `User-agent: *` → `Disallow: /` ve her yanıtta `X-Robots-Tag`. Statik dosyalar (Workers Static Assets) Worker'dan geçmez, bu yüzden staging build'i `dist/client/_headers` dosyasına `/*` → `X-Robots-Tag: noindex, nofollow` yazar. Production build bu dosyayı yazmaz (Vite eklentisi, `CLOUDFLARE_ENV`'e göre; `vite.config.ts`'teki mevcut ayrım). Test: staging build çıktısında `_headers` var ve bu satırı içeriyor, production çıktısında yok.

### 6.6 llms.txt

`/llms.txt`, llmstxt.org biçimi, İngilizce: `# VizCad`, `>` ile tek paragraf özet (`llms.summary` site metni), "Product" bölümünde landing, fiyatlandırma, SSS, yasal sayfaların bağlantıları ve tek satır açıklamaları, "Blog" bölümünde son 30 yayındaki `en` yazının başlık + URL + özeti, "Languages" bölümünde dil ana sayfaları. Yalnız gerçekten var olan özellikler (03 §6: olmayanı vaat etme). Yayında temizlenen URL listesinde. `llms-full.txt` ilk sürümde yok.

### 6.7 RSS

`/blog/rss.xml` ve `/{locale}/blog/rss.xml`, RSS 2.0, son 20 yazı, `description` = özet (tam içerik yok). Blog sayfalarının `<head>`'inde `alternate type="application/rss+xml"`.

### 6.8 OG görselleri

- **Karar.** Worker OG görseli üretmez. Sırayla: çevirinin `ogAssetId`'si → yazının kapağı (≥ 1200 px genişlik şartı, yoksa uyarı) → admin tarayıcısında şablondan üretilmiş kart → `site_settings.defaultOg.{locale}`.
- **Şablon kart:** yazı kaydedilirken kapak yoksa editör, `OffscreenCanvas` üzerinde 1200×630 kart çizer (logo, başlık, dil, marka rengi, Figtree; gradyan yok). WebP olarak `POST /api/cms/assets`'e yüklenir ve `ogAssetId` olur. Başlık değişince yeniden üretilir. Aynı kalıp sayfa SEO'sunda da var.
- **Gerekçe.** Satori + resvg WASM'ı Worker'da çalıştırmak Free plandaki 10 ms CPU sınırını aşar. Küçük resim ve GLB'de olduğu gibi üretimi tarayıcı yapar, sunucu doğrular (09, 11 kalıbı).
- **Alternatif.** Build anında her sayfaya PNG: içerik adminden değiştiği için build eskir (D4 ile aynı gerekçe). Reddedildi.

### 6.9 Yönlendirmeler (301)

| Eski | Yeni |
|---|---|
| `/ModelSnap`, `/modelsnap` | `/` (stüdyo Çıktı sekmesi taşınmadı, D15; K12) |
| `/author/{userId}` (legacy JSON-LD'deki ölü bağlantı) | `/authors/{slug}` ya da `/blog` |
| `/en/...` | önek olmadan |
| `/dashboard` | `/app` |
| `/file/{id}` | `/app/files/{id}` (yeni dosya rotası `src/routes/app.files.$id.tsx`) |
| `/login` | `/sign-in` (sorgu atılır) |
| `/signup` | `/sign-up` (sorgu atılır; legacy davet e-postalarındaki `?invite=…` dahil. Bekleyen legacy davetlerin nasıl karşılanacağı 08'in geçiş adımına aittir, bu yönlendirmeye değil) |
| `/blog/{eski slug}` | `post_slug_redirects` ile güncel slug |

`/blog?category=x` yönlendirilmez: pazarlama sayfaları sorgu dizgisini hiç okumaz ve `/blog` yanıtını verir (canonical sorgusuz, §7.1). Yönlendirme yanıtı sorguya bağlı olacağı için önbellek anahtarını zehirlerdi.

Bugün `src/`'de yalnız `/shared/{token}` → `/s/{token}` var (302, `http/legacyRedirect.ts`, `routes/shared/$token.ts`). `/dashboard` ve `/file/*` yönlendirmesi yok (doğrulandı). 09 §1.5 adım 7 bunları `/files/$id` ve `/files` hedefiyle sayıyor, ama yeni rotalar `/app` altında: hedefler yukarıdaki tablodaki gibidir. `/app` yeni uygulamanın kendi yoludur; legacy'deki tek başına stüdyo `/app` sayfası taşınmadı (D15), yönlendirme gerekmez. Uygulama ve giriş yönlendirmeleri (`/dashboard`, `/file/{id}`, `/login`, `/signup`) **6b'de** gelir: `legacySharedRedirect` gibi router'dan önce Worker'da cevaplanır, 301, `Cache-Control: private, no-store`, pazarlama önbelleğine girmez. `/file/{id}` yalnız tek parçalı ve `[A-Za-z0-9_-]{1,64}` kimlik kabul eder, değilse 404. Test: her satır için hedef ve durum, `/file/a/b` 404, `/signup?invite=x` → `/sign-up` sorgusuz.

## 7. SSR, edge cache ve yayında temizleme (D4)

### 7.1 İstek yolu

```
istek → src/server.ts fetch
  ├─ marketingCacheKey(request)  (saf, Effect'siz; pazarlama rotası değilse ya da yöntem GET/HEAD değilse null)
  │    null → TanStack handler (değişiklik yok)
  │
  ├─ EdgeCache.match(key) ── isabet → kopya, tarayıcı başlıklarıyla + x-vizcad-cache: hit   (Effect, router, D1 yok)
  │                          HEAD ise gövdesiz; match hatası → ıska
  │
  └─ ıska → sanitizeForSsr(request): aynı yol, sorgu yok, Cookie ve diğer başlıklar yok, yöntem GET
         → TanStack handler (SSR, loader → entry.cms → program → D1)
         └─ istek GET ve isCacheable(yanıt) → ctx.waitUntil(EdgeCache.put(key, kenar başlıklarıyla kopya))
            yanıt + x-vizcad-cache: miss   (HEAD ise gövdesiz, put hiç çağrılmaz)
```

- **Pazarlama rotaları:** `/`, dil ana sayfaları, `/blog/**`, `/authors/*`, `/pricing`, `/faq`, `/contact`, `/legal/**`, `/sitemap.xml`, `/sitemaps/*`, `/robots.txt`, `/llms.txt`, RSS. Kalıplar tek listede (`src/shared/marketingRoutes.ts`), hem `marketingCacheKey` hem `affectedUrls` bu listeyi kullanır.
- **Anahtar:** `https://{siteUrl hostu}{yol}?v={BUILD_ID}`. İsteğin sorgu dizgisi atılır (utm ve benzeri önbelleği delip CPU harcatmasın). `BUILD_ID` build anında Vite `define` ile koda gömülür (git kısa SHA + build zamanı). Deploy Cache API kayıtlarını silmez; eski kayıtlar artık var olmayan hash'li JS/CSS dosyalarına bağlanır. Her build kendi anahtar alanını kullandığı için eski HTML deploy'dan sonra bir daha eşleşmez ve `s-maxage` ile düşer. Temizleme (§7.4) URL'leri API'ye aynı `?v=` ekiyle gönderir. Yol normalleştirilmez; normalleştirme gerekiyorsa 301 verilir, 301 de önbelleğe girer.
- **Temizlenmiş istek (`sanitizeForSsr`, saf).** Iskada handler'a orijinal istek gitmez: `new Request(origin + yol, { method: 'GET', headers: { accept: 'text/html' } })`. Sorgu, `Cookie`, `Authorization`, `Accept-Language` ve diğer bütün başlıklar düşer. Böylece önbelleğe giren yanıt yalnız yola bağlıdır: sorgu ya da çerez yanıtı değiştirip (ör. bir 301 ya da oturuma özel içerik) o yolun anahtarına yazamaz. Hiçbir pazarlama sayfası sorgu dizgisi okumaz. `/blog?category=x` `/blog` ile aynı yanıtı alır (200, canonical sorgusuz), yönlendirme yok (§6.9).
- **`isCacheable`:** istek `GET`, durum 200 ya da 301, `Set-Cookie` yok, yanıtta `x-vizcad-no-store` yok. `HEAD` hiçbir zaman `put` çağırmaz: gövdesiz bir yanıt anahtarı doldurursa sonraki `GET`'ler boş sayfa alır. `HEAD` isabeti, kaydın başlıklarını gövdesiz döner. 404 ve 410 önbelleğe girmez (rastgele URL'ler önbelleği doldurmasın; 410 yalnız var olan yazı için ve D1'de ucuz).
- **Başlıklar ve ETag.** Kenar kopyası `Cache-Control: public, s-maxage=86400` (güvenlik ağı: temizleme kaçarsa en geç bir günde yenilenir) ve `ETag: W/"{BUILD_ID}.{put zamanı, base36}"` taşır. ETag ıskada üretilir, gövde hash'lenmez (CPU). Tarayıcıya giden yanıtta, ıskada da isabette de, `Cache-Control` `public, max-age=0, must-revalidate` ile değiştirilir (yayın anında görünsün) ve ETag aynen gider. İstekteki `If-None-Match` kaydın ETag'iyle eşleşiyorsa 304 (gövdesiz). Kenar kopyası ayrıca `Last-Modified` (put zamanı, saniye) taşır: Cloudflare HTML yanıtlarındaki ETag'i atıyor (6b notu). İstekte `If-None-Match` varsa yalnız o karar verir; yoksa `If-Modified-Since` ≥ `Last-Modified` ise 304. Yalnız isabet 304 döner, ıska hiçbir zaman. Farklı veri merkezleri farklı ETag üretir; bunun bedeli yalnız fazladan bir indirmedir. Görseller ve fontlar `immutable`.
- **Önbellek hatası ıskadır.** `match` istisna atarsa istek ıska yoluna gider. `put` hatası yalnız etiketle günlüğe yazılır ve yanıtı etkilemez. Bozuk önbellek sayfayı kırmaz.
- **Alternatif (deploy).** Her deploy'dan sonra hostname temizleme. Deploy yollarının hepsine (elle staging, ileride Workers Builds) bir adım ekler ve adım unutulursa site kırılır. Reddedildi. Kalan risk: kademeli dağıtım sürerken eski sürümdeki isolate'ler eski anahtarlarla hizmet verir ve o arada yapılan yayının temizliği onlara ulaşmayabilir. Pencere dağıtım süresi kadardır.
- **Pazarlama HTML'i çerez okumaz.** Üst çubukta her zaman "Giriş yap" ve "Ücretsiz başla" vardır; oturumu açık kişi `/sign-in`'den uygulamaya yönlenir (bugünkü davranış). İletişim formu Turnstile'ı istemcide yükler.
- **Önizleme ve admin** pazarlama listesinde değildir: `private, no-store`, `noindex`.
- `Cache.live.ts`'teki not geçerli: Cache API workers.dev'de çalışmaz, yalnız özel alan adında. Staging doğrulaması için §10.

### 7.2 Önizleme

`/admin/cms/preview/post/{postId}/{locale}` ve `/admin/cms/preview/page/{pageKey}/{locale}`: genel şablonun aynısı, taslak verisiyle, üstte "Önizleme · yayınlanmadı" bandı. Yalnız platform admini.

### 7.3 Görsel yükleme akışı

Editörde dosya seçilir ya da yapıştırılır → istemci `createImageBitmap` ile okur, en uzun kenar 1600 px'e küçültür, WebP'ye çevirir (Safari'de desteklenmiyorsa JPEG), ayrıca 800 px varyantı üretir → iki `POST /api/cms/assets` (ikincisi `?variant=800&of={id}`; 6c-3'te yapıldı) → editöre `![alt](/api/blog/image/blog%2Fa%2F{id}.webp)` eklenir (`encodeURIComponent(r2Key)`, legacy biçimi). Alt metin zorunlu alan olarak sorulur.

### 7.4 Temizleme

**`affectedUrls(change)`** saf fonksiyonu (`src/server/cms/affectedUrls.ts`), tam test edilir:

| Değişiklik | Temizlenen URL'ler |
|---|---|
| Yazı çevirisi yayın/kaldırma (`L`) | Yazının **tüm** dillerdeki URL'leri (hreflang listeleri değişir) + eski slug; `L` dilinde kategori ya da etiket paylaşan yayındaki yazılar (ilgili yazılar listeleri bu yazıyı gösterebilir, başlığı ya da kapağı değişmiş olabilir); `L` blog listesinin tüm sayfaları (değişiklikten önceki ve sonraki sayfa sayısının büyüğüne kadar: kaldırma listeyi kısaltırsa düşen sayfa da önbellekte); `L` RSS; yazarın tüm dillerdeki sayfası; yazının yayında olduğu **tüm** dillerin sitemap'i ve dizin (her dil sitemap'i yazının hreflang alternatiflerini listeler); `L = en` ise `/llms.txt`; landing "son yazılar" gösteriyorsa `L` landing'i |
| Arşiv/geri alma, yazı alanları (kapak, yazar, kategori, etiketler) | yukarıdakinin tüm diller için birleşimi; kategori ya da etiket değiştiyse hem eski hem yeni kategori/etiketi paylaşan yazılar |
| Sayfa metinleri/SEO (`pageKey`, `L`) | o sayfanın `L` URL'si; sayfa `live` değiştiyse o sayfanın tüm dilleri (hreflang) + **tüm** dillerin sitemap'i ve dizin (her dil sitemap'i sayfanın hreflang alternatiflerini listeler); `pageKey = landing` ise `/llms.txt` |
| `shared` metinler (üst çubuk, alt bilgi) | hostname temizliği (tek API çağrısı; URL listesi değil) |
| Yazar | yazar sayfası (tüm diller) + yazarın yazıları (tüm diller) |
| Yasal sürüm | o belgenin URL'si + `L` sitemap'i ve dizin + `/llms.txt` (yasal sayfaların bağlantıları, §6.6) |
| Ayarlar (`organization.*`, `defaultOg`) | hostname temizliği |

**Bütçe (Free plan).** Çağrı başına 50 alt istek ve 10 ms CPU. Cache API çağrıları (`match`, `put`, `delete`) da alt istek sayılır. URL temizliği API çağrısı başına en çok 100 URL alır. Hostname temizliği Free planda da var: dakikada 5 istek, 25'lik kova. Bu değerler 6a'da API yanıtlarıyla doğrulanır ve sonuç bu dokümana not edilir.

**Akış.**

1. Yayın batch'i hedefleri `cache_purges`'e yazar: URL başına bir `url` satırı, `shared` metin ve ayarlarda tek bir `host` satırı (`siteUrl` hostu). Aynı batch her hedef için gecikmeli ikinci bir satır da yazar (`notBefore = şimdi + 60 s`, aşağıda "Geç put").
2. Aynı istek vadesi gelmiş satırları hemen dener: en çok 2 API çağrısı (URL çağrısı başına 100 URL) ya da tek hostname çağrısı. Yerel `cache.delete` yok: zone temizliği yerel veri merkezi dahil hepsini kapsar, yerel silme ise URL başına bir alt istek harcar. 6a'da `Cache.live.ts`'teki yerel silme döngüsü kalkar ve `PURGE_BATCH` 30'dan 100'e çıkar.
3. Başarılı satırlar silinir. Kalan ya da vadesi gelmemiş satır varsa yanıt `{ purge: { done, queued } }` döner. Admin ekranı `drainPurges`'ı kuyruk (gecikmeli satırlar dahil) boşalana kadar çağırır ("Önbellek temizleniyor · 120/340"). Her `drainPurges` çağrısı en çok 3 API çağrısı yapar.
4. Ayrı cron (`*/10 * * * *`, `drainCachePurges`) yarım kalanı tamamlar. Bu çağrıda başka iş koşmaz: saatlik işlerle (`expireUploadSessions`, `drainStorageDeletions`) aynı çağrıyı paylaşsa CPU ve alt istek bütçesi ortak olurdu. Çalışma başına en çok 3 API çağrısı ve 300 URL. `wrangler.jsonc` `triggers`, `cron.ts` sabitleri ve `wranglerCrons.test.ts` birlikte güncellenir; production cron'ları cutover'da gelir (bugünkü kural).
5. Hostname çağrısı 429 alırsa satır kalır ve `notBefore` 60 s ileri alınır. Deneme sayısı 10'u geçen satır ekranda "başarısız" kalır ve elle yeniden denenir. Yayın bildirimi: "Yayınlandı · önbellek temizlendi: 12 URL" ya da "Yayınlandı · 3 URL temizlenemedi, yeniden denenecek" (03 §2.15).

**Geç put (yarış).** Yayından hemen önce başlamış bir ıska D1'den eski veriyi okumuş olabilir ve `put`'unu temizlemeden sonra yapar. O kayıt `s-maxage` (bir gün) boyunca eski kalırdı. Bu yüzden her hedef 60 s sonra ikinci kez temizlenir (adım 1). Iska çizimi bir saniyenin altında biter; 60 s yeterli pay bırakır. Admin sekmeyi kapatırsa ikinci temizliği cron yapar; eski içerik penceresi en kötü durumda yaklaşık 11 dakikadır. `s-maxage` kısaltılmaz, çünkü her veri merkezinde daha sık SSR Free CPU bütçesine ters düşer.

- Hostname temizliği yalnız `shared` metin ve ayarlarda kullanılır. `purge_everything` hiç kullanılmaz. Cutover'dan önce production hostu legacy siteyle ortaktır ama o dönemde production'da CMS yayını yoktur; staging yalnız kendi hostunu temizler.
- `purge` ve hostname temizliği yalnız `siteUrl` hostunu kabul eder; staging kodu production URL'si temizleyemez. Token bunu sağlamaz (§10.1), tek koruma bu denetimdir ve tam test edilir.
- **Gerekçe.** D4 kararı URL bazlı temizlemedir ve `Cache` servisi bunun için yazıldı. Kuyruk, D1 yazısı ile temizleme arasındaki tutarsızlığı görünür ve onarılabilir kılar.
- **Alternatif.** Önbellek anahtarına bir "içerik nesli" sayısı eklemek (yayında nesil artar, temizleme API'si gerekmez). Doğruluğu kolay ama her isabette nesli okumak gerekir ve tek bir değişiklik o dilin bütün önbelleğini soğutur: Free planda her veri merkezinde bir SSR dalgası. 6a ölçümünde URL temizleme güvenilmez çıkarsa yedek plan olarak kalır.

### 7.5 CPU ve performans bütçesi

Free plan: çağrı başına 10 ms CPU, 50 D1 sorgusu, 50 alt istek (kullanıcı Paid istemiyor, 07 PR #16).

| Yol | Bütçe | Nasıl |
|---|---|---|
| İsabet | ≤ 2 ms CPU | `src/server.ts`'te router'dan önce, Effect'siz |
| Iska (yazı, landing) | ≤ 8 ms CPU (ölçülecek) | `contentHtml` hazır, en çok 3 D1 sorgusu tek batch'te, bileşen ağacı sade. `wrangler` gözlem verisinden `cpuTime`: 6a'da geçici `/dev/cms-probe` sayfasıyla (6a'da yazı sayfası yok), 6b'de gerçek yazı sayfasıyla |
| Pazarlama ilk JS | ≤ 120 KB gzip | three.js landing'de yalnız görünür olunca ve dokununca (11 kalıbı). Yazı sayfasında yalnız dil seçici ve menü etkileşimli |
| Lighthouse (mobil) | Performans ≥ 90, SEO 100 (yerelde production başlıklarıyla, §11), erişilebilirlik ≥ 95, en iyi uygulamalar ≥ 95 | Figtree kendi sunucumuzdan, `preload`, `font-display: swap`; LCP görseli `fetchpriority="high"` |

Iska 10 ms'yi aşarsa sırası: ağacı sadeleştir, ilgili yazıları istemciye bırak, son çare olarak kullanıcıya Workers Paid sorulur (K6).

**6a CPU kapısı (6b ve 6c'den önce).** Admin istekleri de 10 ms sınırı altındadır. `previewDraft` ve `publishTranslation` 200 KB'a kadar markdown çevirir; `POST /api/cms/assets` 5 MB'a kadar gövdeyi okur ve SHA-256 hesaplar. İkisi de staging'de, Worker içinde (`wrangler` gözlem verisi `cpuTime`) ölçülür:

1. `renderMarkdown`: canlıdaki en uzun yazı ve 200 KB'lık sentetik en kötü girdi (uzun tablolar, çok başlık, çok bağlantı ve görsel). En uzun yazı canlı sitenin genel yazı sayfasından alınır; production D1'e komut çalışmaz.
2. Görsel ucu, 5 MB gövdeyle: okuma, sihirli bayt, boyut başlığı, SHA-256, R2 `put`.

Sınırlar sonuca göre konur ve bu dokümana yazılır: `contentMd` ve yükleme gövdesi sınırı, ölçümde 8 ms'nin altında kalan en büyük boyutun yarısına iner (200 KB ve 5 MB üst sınır olarak kalır). Adlandırılmış yedekler:

- **Markdown aşarsa:** sınır düşer; aşan yazı kaydedilirken `TextTooLong` ile reddedilir ve editör yazıyı bölmeyi önerir. Canlıdaki en uzun yazı bile sınıra sığmıyorsa (o yazı admin'de yeniden kaydedilemezdi) K6 sorulur. Cutover script'i Node'da koştuğu için bundan etkilenmez.
- **SHA-256 aşarsa:** sunucu hash'i bırakılır. Tekilleştirme R2'nin kendi hesapladığı değerle yapılır: tek parça `put` sonucundaki `etag` içeriğin MD5'idir ve Worker CPU'su harcamaz. Aynı değerli kayıt varsa yeni nesne silinir ve var olan `cms_assets` satırı döner; `sha256` sütunu `md5` olur.

**CPU kapısı sonucu (Faz 6c, yerel ölçüm; staging `cpuTime` ölçümü açık).** Ayrıntı ve sayılar "Uygulama notları · Faz 6c"te. Markdown sınırı `POST_LIMITS.contentMd = 20 KB` (`src/shared/cmsTypes.ts`), yükleme gövdesi 5 MB. Kuralın kendisi markdown için uygulanamadı: en kötü girdide 8 ms'nin altında kalan en büyük boyut yaklaşık 12 KB, yarısı 6 KB; canlıdaki en uzun yazı 13,4 KB. Bu yüzden K6 kullanıcıya sorulmalı (aşağıdaki not).

## 8. Pazarlama sayfaları ve yasal metinler

### 8.1 Sayfalar

| Sayfa | Faz 6 içeriği | Not |
|---|---|---|
| Landing | Faz 6f'de, onaylı tasarımla (Opus high, 07 Dalga 5). 6a–6e'de yer tutucu kalır | Gerçek ekran görüntüleri, hafif canlı model. Yalnız var olan özellikler (03 §6) |
| Fiyatlandırma | İskelet: ücretsiz planın gerçek limitleri (`Entitlements` varsayılanları, D21) ve iletişim çağrısı. Fiyat tablosu yok (Q10), "yakında" metni yok (03 §6) | Plan verisi Faz 8'de koddan; metinler CMS'ten |
| SSS | §5.1, `FAQPage` | |
| İletişim | Ad, e-posta, firma (isteğe bağlı), mesaj, Turnstile. Gönderilince "Mesajın ulaştı. 2 iş günü içinde dönüyoruz." (03 §2.18) | EmailJS kalkar. Kayıt + e-posta (§3.1) |
| Blog, yazı, yazar | 03 §2.17: ≤ 75 karakter satır, 17 px gövde, yazar kutusu, ilgili yazılar, içindekiler (yazının `tableOfContents` bayrağı) | JS olmadan okunur |

Görüntülenme sayacı (K7): legacy `views` artık artırılmaz, yalnız admin listesinde eski değer görünür. Trafik Cloudflare Web Analytics (çerezsiz) ile izlenir, böylece çerez bandı gerekmez.

### 8.2 Yasal sayfalar

| Belge | Diller | İçerik (taslağın iskeleti) |
|---|---|---|
| Gizlilik politikası (`privacy`) | 5 dil | Veri sorumlusu (`site_settings.legal.controller`), toplanan veriler (hesap, workspace, dosyalar ve türevleri, yorumlar, aktivite kaydı 365 gün, güvenlik kaydı IP/tarayıcı 90 gün (D21), onboarding cevapları, iletişim mesajları 365 gün), amaçlar ve hukuki dayanak, alt işleyenler, yurt dışı aktarım (Cloudflare), saklama süreleri, haklar ve başvuru yolu |
| Kullanım şartları (`terms`) | 5 dil | Hizmet tanımı, hesap, kabul edilebilir kullanım, kullanıcı içeriğinin sahipliği, paylaşım linklerinin sorumluluğu, hizmet seviyesi yok (ücretsiz plan), fesih, uygulanacak hukuk. Ödeme maddeleri Faz 8'de yeni sürümle |
| Çerez politikası (`cookies`) | 5 dil | Yalnız zorunlu çerezler (oturum, CSRF, link parola kanıtı); analitik çerezsiz. Bu yüzden onay bandı yok |
| Alt işleyenler (`subprocessors`) | 5 dil | Cloudflare (barındırma, D1, R2, e-posta), Google (isteğe bağlı giriş). B2B satış için gerekli |
| KVKK aydınlatma metni (`kvkk`) | yalnız `tr` | 6698 sayılı Kanun md. 10 başlıkları |

- Taslakları orkestratör, VizCad'in **gerçek** veri akışından (09, 11, D21) çıkarır ve "hukuki inceleme gerekli" işaretiyle `legal_documents`'a taslak olarak yazar. Yayın kullanıcının onayıyla yapılır (K10). Şirket bilgisi (Q9) gelmeden veri sorumlusu alanı boş kalır ve `publishLegal` `privacy`/`kvkk` için `PublishBlocked` döner.
- Mesafeli satış sözleşmesi, ön bilgilendirme formu ve iade koşulları ödeme sağlayıcısına bağlıdır (Q9; merchant of record bunların bir kısmını üstlenir); Faz 8'de aynı tabloyla eklenir.
- Sayfa: başlık, "Yürürlük: 1 Aralık 2026 · Sürüm 3", içindekiler, metin, önceki sürümler listesi (`/legal/privacy/v/2`, salt okunur, `noindex`).

**Taslak kararları (6e-2, 5 Aralık 2026; sahip bu kararları bize bıraktı).** Taslaklar (`server/cms/legalDrafts/*.md`) buna göre düzenlendi, en/tr eşit:

- **Yaş sınırı 18** (şartlar ve gizlilik). Türkiye'de sözleşme ehliyeti 18; tek bir sınır.
- **Oturumlar:** çıkışta satır hemen silinir (better-auth `signOut`), çıkış yapılmazsa süresi dolduktan **30 gün** sonra günlük cron siler (`programs/sessionCleanup.ts`, `SESSION_RETENTION_DAYS`, 500'lük `DELETE … WHERE id IN (SELECT … LIMIT)` turları, çalıştırma başına en çok 20 tur; transaction yok, 2 bağlı parametre).
- **Yönetici erişimi:** "kaydedilir" iddiası çıkarıldı; yalnız doğru olan yazılı: veritabanı ve depolamaya erişim birkaç yöneticiyle sınırlı.
- **Şartlar §1 ve §6:** dosyalara erişim yalnız iki durumda kalkar: hizmet kapanırsa (30 gün önceden haber, §9) ya da §6/§9 uyarınca kural ihlali veya kanun gereği. Mümkünse önce haber; haber vermeden yalnız kanun, acil güvenlik riski ya da diğer kullanıcıların korunması gerektirince.
- **Sorumluluk (§10):** kast, ağır ihmal, ölüm/bedensel zarar ve kanunun sınırlamaya izin vermediği hâllerde sınırsız; diğer hâllerde öngörülebilir tipik zarar, dolaylı zarar yok, yıllık toplam tavan = son 12 ayda ödenen tutar ile 100 avrodan yüksek olanı. 6502 sayılı Kanun ve kullanıcının ülkesindeki emredici tüketici hakları saklı.
- **Cloudflare çerezleri:** `curl -sI` ile staging ve üretim ana sayfa ve giriş sayfasında hiç `set-cookie` yok (5 Aralık 2026). Politika bunu ve bot koruması devreye girerse konabilecek zorunlu `__cf_bm` (30 dk) ve `cf_clearance` (genellikle 30 dk) çerezlerini anlatır.
- **Konum ve yedek:** `wrangler d1 info` ve `wrangler r2 bucket info` (salt okunur): üretim ve staging D1 ile R2 `EEUR` (Doğu Avrupa) bölgesinde, `jurisdiction` yok. D1 Time Travel Workers Free'de 7 gün (bugünkü plan; Paid'e geçilirse 30 gün, metin o zaman güncellenmeli); R2'nin yedeği yok, metinde açıkça yazılı. Şartlar §4'teki "yedekleriz" ifadesi buna göre düzeltildi.
- **Aktarım:** AB/AEA/BK için Cloudflare veri işleme ekindeki AB Standart Sözleşme Maddeleri (ve BK eki); Türkiye için KVKK md. 9 standart sözleşmesi.
- **Kalan işaretler yalnız işletmeci şirkete (Q9) bağlı olanlar:** MERSİS/KEP/VERBİS (kvkk), uygulanacak hukuk ve mahkemeler (terms), AB/BK temsilcisi (privacy), KVKK md. 9 standart sözleşmelerinin imzalanması ve 5 iş günü içinde Kurul'a bildirimi (privacy, kvkk, subprocessors), Google ile giriş için geçerli veri işleme şartları (subprocessors). DRAFT notu her metinde kalır (hukukçu incelemesi yine önerilir), bu yüzden yayın kapalı kalır; bu bilerek böyle. Test (`server/cms/legal.test.ts`): kalan her açık madde `Q9` içerir, çerez politikasında açık madde yok, 18 yaş ve 30 gün iki dilde.
- **Alt bilgi:** pazarlama alt bilgisinde Gizlilik ve Koşullar'ın yanında Çerezler (`/legal/cookies`) ve her dilde KVKK aydınlatma metni (`/tr/legal/kvkk`, `hrefLang="tr"`); metin anahtarları `shared.footer.cookies` ve `shared.footer.kvkk`, beş dil kodda.
- **Toast koruması:** `components/marketing/noToast.test.ts`, kök rota, `/{-$locale}` altındaki her rota (`size:marketing`'in ölçtüğü dal) ve `components/marketing` dosyalarının statik import kapanışında `useToast`/`ui/Toast.tsx` olmadığını doğrular (dinamik `import()` ve `import type` izlenmez).

### 8.3 Kabul kaydı

Kayıt formundaki "hesap oluşturarak kabul edersin" cümlesi (`auth.signUp.termsAgreement`) yürürlükteki `terms` ve `privacy` sürümlerine bağlanır. Kayıt başarılı olunca yürürlükte olan her belge için `legal_acceptances`'a bir satır yazılır (sürüm, dil, zaman): ikisi de yayındaysa iki satır. `privacy` Q9 gelene kadar yayınlanamadığı için o dönemde yalnız `terms` satırı yazılır. Google ile kayıtta aynı. Bu Faz 3 kayıt akışına küçük bir ektir (`Auth` hook'u, aynı batch değil; kayıt sonrası program). Mevcut kullanıcılar için kayıt yok: kabul tarihi bilinmez, yeni sürümde kabul isteme akışı Faz 8'de (ödeme şartlarıyla) gelir.

## 9. Admin CMS ekranları

Masaüstü öncelikli, mobilde tam çalışır (D14). 03 §2.15 ve §5 token'ları. Tel kafesler 6c başlamadan `design/mockups/v2/14-cms.html` olarak onaya sunulur. Kenar menüde platform admininin "İçerik" bölümü: Yazılar · Yazarlar · Sayfalar · Site metinleri · Yasal · Görseller · Önbellek.

| Ekran | Route | İçerik | Boş / hata |
|---|---|---|---|
| Yazılar | `/admin/cms/posts` | Tablo: başlık (en), durum rozeti, dil kapsaması (`EN ●` yayında, `TR ◐` taslak, `DE –` yok), yazar, son yayın, görüntülenme (legacy). Filtre: durum, "çevirisi eksik dil", arama | "Henüz yazı yok. İlk yazıyı oluştur." |
| Yazı editörü | `/admin/cms/posts/$id?locale=tr` | Üst çubuk: geri, başlık, durum, Kaydet, Önizle, Yayınla / Yayından kaldır. Dil sekmeleri (durum noktalarıyla). Sol: CodeMirror (başlık, kalın, bağlantı, görsel, kod araçları). Sağ panel sekmeleri: **Ayrıntılar** (slug, özet, kategori, etiketler, yazar, kapak, öne çıkan, içindekiler), **SEO** (meta başlık/açıklama sayaçlı, anahtar kelimeler, Google sonucu ve sosyal kart önizlemesi, OG görseli), **Çeviri** ("İngilizce 3 gün sonra güncellendi", İngilizce metni yan yana açma) | Kaydedilmemiş değişiklik uyarısı; slug çakışması alan altında; `ContentConflict`: "Başkası bu yazıyı değiştirdi. Yeniden yükle"; çeviri yok: "Türkçe çeviri yok; ziyaretçiler İngilizceyi görür." |
| Yazarlar | `/admin/cms/authors` | Liste + düzenleme: kullanıcı seçimi, görünen ad, slug, avatar (yükleme), dil sekmeli unvan ve bio, sosyal bağlantılar (`sameAs`) | Yazısı olan yazarın silinmesi kapalı, nedeni yazılı |
| Sayfalar | `/admin/cms/pages` | Sayfa × dil ızgarası (yayında / İngilizce yedek / eksik anahtar sayısı). Sayfa ayrıntısı: dil başına başlık, açıklama, OG görseli, arama sonucu önizlemesi, "Bu dilde yayınla" anahtarı (eksik varsa devre dışı + eksik listesi, 03 §1 kuralı) | |
| Site metinleri | `/admin/cms/texts?page=landing&locale=tr` | Solda sayfa grupları, ortada anahtar tablosu: anahtar, İngilizce (gri yer tutucu), bu dildeki değer (satır içi düzenleme), sınır sayacı, durum (taslak / eski / eksik). "Yalnız eksikler" filtresi. Üstte "Yayınla (7 değişiklik)" ve "Taslakları at" | Parametre uyuşmazlığı ve sınır alan altında |
| Yasal | `/admin/cms/legal` | Belge × dil listesi, sürüm geçmişi, yeni sürüm (önceki metinden kopya), yürürlük tarihi, değişiklik özeti, yayın (geri alınamaz uyarısıyla) | Veri sorumlusu bilgisi yoksa yayın devre dışı, nedeni yazılı |
| Görseller | `/admin/cms/assets` | Izgara: önizleme, boyut, alt metin, kullanıldığı yerler, URL kopyala, sil (kullanılıyorsa devre dışı) | SVG reddi: "SVG yüklenemez. PNG, JPEG, WebP, GIF ya da AVIF kullan." |
| Önbellek | `/admin/cms/cache` | Kuyruk (URL, deneme, son hata), "Yeniden dene", "Bir URL'yi temizle" (yalnız kendi hostumuz), son 50 yayının temizleme sonucu | Yapılandırma yoksa üstte kırmızı bant: "Önbellek temizleme yapılandırılmamış; yayın kapalı." |

Ayarlar (`/admin/cms/settings`): kuruluş adı, sosyal profiller, logo, varsayılan OG görselleri, iletişim formu alıcısı, veri sorumlusu bilgisi.

## 10. Staging ihtiyaçları

### 10.1 Kullanıcıdan istenecekler

1. **Staging için özel alan adı (K5).** Cache API workers.dev'de çalışmadığı için önbellek ve temizleme yalnız özel alan adında denenebilir. Öneri: `staging.viz-cad.com` → `vizcad-rewrite` Worker (`routes: [{ pattern: "staging.viz-cad.com", custom_domain: true }]`). Bu, production zone'una bir DNS kaydı ekler; onay gerekir. Staging her yanıtta `noindex` ve `Disallow: /` gönderir.
2. **Önbellek temizleme token'ı.** Cloudflare panosu → My Profile → API Tokens → Create Token → Custom: izin **Zone · Cache Purge · Purge**, kaynak **yalnız viz-cad.com zone'u**. Değer orkestratörün açacağı gizli giriş kartına yapıştırılır. `CF_ZONE_ID` (salt okunur bilgi) ve `CF_PURGE_TOKEN` yalnız staging'e yazılır. Production'a cutover'da, onayla.
   **Dikkat:** Cloudflare bu izni hostname ile sınırlamıyor. Staging'e verilen token bütün zone'u temizleyebilir: production URL'leri, `viz-cad.com` hostname'i, hatta `purge_everything`. Yanlış kullanımı yalnız koddaki host denetimi (§7.4) engeller. Token yalnız staging Worker'ının gizli değerinde durur, başka hiçbir yere yazılmaz; sızarsa en kötü sonuç canlı sitenin önbelleğinin boşalmasıdır (veri kaybı yok, yalnız SSR yükü).

### 10.2 Orkestratörün kendi yapacakları

- `CONTACT_RECIPIENT` staging değişkeni (staging e-posta izin listesinde olan bir adres).
- Staging D1'e legacy biçimli örnek yazılar (sahte içerik; çeviri satırı olmayan, ham HTML içeren, kuraldışı slug'lı, legacy görsel URL'li birer yazı) ve `blog/` altında örnek görseller.
- Zone'daki "AI botlarını engelle" / "Managed robots.txt" ayarlarının salt okunur kontrolü (§6.5), sonucu bu dokümana not.
- Search Console: cutover'da sitemap yeniden gönderilir (kullanıcının hesabı; o gün adım listesinde).

## 11. Test planı

- **Saf:** `renderMarkdown` (ham HTML kaçışı, `<script>`, `javascript:`/`data:` bağlantı, dış görsel, başlık kimliği tekilliği, `toc`, GFM tablo, deterministik çıktı, legacy içerik örnekleri), slug üretimi (5 dilin harfleri, ayrılmış kelimeler, uzunluk), okuma süresi, `resolveText` sırası (dört kaynak, kısmi D1), parametre denetimi, `head.ts` (canonical ve hreflang: yalnız `en`, `en`+`tr`, kapalı dil sayfası, arşiv), JSON-LD kurucuları (beklenen anahtar kümeleri; `</script>` içeren başlıkta çıktıda `<` yok, `\u003c` var ve `JSON.parse` başlığı aynen verir; `&` → `\u0026`), sitemap XML (kaçış, alternatifler, yalnız yayındakiler, `lastmod`), robots (production/staging; production çıktısında `Allow: /api/blog/image/` var ve bir robots ayrıştırıcısıyla `/api/blog/image/blog%2Fx.webp` izinli, `/api/app/x` yasak), `llms.txt` biçimi, RSS, `affectedUrls` (§7.4 tablosunun her satırı, slug değişimi, `live` değişimi), `marketingCacheKey` (sorgu atma, `?v={BUILD_ID}` eki, rota dışı null, POST null), `sanitizeForSsr` (sorgu, `Cookie`, `Authorization`, `Accept-Language` düşer; yöntem GET), `isCacheable` (Set-Cookie, 404, POST, HEAD, `x-vizcad-no-store`).
- **Temizleme:** `affectedUrls` ilgili yazı adaylarını (kategori ya da etiket paylaşan, eski ve yeni değerler) ve yazının yayında olduğu her dilin sitemap'ini içerir; `shared` metin ve ayar değişikliği tek `host` hedefi üretir; her hedef için 60 s gecikmeli ikinci satır yazılır; yayın isteği en çok 2, `drainPurges` ve cron en çok 3 API çağrısı yapar, çağrı başına ≤ 100 URL; yerel `cache.delete` çağrılmaz; hostname 429'da satır kalır ve `notBefore` ilerler; başka hostun URL'si ya da hostname'i reddedilir.
- **Program (memory `Db` + `Storage` + `Cache.memory`/`CachePurges` + `Turnstile` + `Email` + `RateLimit`):** taslak → yayın → canlı; yayındaki yazıyı düzenlemek canlıyı değiştirmez; `en` olmadan başka dil yayını `PublishBlocked`; `en` kaldırınca tüm diller 404; arşiv 410; slug çakışması dil içinde (diller arası serbest); slug değişimi yönlendirme yazar ve eski yönlendirmeyi yeni yazıya bırakmaz; revizyon çakışması; **ayna**: `en` yayını `posts` sütunlarını aynı batch'te yazar ve legacy okuyucu (fixture) aynı yazıyı görür; **okuma yedeği yok**: çeviri satırı olmayan legacy yazı genel uçta 404, script sonrası `en` olarak çıkar, taslak legacy yazı script sonrası da çıkmaz, genel programlar `renderMarkdown`'ı hiç çağırmaz; `materializeLegacyTranslations` idempotent, `--source-wins` yalnız yeni olanı günceller; **D9**: `blogLocales` dışındaki dilde blog, yazar ve RSS rotaları 404, o dilde `publishTranslation` `PublishBlocked`, taslak kaydı geçer; her admin işleminde admin olmayan 403, oturumsuz 401; yayın `CachePurges`'e beklenen URL'leri yazar; temizleme hatası içerik yayınını geri almaz, kuyruk ve cron boşaltır; yapılandırma yoksa yayın `CacheError`; görsel: SVG, uzantısı PNG içeriği HTML, 4096 px üstü, yinelenen SHA; kullanımdaki görsel silinemez; yasal sürüm yayından sonra değişmez (trigger), veri sorumlusu yoksa yayın kapalı; iletişim: Turnstile hatası, hız sınırı, ad ya da e-postada CR/LF reddi, e-posta hatasında kayıt durur ve cron yeniden dener, 5 denemeden sonra durur, 365 günden eski mesaj silinir ve 364 günlük kalır; kabul kaydı kayıt akışında yazılır.
- **Migration:** `0016` `check-migrations`'tan geçer. 0016 sonrası legacy `posts`/`author_profiles` yazım şekilleri başarılı. **Zaman birimi:** legacy'nin yazdığı gibi saniye değerli ham SQL satırı eklenir; okuyan program doğru tarihi (1970 değil), sitemap doğru `lastmod`'u verir, `--source-wins` saniye karşılaştırmasıyla doğru satırı seçer, cron eşikleri saniyedir. `user_delete_guard_author` ve `account_delete_guard_author` (gerçek better-auth silme sırası, §1.4). `sqlite_master`'da beklenen indeksler ve trigger'lar.
- **HTTP:** pazarlama yanıt başlıkları (tarayıcı ve kenar kopyası ayrı; isabette tarayıcı `Cache-Control`'ü yeniden yazılır), ETag ve `If-None-Match` → 304, `x-vizcad-cache` hit/miss, `Set-Cookie`'li yanıtın önbelleğe girmemesi, **zehirleme**: önce `Cookie` başlığıyla `/blog?category=x`, sonra çıplak `/blog` istenir; ikincisi 200 ve liste döner, SSR handler'ın gördüğü istekte sorgu ve `Cookie` yoktur; **HEAD**: `HEAD` ıskası `put` çağırmaz, ardından gelen `GET` `miss` ve tam gövde alır; `match` istisnası ıskaya düşer, `put` istisnası yanıtı bozmaz; uygulama rotalarında `X-Robots-Tag`, staging'de her yanıtta `noindex`, 301/404/410, `/api/cms/*` CSRF ve bilinmeyen işlem 404, legacy `/api/blog` JSON uçları 404, `/api/blog/image` yalnız `blog/`, başlıklar ve R2'deki MIME, `/media/*` 404, `/api/contact` CSRF.
- **Rota:** `{-$locale}` statik rotaları gölgelemez (`/app`, `/s/x`, `/sign-in`, `/api/health`), `/en/x` 301, `/xx/blog` 404.
- **Kontrat:** `PostView` ve genel yanıtlarda e-posta, `userId` ve taslak alanı yok. R2 anahtarı yalnız `blog/` önekli görsel URL'sinin içinde görünür (legacy biçimi); başka hiçbir anahtar yok.
- **Geri dönüş:** yeni kodun yazdığı bir yazı (içerik görseli + kapak) legacy okuyucu fixture'ıyla okunur; içerik görseli ve `coverImage` URL'leri legacy `/api/blog/image/$key` işleyicisinin kabul ettiği biçimdedir. `en` slug'ı başka yazının `posts.slug`'ıyla çakışınca `SlugConflict`.
- **Staging (elle, özel alan adında, her PR kabulünde listelenir):** ikinci istekte `hit`; **deploy**: sayfa `hit` iken yeniden deploy edilir, sonraki ilk istek `miss` olur ve HTML'deki her `/assets/*` adresi 200 döner; yayından sonra birkaç saniye içinde yeni içerik (iki farklı ağdan, ör. telefon hücresel + masaüstü); temizleme API yanıtı; JS kapalıyken yazı okunuyor; Lighthouse mobil performans ve erişilebilirlik (landing, yazı, SSS); 320, 390 ve 1280 px, açık ve koyu; ıska `cpuTime` ölçümü.
- **SEO doğrulaması (yerel, production başlıklarıyla):** staging `noindex` ve `Disallow: /` gönderdiği için Lighthouse SEO kategorisi orada 100 olamaz, Google da staging'i tarayamaz. Bu yüzden `pnpm build` + `wrangler dev` yerel D1/R2 ile ve `APP_ENV=production` değişkeniyle koşar (`--remote` yok, `--env production` yok, e-posta bağlaması yerelde simüle). Lighthouse SEO burada ölçülür. Google Rich Results Test ve Schema.org doğrulayıcısına sayfanın HTML'i "kod" olarak yapıştırılır (yazı, yazar, landing).

## 12. Bölünme ve kabul ölçütleri

Her PR `rewrite`'a. Ortak kabul: `pnpm check` ve `pnpm build` yeşil, yeni programların testleri var, `respond.ts` eşlemesi tam, staging'e elle yayın ve listedeki elle doğrulama (07 kalite kapısı). Opus yazar, Sonnet inceler.

| Alt faz | İçerik | Kabul |
|---|---|---|
| **6a** Altyapı | `0016_cms` (tablolar, legacy sütunlar, `user` ve `account` trigger'ları), `{-$locale}` rota iskeleti ve dil seçici, `blogLocales`, `EdgeCache` isabet yolu + `put`, `sanitizeForSsr`, `BUILD_ID` anahtarı, `isCacheable`, ETag/304, `Cache.live` değişiklikleri (yapılandırma zorunlu, yerel silme yok, 100 URL, `purgeHost`), `cache_purges` + `affectedUrls` + ayrı temizleme cron'u, `head.ts`, `Organization`/`WebSite` JSON-LD, `buildRobotsTxt`, sitemap dizini iskeleti, staging `noindex` (yanıt başlığı ve `_headers`), `platformRole`, `canManageContent`, `/api/cms` dağıtıcısı, `toUnixSeconds`. Geçici ölçüm sayfası `/dev/cms-probe` (pazarlama kabuğu + 3 D1 sorgusu, yalnız staging, 6b'de silinir). CPU kapısı ölçümleri (§7.5) | **Kapı: K5.** Alan adı ve token gelmeden 6a'nın kodu birleşebilir ama 6a kapanmaz; 6c (yayın) de başlamaz. Migration denetimi, zaman birimi, legacy yazar ve trigger testleri (gerçek silme sırası). Staging özel alan adında `hit`/`miss`, `?v=` anahtarıyla gerçek API temizlemesi, deploy sonrası `miss`, hostname temizleme; 100 URL ve hostname sınırları API'yle doğrulandı ve not edildi. Iska `cpuTime` `/blog/step-vs-iges` ile ölçüldü (`/dev/cms-probe` 6b-2'de kaldırıldı; adım 5), §7.5 bütçesiyle karşılaştırıldı. CPU kapısı sonuçları, konan sınırlar ve gerekirse seçilen yedek bu dokümana yazıldı. Rota gölgeleme testi |
| **6b** Genel blog (`en`, D9) | `renderMarkdown`, slug, `getPublicPost`/`listPublicPosts`/`getPublicAuthor`, yazı/liste/yazar sayfaları (03 §2.17, mobil öncelikli), `BlogPosting`/`Blog`/`ProfilePage`/`BreadcrumbList`, dil başına sitemap (blog yalnız `en`), RSS, `llms.txt`, `/api/blog/image` ucu, yönlendirmeler (§6.9, uygulama ve giriş yönlendirmeleri dahil), legacy JSON uçlarının kaldırılması, `materializeLegacyTranslations` script'i ve staging'de koşturulması | Staging'deki legacy biçimli örnek yazılar script'ten sonra eski URL'lerinde açılıyor, görselleri geliyor; script öncesi genel uç onları göstermiyor (404). Ham HTML kaçışlı. Yazı sayfasının ıska `cpuTime`'ı ölçüldü (§7.5). Rich Results Test (kod yapıştırarak) ve Lighthouse SEO yerelde production başlıklarıyla; Lighthouse performans staging'de. JS kapalı okuma. `/dashboard`, `/file/{id}`, `/login`, `/signup` yönlendirme testleri. 320/390/1280 açık/koyu |
| **6c** Admin: yazılar, yazarlar, görseller | Tel kafes onayı (`14-cms.html`), yazı listesi ve editörü (CodeMirror, dil sekmeleri, önizleme, SEO paneli, OG şablon kartı), yazarlar, görsel yükleme (istemcide küçültme), önbellek ekranı, yayın bildirimi | Staging'de: yazı oluştur → taslak → önizle → yayınla → genel sayfada birkaç saniyede görünür ve `hit` olur; slug değiştir → eski URL 301; çakışma ve slug hataları ekranda; admin olmayan hesapla tüm uçlar 403. Ekran 390 px'te çalışıyor |
| **6d** Site metinleri, sayfa SEO'su, sayfalar | `marketing.ts` kaydı, `resolveText`, taslak/yayın, `page_seo`, `setPageLive`, admin ekranları (Sayfalar, Site metinleri, Ayarlar), fiyatlandırma iskeleti, SSS + `FAQPage`, iletişim formu (`submitContactMessage`, Turnstile, e-posta, cron) | Bir metni `tr` için değiştir → yayınla → `/tr/...` güncel, `en` değişmedi; eksik çeviride `live` açılamıyor; kapalı dil sayfasında canonical `en` ve hreflang yok; iletişim formu staging izin listesindeki adrese ulaşıyor; Lighthouse SSS ve iletişim |
| **6e** Yasal | `legal_documents`, `legal_acceptances`, sayfalar ve sürüm geçmişi, admin Yasal ekranı, kayıtta kabul kaydı, taslak metinler (§8.2) | **`terms` üzerinden kabul edilir.** Taslaklar kullanıcıya sunuldu (yayın onayı ayrı). Staging'de `terms` yayında, `/legal/terms` artık 404 değil. `privacy` ve `kvkk` gerçek veri sorumlusu (Q9, K10) gelene kadar yayınlanamaz; staging'de yalnız sahte bir `legal.controller` fixture'ıyla yayınlanıp sayfası ve sürüm geçmişi sınanır, fixture sonra silinir. Veri sorumlusu yokken `publishLegal` `PublishBlocked` (test). Kayıt sonrası yürürlükteki her belge için bir kabul satırı (fixture'lı staging'de iki). Yayınlanmış sürüm değiştirilemiyor |
| **6f** Landing | Landing tasarımı (gerçek ekranlarla, Opus high) ve yapımı, `SoftwareApplication`, hafif canlı model | Tasarım onayı; Lighthouse mobil §7.5; 320 px'te yatay kaydırma yok; vaat edilen her özellik uygulamada var (03 §6) |

Sıra: 6a → 6b → 6c ve 6d paralel → 6e → 6f. 6f, 07'deki "Landing tasarımı ve yapımı" işidir; Faz 5 ekranları bitmeden başlamaz (gerçek ekran görüntüleri).

**Cutover adımları (Faz 9 listesine eklenir):** `0016` production'a (yedek kapısıyla, onaylı) → yazımlar dondurulmuşken `materializeLegacyTranslations` (kopyada prova, rapor kullanıcıya; yayındaki yazı sayısı = `en` satırı sayısı kapısı) → yazar slug'ları → production `CF_ZONE_ID`/`CF_PURGE_TOKEN` ve `CONTACT_RECIPIENT` → yasal metinlerin yayını → Search Console'da sitemap → `public/robots.txt`'nin kalktığının doğrulanması.

## 13. Kullanıcı kararları (26 Kasım 2026)

Kullanıcı 26 Kasım 2026'da K1–K14'ün önerilen varsayılanlarını onayladı (D24). **K5 açık kalır:** `staging.viz-cad.com` kurulumu ve temizleme token'ı kullanıcının işlemini bekliyor; 6a'nın kabul kapısıdır.

| # | Soru | Önerilen varsayılan | Durum |
|---|---|---|---|
| K1 | URL yapısı: İngilizce öneksiz, diğer diller `/tr/...`, rota adları her dilde İngilizce, yalnız yazı slug'ı dile özgü. | **Evet.** Canlı blog URL'leri değişmez. | **Onaylandı (2026-11-26).** |
| K2 | Ziyaretçiyi tarayıcı diline göre otomatik yönlendirelim mi? | **Hayır.** Yalnız dil seçici. Yönlendirme önbelleği böler ve tarayıcıları yanıltır. | **Onaylandı (2026-11-26).** |
| K3 | Bir yazının başka bir dilde yayını için önce İngilizcesi yayında olsun mu? | **Evet.** Yedek dil hep var olur, eski Worker'a geri dönüş bozulmaz. | **Onaylandı (2026-11-26).** |
| K4 | Adminden değiştirilebilen metinler yalnız genel sayfalarınki mi (landing, fiyat, SSS, iletişim, blog arayüzü, üst çubuk/alt bilgi)? | **Evet.** Uygulama içi metinler kodda kalır. Yoksa her uygulama açılışında metin indirmek gerekir. | **Onaylandı (2026-11-26).** |
| K5 | Önbelleği staging'de denemek için `staging.viz-cad.com` alan adı ve viz-cad.com zone'unda önbellek temizleyebilen bir token. Token'ı Cloudflare host ile sınırlamıyor: staging'deki token canlı sitenin önbelleğini de (tamamını) temizleyebilir; bunu yalnız koddaki host denetimi engeller. | **Evet** (§10.1). İkisi de senin onayın ya da işlemin. **6a'nın kabul kapısı:** cevap gelmeden 6a kapanmaz ve 6c başlamaz. | **Açık** (2026-11-26): varsayılan onaylı, kurulum ve token bekleniyor. |
| K6 | Önbellekte olmayan sayfanın çizimi Free plandaki 10 ms CPU sınırını aşarsa? | **Önce sadeleştirme** (§7.5). Ölçüm yine aşarsa Workers Paid (aylık 5 $) sana ayrıca sorulur. | **Onaylandı (2026-11-26).** |
| K7 | Yazı görüntülenme sayacı. | **Cloudflare Web Analytics** (çerezsiz, çerez bandı gerekmez). Eski sayaç dondurulur, adminde görünür. | **Onaylandı (2026-11-26).** |
| K8 | Blogdaki bülten kutusu (EmailJS ile e-posta topluyordu). | **Kaldır.** Gönderim altyapısı ve çift onay yok. Gerekirse sonra iletişim kalıbıyla. | **Onaylandı (2026-11-26).** |
| K9 | Kapak görseli olmayan yazının paylaşım görseli. | **Admin tarayıcısında şablondan otomatik kart** (logo + başlık). Sunucuda üretim yok. | **Onaylandı (2026-11-26).** |
| K10 | Yasal metinleri kim yazacak, veri sorumlusu kim (şirket adı, adres, iletişim)? | **Taslakları ben gerçek veri akışından hazırlarım**, "hukuki inceleme gerekli" işaretiyle. Şirket bilgisi (Q9) gelene kadar gizlilik ve KVKK yayınlanmaz. Yayından önce bir hukukçuya göstermeni öneririm. | **Onaylandı (2026-11-26).** Yasal metinler taslak olarak hazırlanır ve hukuki inceleme için işaretlenir. |
| K11 | Yapay zekâ tarayıcıları (ChatGPT, Claude, Perplexity, Google AI) pazarlama ve bloga erişsin mi? | **Evet**, uygulama kapalı. `llms.txt` ile aynı amaç: yapay zekâ cevaplarında görünmek. Cloudflare'in "AI botlarını engelle" ayarı açıksa kapatmak için onayın gerekir. | **Onaylandı (2026-11-26).** |
| K12 | Eski `/ModelSnap` sayfası nereye yönlensin? | **Ana sayfaya 301.** Stüdyo Çıktı sekmesi taşınmadı (D15). | **Onaylandı (2026-11-26).** |
| K13 | Yazarlar bir kullanıcı hesabına bağlı kalsın mı? | **Evet.** Legacy tablo bunu zorunlu kılıyor, gerçek kişi yazar E-E-A-T için de doğru (D5). "VizCad Ekibi" gibi hesapsız yazar olmaz. | **Onaylandı (2026-11-26).** |
| K14 | D9 "dil başına blog sayfaları sonraya" diyor. Faz 6'da açalım mı? (Önerilen D9 güncellemesi: "Dil başına blog sayfaları Faz 6'da hazır gelir, bir dil ilk çevirisi yayınlanınca açılır.") | **Hayır, D9 kalsın.** 6b yalnız `en` blog sayfalarını yayınlar; şema, editör ve temizleme 5 dile hazırdır. Bir dili açmak `blogLocales` listesine ekleme ve testlerdir, ayrı küçük bir PR. `01-decisions.md` senin kararınla değişir. | **Onaylandı (2026-11-26).** |

## Uygulama notları · Faz 6a

Bu PR 6a'nın altyapı çekirdeğidir: migration, önbellek servisleri, kuyruk, cron, isabet yolu ve ölçüm sayfası. 6a satırının kalanı (aşağıda "Açık") ayrı bir 6a PR'ında gelir. 6a, K5 gelmeden kapanmaz.

- **Migration numarası: `0016_cms`.** Faz 5c paralel ilerliyor. 5c önce birleşip `0016`'yı alırsa bu dosya `0017_cms` olur: dosya adı, `_journal.json` girdisi (`idx`, `tag`), `meta/0017_snapshot.json` ve `migration0016.test.ts` içindeki dosya adı ile `applyMigrations({ to: 16 })` sınırı birlikte kayar. `check-migrations` değişmedi ve geçiyor. `drizzle-kit` legacy tablolara eklenen yabancı anahtarlı sütunlarda `ON DELETE SET NULL`'u yazmadı, SQL'e elle eklendi (test de bunu denetliyor). Trigger'lar elle yazıldı: `user_delete_guard_author`, `account_delete_guard_author`, `legal_documents_published_immutable`, `legal_documents_published_undeletable`. `post_translations(locale, publishedAt DESC)` indeksi şemada `sql` ile tanımlı.
- **Trigger testi gerçek silme sırasıyla koşar.** Memory D1 üzerinde `createAuth` kurulur ve `internalAdapter.deleteUser` çağrılır. Yazar için hata `account` silmesinde gelir: oturumlar gider, `user`, iki `account` satırı, `posts` ve `author_profiles` yerinde kalır. Drizzle hatayı sarar ("Failed query: delete from account …"); trigger mesajı `cause` zincirinde. Yazısı olmayan kullanıcıda üç tablo temizlenir. Yazılar devredilince silme geçer.
- **Zaman yardımcıları.** `src/server/time.ts`: `toUnixSeconds`, `fromUnixSeconds`, `millisToUnixSeconds`. `programs/shared.ts`'teki `toDate`, `toSeconds` ve `nowSeconds` artık bunlara bağlı, böylece tek tanım var.
- **`Cache` yalnız temizler.** `match`/`put` Effect servisinden çıktı (kullanan yoktu) ve Effect'siz `services/EdgeCache.ts`'e taşındı. `Cache`: `configured`, `purge(urls)` (çağrı başına 100 URL, `?v={BUILD_ID}` ekiyle), `purgeHost(hostname)` (429 → `CacheError` `rate-limited`). Yapılandırma yoksa ikisi de `CacheError` `purge-not-configured` döner. Hiçbir çağrı API'ye `purge_everything` göndermez. Yalnız `siteUrl` hostuna izin var: şema, host, sorgu ve hash denetlenir ve paylaşılan `checkUrls`/`checkHost` hem canlı hem bellek katmanında aynıdır. Yerel `cache.delete` kalktı. `live.ts` artık `caches.default` okumuyor.
- **Kuyruk bir servis değil, `Db` üzerinde bir program** (`programs/cachePurges.ts`). Gerekçe: kuyruk satırları içerikle aynı `db.batch`'te yazılmalı (`enqueuePurges(d, …)` batch ifadeleri döner), ayrı servis bunu bölerdi. Test katmanı `Db.memory` + `Cache.memoryWith`.
  - `enqueuePurges`: her hedef iki satır (şimdi ve +60 s), `ON CONFLICT DO NOTHING`, 16 satırlık ifadelere bölünür (D1: ifade başına 100 bağlı parametre; Drizzle satır başına 6 parametre bağlar, `attempts` varsayılanı dahil, yani 96).
  - `drainCachePurges({ maxCalls })`: önce vadesi gelmiş `host` satırı. Başarılı hostname temizliği vadesi gelmiş bütün URL satırlarını kendi çağrısı olmadan kapatır. Sonra çağrı başına 100 URL. Aynı hedef iki kez vadesi gelmişse tek gönderilir, iki satır da silinir. Sabitler: yayın isteği `PUBLISH_MAX_CALLS = 2`, admin ve cron `DRAIN_MAX_CALLS = 3` (≤ 300 URL).
  - Başarısız hedef 60 s sonraya kayar. O hedefin +60 s satırı zaten varsa `UNIQUE (kind, target, notBefore)` çakışırdı (testte bulundu). Bu yüzden başarısız satır silinir ve deneme sayısı (`max`) ile hata nedeni var olan satıra yazılır. Güncellemeler aynı değerleri paylaşan satırlar için tek ifadede toplanır. Deneme sayısı 10'a ulaşan satır otomatik denenmez.
  - Yapılandırma yoksa (K5): `cache purge skipped` uyarısı `reason=purge-not-configured` ve kuyruk sayısıyla yazılır, API çağrısı yapılmaz, satırlara dokunulmaz.
- **Cron.** `PURGE = '*/10 * * * *'` kendi çağrısında yalnız `drainCachePurges` koşar. `wrangler.jsonc` (staging), `cron.ts` ve `wranglerCrons.test.ts` birlikte güncellendi. Production'da cron yok (cutover kuralı).
- **`affectedUrls`** (`src/server/cms/affectedUrls.ts`) §7.4 tablosunun her satırını kapsar. İki karar: (1) blog, yazar ve RSS URL'leri yalnız `blogLocales` için listelenir. Diğer dillerde bu rotalar 404'tür, önbelleğe girmez, temizlemek bütçe harcar. Sitemap'ler her dil için listelenir. (2) `blog` ve `legal` sayfa metinleri, yani yazı ve yasal sayfaların kabuk metinleri, birçok URL'de göründüğü için tek hostname temizliğidir. Tablodaki "o sayfanın `L` URL'si" kuralı yalnız tek URL'li sayfalara (landing, fiyatlandırma, SSS, iletişim) uygulanır. URL'ler `?v=` eki olmadan döner, eki temizleme istemcisi ekler.
- **Rota listesi.** `src/shared/marketingRoutes.ts`: `isMarketingPath`, yol kurucuları, `blogLocales = ['en']`, `NO_STORE_HEADER`. Bir test, kurucuların ürettiği her yolun önbelleğe giren URL alanında olduğunu denetler, böylece temizleme listesi ile anahtar ayrışamaz.
- **İsabet yolu** (`services/EdgeCache.ts`, `src/server.ts`). Anahtar `{siteUrl origin}{yol}?v={BUILD_ID}`. İsteğin origin'i (şema + host + port) `siteUrl` origin'i değilse (workers.dev, önizleme adresi, aynı hosta düz `http`) önbellek hiç kullanılmaz. Saklanamayan ıska yanıtı (404, `Set-Cookie`, `x-vizcad-no-store`) kendi `Cache-Control`'üyle geçer; `public, max-age=0` ile yeniden yazılmaz. ETag yalnız saklanan kopyada üretilir, `HEAD` ıskası ETag almaz. 304 yanıtında `content-length` ve `content-type` düşer. `match`/`put` hataları sabit etiketle loglanır (`edge-cache.match-failed`, `edge-cache.put-failed`).
- **`BUILD_ID`.** `vite build`'de `define` ile `{git kısa SHA}.{build zamanı base36}` (örnek `4348bdd.mwyb253x`). `vite dev` ve testlerde `dev`. `src/shared/buildId.ts`.
- **JSON-LD.** `src/shared/seo/jsonld.ts`: `serializeJsonLd` (`<`, `>`, `&` ve ayrıca U+2028/U+2029 kaçışları), `organization`, `website`. `</script>` testi çıktıyı ve `JSON.parse` dönüşünü denetler.
- **`/dev/cms-probe`.** Önbelleksiz kabuk (`components/marketing/MarketingShell.tsx`, çerez okumaz) + `createServerFn` → `entry.cms` (dinamik `import()`) → `cmsProbe`: tek `db.batch`'te 3 sorgu (yayındaki 12 yazı, dilin site metinleri, landing SEO'su). D1 hatasında sayfa `x-vizcad-no-store` ve `no-store` gönderir. Production'da 404. Yerelde doğrulandı (`vite dev`, `SITE_URL=http://localhost`): ilk istek `miss`, ikinci `hit`, `?utm=` aynı anahtar, `HEAD` isabeti gövdesiz, eşleşen `If-None-Match` 304, `/pricing` 404 önbelleğe girmedi. 6b'de silinir.
- **Worker giriş boyutu.** Kök modülün statik içe aktarma kapanışı (`dist/server/index.js` + statik chunk'lar), aynı script ile ölçüldü: önce 928,3 kB (gzip 204,7 kB), sonra 936,8 kB (gzip 211,5 kB), yani +8,5 kB (gzip +6,9 kB). Artışın çoğu uygulamadaki ilk `createServerFn`'in TanStack çalışma zamanından geliyor (yaklaşık 15 kB ham); 6b'nin loader'ları da bunu kullanacak. `EdgeCache` + `marketingRoutes` yaklaşık 7 kB ham. Effect, Drizzle ve router isabet yolunda yüklenmiyor.

- **İnceleme düzeltmeleri (PR #26).**
  - `enqueuePurges` 18 satırda 108 parametre bağlıyordu (Drizzle `attempts` varsayılanını da bağlar), D1 sınırı 100. Artık 16 satır (96). Bir test en büyük parçanın `toSQL().params.length` değerini denetler.
  - `legal_documents_published_immutable` artık `BEFORE UPDATE OF` ile `createdByUserId` dışındaki her sütunu dinler. Önceden yayındaki bir yasal sürümü oluşturan kullanıcıyı silmek `ON DELETE SET NULL` güncellemesinde dururdu. better-auth `account` satırlarını önceden sildiği için kullanıcı giriş yöntemi olmadan kalırdı. Gerçek silme sırasıyla test edildi. Ayrı bir test, trigger'ın sütun listesinin tablo sütunlarıyla (`createdByUserId` hariç) aynı olduğunu denetler, böylece yeni bir sütun korumasız kalmaz. 0016 hiçbir yere uygulanmadığı için yerinde düzenlendi.
  - İç içe iki başarısız boşaltma: ikinci çalışma, birincinin 60 s sonraya taşıdığı satırı "var olan satır" diye bulup kendi satırı olarak siliyor, sonra silinmiş satırı güncelliyordu. Hedef kuyruktan düşüyordu. Bulunan satır çalışmanın kendi satırıysa artık korunur, yalnız diğerleri silinir. Test, ikinci boşaltmayı birincinin temizleme çağrısının içinden koşturur.
  - `siteUrl` hostunda olmayan hedefler (eski `siteUrl` ile kuyruğa girmiş URL ya da hostname) gönderilmeden silinir ve `cache purge dropped foreign targets` uyarısıyla (en çok 5 hedef) loglanır. Önceden böyle tek bir URL bütün 100 URL'lik çağrıyı düşürüyordu. Özete `dropped` eklendi. Denetim `Cache.ts`'teki `siteUrlOf`/`isSiteHost` ile canlı katmanla aynı.
  - `/dev/cms-probe`: server function'ın RPC ucu rotanın `beforeLoad`'u olmadan çağrılabilir. Handler artık `devOnly` (`components/dev/guard.ts`) ile sarılı, production'da veriye dokunmadan `notFound` döner (test var).
  - `affectedUrls`: `live` değişimi tüm dillerin sitemap'ini ve dizini temizler (§7.4 tablosu güncellendi). Landing metinleri ve yasal sürümler `/llms.txt`'yi de temizler. `blogPages` dil başına `{ before, after }` alır, sayfalar ikisinin büyüğüne kadar temizlenir (kaldırma ve kısalan liste testleri eklendi).
  - İsabet yolu host yerine origin karşılaştırır: `http://` ya da başka port istekleri `https` anahtarına yazılmaz.
  - Yapılandırma yokken `cache purge skipped` uyarısı yalnız kuyrukta satır varken yazılır.
- **Cutover maddesi: cron sınırı.** Workers Free planda hesap başına en çok 5 Cron Trigger var (developers.cloudflare.com/workers/platform/limits, "Number of Cron Triggers per account": Free 5, Paid 1.000). 2026-11-27'de hesapta yalnız `vizcad-rewrite`'ın 2 cron'u var (`0 * * * *`, `30 3 * * *`); bu PR ile 3 olur. Production cutover'da aynı 3 ifade gelirse toplam 6 olur ve deploy reddedilir. Cutover'dan önce biri seçilmeli: (a) Worker başına tek tetik `*/10 * * * *`, `runCron` `scheduledTime`'a göre dağıtır (dakika 0 saatlik işler, 03:30 günlük işler, diğerleri temizleme). Her çağrı yine tek iş sınıfı koşar, ama o iki dilimde temizleme 10 dakika kayar. (b) Cutover'da staging cron'larını kapatmak. (c) Workers Paid. Bu PR cron'ları değiştirmedi.

**Açık (K5 bekleniyor, staging özel alan adı ve temizleme token'ı):** staging alan adında `hit`/`miss`; `?v=` anahtarıyla gerçek API temizlemesi; deploy sonrası ilk isteğin `miss` olması ve `/assets/*` adreslerinin 200 dönmesi; hostname temizleme; 100 URL ve hostname hız sınırlarının API yanıtıyla doğrulanıp buraya not edilmesi; ıska `cpuTime`'ının `/blog/step-vs-iges` ile ölçülüp (`/dev/cms-probe` 6b-2'de kaldırıldı; staging kabul adımı 5) §7.5 bütçesiyle karşılaştırılması. CPU kapısının `renderMarkdown` ve görsel ucu ölçümleri de açık, çünkü o kodlar 6b/6c'de yazılıyor.

**Açık (6a satırında olup bu PR'a girmeyenler):** 6a-2 PR'ında kapandı (aşağıda), zone'daki AI bot ayarlarının salt okunur kontrolü hariç.

### 6a-2 (PR: `rewrite-faz6a-2`)

6a satırının kalanı. Migration yok: `platformRole` legacy `user.role` sütunundan okunuyor, yeni tablo ya da sütun gerekmedi.

- **Rota iskeleti (K1).** `src/routes/{-$locale}/route.tsx` (yerleşim) ve `{-$locale}/index.tsx` (landing yer tutucusu, eski `routes/index.tsx`). `params.parse` = `parseLocaleParam` (`marketingRoutes.ts`): yalnız küçük harfli `tr|de|es|fr` kabul eder, başka her şeyde `false` döner. TanStack Router 1.170'te `false` rotayı eşleşmeden çıkarır (fırlatılan hata çıkarmaz, rotayı eşleşmiş sayar); bu yüzden önek hiçbir rotayı gölgeleyemez. `src/routes.test.ts` gerçek rota ağacıyla koşar (`router.getMatchedRoutes`): `/`, `/tr`…`/fr` landing; `/en`, `/TR`, `/xx`, `/tr/app`, `/tr/sign-in` 404; `/app`, `/s/x`, `/sign-in`, `/api/*`, `/robots.txt`, `/sitemaps/en.xml` kendi rotalarında; legacy `/shared/x` kendi rotasında, `/dashboard`, `/file/x`, `/login`, `/signup`, `/ModelSnap`, `/author/x` 404 (yönlendirmeleri 6b).
- **`/en/...` ve sondaki `/`.** `src/server/edge/localeRedirect.ts`, Effect'siz, `src/server.ts`'te önbellekten ve router'dan önce: `/en` → `/`, `/en/x` → `/x`, pazarlama yolunda sondaki `/` → `/`'sız (`/tr/` → `/tr`). 301, sorgu korunur (bu yanıtlar önbelleğe girmez), `Cache-Control: public, max-age=86400`. Yalnız GET/HEAD. `/EN` ve `/TR` 404 kalır. Uygulama yolunda sondaki `/` dokunulmaz (`/app/` router'ın işi).
- **Dil seçici.** `components/marketing/LanguageSwitcher.tsx`: üst çubukta `<details>` menüsü (JS'siz çalışır; 640 px altında yalnız küre simgesi, ad ekran okuyucuya), alt bilgide bağlantı listesi. Hedef `switchLocalePath`: aynı sayfa o dilde; blog/yazar/RSS `blogLocales` dışında o dilin ana sayfası, yazı (slug dile özgü) blog listesi; `kvkk` yalnız `tr`; sayfanın `alternates`'i verilirse o kazanır (6b yazı sayfası verecek). Logo bağlantısı o dilin ana sayfası. 320 ve 390 px, açık ve koyu: yatay kaydırma yok, her dokunma hedefi ≥ 44 px.
- **`<html lang>`.** Kök belge pazarlama yolunda URL'deki dille çizilir. `I18nProvider` pazarlamada `initialLocale` alır, böylece hidrasyondan sonra kayıtlı uygulama dili (`vizcad_locale`) sayfayı ya da `lang`'ı değiştirmez (K2). Uygulama rotaları eskisi gibi.
- **`head.ts`** (`src/shared/seo/head.ts`). `buildHead` TanStack `head()` biçiminde `{ meta, links, scripts }` döner. `alternates`: yayındaki dil → o dilin yolu (`en` zorunlu). Kapalı dil: canonical `en`, hreflang yok, `og:locale:alternate` yok, `noindex` yok; `og:locale` da `en_US` (kart canonical sayfayı anlatır). JSON-LD `serializeJsonLd`'den geçer (`</script>` testi `head.test.ts`'te). Bulgu: TanStack `HeadContent` `name ?? property` başına tek meta tutar; tekrarlanan `og:locale:alternate` satırları ayrı bir `name` anahtarı taşır (`og:locale:alternate:tr`), yoksa biri dışında hepsi düşerdi. `twitter:card` ve görsel alanları da burada. Landing yer tutucusu `head()`'i bununla kurar: `Organization` + `WebSite`, `en` dışı dillerde canonical `/`. `og:image` 6d'de `defaultOg` ile gelir.
- **Site kökeni.** Head'in mutlak URL'leri `siteUrl`'den gelir. `components/marketing/siteInfo.ts`: `createServerFn` → `entry.cms.loadSiteInfo` → `AppConfig`. Yapılandırma hatası `{ ok: false }` olur, sayfa canonical'sız çizilir ve `x-vizcad-no-store` + `no-store` gönderir (bir gün önbellekte kalmasın).
- **`AppConfig.appEnv`.** `APP_ENV`'den: `production`, `staging`, ayarsızsa `development` (yerel). Başka değer `ConfigError`.
- **`buildRobotsTxt`** (`src/server/cms/robots.ts`, rota `src/routes/robots[.]txt.ts`). Production: `User-agent: *` ve GPTBot, ClaudeBot, PerplexityBot, Google-Extended için ayrı ama aynı gruplar (K11; kendi grubu olan tarayıcı `*` grubunu okumaz). `Allow: /`, `Allow: /api/blog/image/`; `Disallow: /app`, `/admin`, `/api/`, `/s/`, `/dev/`, `/onboarding`, `/invite/`, `/guest-invite/` ve legacy `/dashboard`, `/file/`, `/shared/`. Giriş/kayıt ekranları açık (`noindex`'i görebilsinler). `Sitemap: {siteUrl origin}/sitemap.xml`. Staging ve yerel: `Disallow: /`, sitemap satırı yok. Test kendi RFC 9309 eşleştiricisiyle (en uzun kural, eşitlikte `Allow`) her tarayıcı için `/api/blog/image/blog%2Fx.webp` izinli, `/api/app/x` yasak. `public/robots.txt` silindi (statik dosya Worker'ın önünde servis edilirdi).
- **Sitemap iskeleti** (`src/server/cms/sitemap.ts`, `programs/cms/public.ts`). `/sitemap.xml` (legacy adres) artık dizin; `sitemapLocales` = `blogLocales` (bugün `['en']`), dil başına `/sitemaps/{locale}.xml`. 6a'da D1 okunmaz: tek dizine açık URL `en` landing (`en` + `x-default` alternatifleriyle). Listede olmayan dil 404 (önbelleğe girmez). XML kaçışı tek fonksiyonda. 6b–6e girdileri ekler; 6d yayındaki sayfası olan her dili `sitemapLocales`'a katar.
- **`platformRole`, `canManageContent`.** `SessionSummary.platformRole` aynı oturum sorgusunda `user.role`'den okunur. `platformRoleOf`: yalnız tam `'admin'` (legacy de `=== "admin"` karşılaştırıyordu; `"user,admin"`, `Admin` admin değil). `permissions.ts`: `decideContent` (gerekçeli: `NOT_PLATFORM_ADMIN`, `ACCOUNT_SUSPENDED`, `EMAIL_UNVERIFIED`) ve `canManageContent`. Test sekiz birleşimin yalnız birinde izin verildiğini ve her koşulun tek başına düşürüldüğünü denetler.
- **`/api/cms` dağıtıcısı** (`http/cms.ts`, `routes/api/cms/$.ts`, `entry.cms.handleCms`). Sıra: bilinen işlem (yoksa 404, CSRF'ten de önce) → CSRF (`trustedOrigins`) → oturum (401; askıdaki hesap 401) → `decideContent` (403 `PermissionDenied`, gerekçe yanıtta yok) → yazımlarda `cmsWrite` hız sınırı (yönetici ve IP başına saatte 600) → `Schema` → program. Yanıt `private, no-store`. Hata eşlemesi `respond.ts` `STATUS` üzerinden, yeni hata etiketi gerekmedi. 6a işlemleri yalnız önbellek ekranınınkiler (`programs/cms/cache.ts`): `listPurges` (kuyruk, toplam, başarısız sayısı, `configured`), `drainPurges` (`DRAIN_MAX_CALLS`), `purgeUrls` (≤ 100 URL; yalnız `siteUrl` origin'i, sorgusuz ve pazarlama alanında; başkası 400 `ValidationError`, hiçbir şey kuyruğa girmez; kuyruğa yazar ve `PUBLISH_MAX_CALLS` ile hemen boşaltır), `purgeHost` (girdisiz; yalnız `siteUrl` hostu, tek çağrı). Yapılandırma yoksa üç yazım işlemi `CacheError` (502) döner ve kuyruğa yazmaz; `listPurges` çalışır.
- **Bulgu: boş `Schema.Struct({})`** `onExcessProperty: 'error'` ile de fazla alanı ve diziyi kabul ediyor (Effect 4.1.5). Girdisiz CMS işlemleri `Schema.Record(Schema.String, Schema.Never)` ile çözülür (`{}` dışında her gövde 400). `/api/app`'teki girdisiz işlemler (`listMyWorkspaces` vb.) aynı açığı taşıyor; zararsız (girdi okunmuyor), bu PR'da dokunulmadı.
- **Staging `_headers`.** `scripts/noindexHeaders.ts` Vite eklentisi, yalnız `client` ortamında ve `vite build`'de: staging build `dist/client/_headers` (`/*` → `X-Robots-Tag: noindex, nofollow`) yazar, production build (`CLOUDFLARE_ENV=production`) yazmaz. İkisi de bu PR'da gerçek build ile denendi (`dist-production` sonra silindi). Yanıt başlığı (`edge/noindex.ts`) zaten vardı.
- **`/dev/cms-probe`** değişmedi; yerelde 200, ilk istek `miss`.
- **Worker giriş boyutu** (aynı yöntem: `dist/server/index.js` + statik chunk'lar): önce 937,5 kB (gzip 211,7 kB), sonra 942,9 kB (gzip 213,5 kB), +5,4 kB (gzip +1,8 kB). Artış yeni rota kayıtları, `localeRedirect` ve `marketingRoutes` eklemeleri. Girişte Effect, Drizzle ya da `entry.*` yok.
- **Yerel doğrulama** (`vite dev --port 3047`, `.dev.vars` ile `SITE_URL=http://localhost:3047`): `/` ve `/tr` 200 `miss` sonra `hit`; `/en` → `/`, `/en/faq` → `/faq`, `/tr/` → `/tr` 301; `/xx` 404; `/sitemaps/tr.xml` 404; `/tr` `lang="tr"`, canonical `/`, hreflang yok; `/` canonical + `en` + `x-default`; robots `Disallow: /`; `/api/cms/listPurges` oturumsuz 401, Origin'siz 403.

**Staging kabul komutları (deploy'dan sonra, orkestratör).** `S=https://staging.viz-cad.com`. Admin uçları için bir platform admininin oturum çerezi gerekir: staging D1'de o kullanıcıda `role = 'admin'` (uzak D1 komutu, onayla), tarayıcıda giriş, çerez geliştirici araçlarından: `C='__Secure-better-auth.session_token=…'`. Kısaltma: `cms() { local body=${2:-'{}'}; curl -s -X POST "$S/api/cms/$1" -H "origin: $S" -H 'content-type: application/json' -H "cookie: $C" -d "$body"; echo; }` ve `h() { curl -s -o /dev/null -D - "$S$1" | grep -iE '^(HTTP|x-vizcad-cache|cache-control|etag|x-robots-tag|location)'; }`.

1. **Isabet/ıska ve başlıklar.** `h /tr` (ilk: `x-vizcad-cache: miss`, `cache-control: public, max-age=0, must-revalidate`, `etag: W/"…"`, `x-robots-tag: noindex, nofollow`) → `h /tr` (`hit`, aynı ETag) → `h '/tr?utm_source=x'` (`hit`, aynı anahtar) → `E=$(curl -s -o /dev/null -D - $S/tr | awk -F': ' 'tolower($1)=="etag"{print $2}' | tr -d '\r'); curl -s -o /dev/null -w '%{http_code}\n' -H "If-None-Match: $E" $S/tr` (304) → `curl -sI $S/tr | grep -i x-vizcad-cache` (HEAD isabeti, gövdesiz) → `h /en/faq` (301 → `/faq`) → `h /xx` (404, önbellek başlığı yok) → `curl -s $S/robots.txt` (`Disallow: /`) → `curl -sI "$S$(curl -s $S/ | grep -o '/assets/[^\"]*\.css' | head -1)" | grep -i x-robots-tag` (`_headers`'tan noindex).
2. **Deploy sonrası ilk istek ıska.** Deploy'dan önce `h /` → `hit`. `pnpm deploy:staging`. Sonra `h /` → `miss` (yeni `BUILD_ID` anahtarı), ikinci `h /` → `hit`. Varlıklar: `curl -s $S/ | grep -o '/assets/[^"]*' | sort -u | while read a; do curl -s -o /dev/null -w "%{http_code} $a\n" "$S$a"; done` (hepsi 200).
3. **Kuyruk üzerinden gerçek temizleme.** `h /tr` iki kez (`hit`) → `cms purgeUrls "{\"urls\":[\"$S/tr\"]}"` (beklenen `"purge":{"done":1,"failed":0,"dropped":0,"queued":1,"calls":1}`) → `h /tr` (`miss`) → `cms listPurges` (yalnız +60 s satırı) → 60 s bekle → `cms drainPurges` (`done:1, queued:0`) → `cms listPurges` (`total:0`). Yabancı host reddi: `cms purgeUrls '{"urls":["https://viz-cad.com/"]}'` (400 `ValidationError`, API çağrısı yok). 100 URL sınırı: `U=$(for i in $(seq 2 101); do printf '"%s/blog/page/%d",' "$S" $i; done); cms purgeUrls "{\"urls\":[${U%,}]}"` (beklenen `done:100, calls:1`; API'nin 100 URL'yi tek çağrıda kabul ettiğini gösterir; sonra 60 s ve `cms drainPurges`).
4. **Hostname temizleme.** `h /` ve `h /tr` (`hit`) → `cms purgeHost` (beklenen `"hostname":"staging.viz-cad.com"`, `done:1, calls:1`) → `h /` ve `h /tr` (ikisi de `miss`). Hız sınırı: `for i in 1 2 3 4 5 6; do cms purgeHost; done` (dakikada 5; 429 gelirse yanıtta `failed:1`, `cms listPurges` satırında `lastError: "rate-limited"`, `notBefore` +60 s). Sonuçlar (100 URL, hostname dakikada 5 / kova 25) buraya not edilir.
5. **Iska ve isabet `cpuTime`.** `/dev/cms-probe` 6b-2'de kaldırıldı; ölçüm gerçek yazı sayfasıyla yapılır (§7.5'in 6b satırı).
   - **Önce:** 6b staging adımları 1–5 (6b-1 notları: örnek veri, görseller, `pnpm db:materialize:staging`, `pnpm deploy:staging`). Bunlar olmadan `/blog/step-vs-iges` 404 döner ve ölçüm anlamsızdır.
   - **Terminal 1 (tail):** `pnpm wrangler tail vizcad-rewrite --format json | jq --unbuffered -c 'select(.event.request.url? // "" | test("/blog(/step-vs-iges)?$|staging\\.viz-cad\\.com/(tr)?$")) | {url: .event.request.url, status: .event.response.status, cpu: .cpuTime, wall: .wallTime, outcome}' | tee .wrangler/cpu-tail.jsonl`. Filtre `/blog` listesini de alır.
   - **Terminal 2:** `m() { curl -s -o /dev/null -w "%{http_code} %header{x-vizcad-cache} $1\n" "$S$1"; }` (curl ≥ 7.84).
   - **Iska turu (10 kez):** `for i in $(seq 10); do for p in /blog/step-vs-iges /blog /; do cms purgeUrls "{\"urls\":[\"$S$p\"]}" >/dev/null; m $p; done; done | tee .wrangler/cpu-miss.txt`. Her istekten önce o adres temizlenir.
   - **İsabet turu (ayrı döngü, yaklaşık 10 örnek):** önce bir kez `for p in /blog/step-vs-iges /blog /; do m $p; done` (doldurur), sonra `for i in $(seq 10); do for p in /blog/step-vs-iges /blog /; do m $p; done; done | tee .wrangler/cpu-hit.txt`.
   - **Sayma kuralı:** istekler sırayla gittiği için tail satırları curl satırlarıyla sırayla eşleşir. Satır sayıları tutmazsa tur tekrarlanır. Iska örneği yalnız curl satırı `200 miss` ise, isabet örneği yalnız `200 hit` ise sayılır. Diğerleri (404, 5xx, beklenmeyen `hit`/`miss`) atılır ve not edilir.
   - İzolatın ilk isteği (modül değerlendirmesi) ayrı yazılır. Sayfa başına medyan ve en yüksek `cpu`, §7.5'teki ≤ 8 ms ıska ve ≤ 2 ms isabet bütçesiyle karşılaştırılır.
6. **Zone AI bot ayarları (salt okunur).** Cloudflare panosu → viz-cad.com → Security → Bots: "Block AI bots" ve "Manage your robots.txt" durumu not edilir; açıksa değişiklik kullanıcı onayıyla (K11).

### 6a-2 · İnceleme düzeltmeleri ve geçiş öncesi açıklar (PR #32)
- **Açık yönlendirme kapatıldı:** `/en//evil.com` ve `/en/\evil.com` önceden `http://evil.com/` adresine 301 veriyordu. Artık `/en` sonrası baştaki eğik çizgiler teke iniyor ve `location` her zaman `url.origin + yol`. Bunun testi var.
- **Dil düğmesi:** en az 44×44 px; menü genişliği `w-44`, en fazla ekran − 24 px. Ekran okuyucu etiketi sayfanın dilinde (`LANGUAGE_LABEL`, 5 dil).
- **Temizleme kuyruğu:** adresin yalnız origin ve yolu yazılıyor; kullanıcı:şifre ve fragment saklanmıyor.
- **Geçişten önce yapılacaklar (bu PR'da yok):**
  1. Production'da uygulama ve giriş sayfalarına `X-Robots-Tag: noindex` başlığı eklenecek. Bugün yalnız robots meta var, başlık sadece staging'de.
  2. robots.txt ve sitemap'ler artık bütün env'i çözüyor. İlgisiz bir yapılandırma hatası bu dosyaları 500 yapıyor, Google 5xx robots'u "hiçbir şeyi tarama" diye okuyor. Ya bu dosyalar için yalnız `SITE_URL` ve `APP_ENV` çözülecek, ya da geçişte env doğrulanacak.
  3. Yeni sitemap bugün yalnız `/`'yi listeliyor. Canlıdaki `/faq`, `/contact`, `/modelsnap`, `/blog` ve yazılar 6b/6d/6f gelmeden geçiş yapılmamalı.
- **Sonraki iş:** route gölgeleme testi bugün elle yazılmış bir liste. Router'ın route listesinden üretilmesi 6b'ye kaldı.

### 6a staging kabulü · ilk tur (27 Kasım 2026, 955ab05, staging.viz-cad.com)
- **Çalışanlar:**
  - **Önbellek:** `/tr` ikinci istekte `x-vizcad-cache: hit` dönüyor; sorgu metni (`?utm_source=x`) aynı kayda gidiyor.
  - **Tarayıcıya giden başlık:** `cache-control: public, max-age=0, must-revalidate` ve `x-robots-tag: noindex, nofollow`.
  - **Yönlendirmeler:** `/en/faq` → `/faq` 301; `/en//evil.com` aynı alanda kalıyor (`/evil.com`).
  - **Dosyalar:** `robots.txt` = `Disallow: /`; `sitemap.xml` 200 dönüyor.
  - **Varlıklar:** Sayfadaki bütün `/assets/*` adresleri deploydan sonra 200 dönüyor ve CSS'te `X-Robots-Tag` var.
- **Bulgu:** Önbellekten gelen sayfada `ETag` başlığı yok, `If-None-Match` ile 304 dönmüyor (tam 200 geliyor). `edgeCopy` zayıf ETag yazıyor ama bu ETag hit cevabına ulaşmıyor. Muhtemel sebep: Cloudflare, Cache API ya da sıkıştırma katmanında zayıf ETag'i atıyor. Doğruluğu bozmuyor; sadece tarayıcı yeniden doğrulamasını pahalı kılıyor. 6b başında incelenecek. Seçenek: ETag'i ayrı bir başlıkta taşımak ya da `Last-Modified` + `If-Modified-Since` kullanmak.
- **Bekleyenler:** Gerçek temizleme, alan adı temizleme ve hız sınırları, CPU süresi (`wrangler tail`) için staging'de platform admini bir oturum gerekiyor. Bunun için staging test hesabının `role='admin'` yapılması lazım; kullanıcı onayını bekliyor. Deploy sonrası ilk isteğin miss olduğu bir sonraki deployda ayrıca ölçülecek.

## Uygulama notları · Faz 6b

### 6b-1 (PR: `rewrite-faz6b`)

**ETag hatası (6a kabulündeki bulgu).**
- **Sebep.** Staging'de `/robots.txt` ve `/sitemap.xml` (metin, XML) isabette `etag` taşıyor. HTML sayfaların hiçbiri taşımıyor; ıskada da, `accept-encoding: identity` ile de yok. Yani sıkıştırma değil. Cloudflare'in HTML'i değiştirebilen zone özellikleri (Email Obfuscation varsayılan açık, Automatic HTTPS Rewrites) `text/html` yanıttaki ETag'i siliyor (developers.cloudflare.com/cache/reference/etag-headers: zayıf ETag'in korunması için bu özellikler kapatılmalı). Kod ETag'i doğru yazıyordu.
- **Düzeltme** (`services/EdgeCache.ts`). Kenar kopyası `ETag`'in yanında `Last-Modified` (put zamanı, saniye) da taşır.
  - `isNotModified`: istekte `If-None-Match` varsa yalnız o karar verir (RFC 9110 §13.2.2). Yoksa `If-Modified-Since` ≥ `Last-Modified` ise 304.
  - Yalnız isabet 304 döner. Iska kendi doğrulayıcısını yeni ürettiği için 304 vermez; aksi hâlde temizleme ve yeniden çizim aynı saniyede olursa eski sayfa onaylanırdı (test bunu yakaladı).
  - Kalan risk: tarayıcının aldığı kopya ile temizleme sonrası yeni kopya aynı saniyede yazılırsa tarayıcı bir sonraki temizlemeye (+60 s ikinci temizleme) kadar eski sayfayı tutar.
  - ETag'i ayrı bir başlıkta taşımak işe yaramaz: tarayıcı `If-None-Match`'i yalnız `ETag` başlığından üretir.
- **Alternatif (kullanıcı onayı gerekir).** Zone'da pazarlama yolları için Email Obfuscation'ı kapatan bir Configuration Rule. ETag'i de geri getirir. `Last-Modified` buna gerek bırakmıyor; ancak staging doğrulamasında `Last-Modified` de silinirse tek yol bu olur.
- **Staging doğrulaması** (deploy'dan sonra; `S=https://staging.viz-cad.com`):
  1. `curl -s -o /dev/null -D - $S/tr | grep -iE '^(x-vizcad-cache|etag|last-modified)'` iki kez çalıştırılır. İkincisinde `x-vizcad-cache: hit` ve `last-modified: …` olmalı; `etag` yine olmayabilir.
  2. `LM=$(curl -s -o /dev/null -D - $S/tr | awk -F': ' 'tolower($1)=="last-modified"{print $2}' | tr -d '\r'); curl -s -o /dev/null -w '%{http_code}\n' -H "If-Modified-Since: $LM" $S/tr` → `304`.
  3. Eski tarih tam sayfa verir: `curl -s -o /dev/null -w '%{http_code}\n' -H 'If-Modified-Since: Thu, 01 Jan 2026 00:00:00 GMT' $S/tr` → `200`.
  4. Tarayıcıda: geliştirici araçları → Network → `/tr` iki kez yenilenir. İkinci istek `If-Modified-Since` gönderir ve 304 alır.
  5. `last-modified` de gelmiyorsa zone kuralı gerekir (yukarıdaki alternatif). Sonuç buraya not edilir.

**Kapsam kararları.**
- **Kategori ve etiket sayfaları yapılmadı.** §0 bunları "Yok (sonra)" sütununa koyuyor (zayıf içerik; kategori yalnız etiket olarak görünür). Orkestratörün görev metninde 6b'de sayılmışlardı; doküman kazanır. Kategori kartlarda ve yazıda etiket olarak görünür, etiketler yazının altında listelenir (bağlantısız).
- **Okuma yedeği yok (§1.5).** Görev metni "çeviri satırı olmayan yazı `en` okunur" diyordu; doküman tersini söylüyor ve test de buna göre: `post_translations(en)` satırı olmayan legacy yazı genel tarafta 404. Staging'de veri script'le gelir.
- **Migration yok.** 0016'nın tabloları yetti; sıradaki numara (0019) boş kaldı.

**Yapılanlar.**
- **`renderMarkdown`** (`server/cms/markdown.ts`) §4.3'teki kurallarla çalışır.
  - Ham HTML kaçışlanmış metin olur; blok düzeyindeki HTML kendi paragrafını alır.
  - Bağlantılar yalnız `https:`, `mailto:` ve göreli; `javascript:`, `data:`, `http:` ve `//host` metin kalır. Referans bağlantıları aynı kurallardan geçer.
  - Görseller yalnız `blog/` anahtarı ya da `https://viz-cad.com`; `cms_assets`'ten bilinen boyut ve `srcset` eklenir.
  - h1 h2'ye iner (sayfada tek h1 yazı başlığıdır). `toc` h2–h3'ten çıkar. Okuma süresi dil hızıyla hesaplanır.
  - Uyarılar: ham HTML etiketleri, düşen bağlantılar, dış görseller.
  - Yalnız kayıtta ve script'te çalışır: Worker sunucu paketinde mdast/micromark yok (build'de doğrulandı).
- **`slug.ts`** §4.2: 5 dilin harfleri, ayrılmış `page` ve `rss.xml`, 96 karakterde kelime sınırı, `-2`/`-3` tekilleştirme.
- **Genel programlar** (`programs/cms/blog.ts`): `listPublicPosts`, `getPublicPost`, `getPublicAuthor`, `latestPosts`, `sitemapPosts`.
  - Sayfa başına en çok 3 sorgu, tek `db.batch`'te. Görünürlük §2'deki gibi. Eski slug 301 alır, arşiv 410, `blogLocales` dışı 404.
  - İlgili yazılar legacy puanıyla seçilir (kategori +2, ortak etiket +1); eşitlikte en yeni öndedir, adaylar son 60 yazı.
- **Bulgu: D1 batch satırları nesne olarak döner.** Birleştirilen tablolarda aynı adlı iki sütun (`slug`, `r2Key`, `width`…) tek alana çöküyor ve sonraki her alan kayıyordu (bellek D1 testinde JSON sütunu `undefined` okundu). Birleşik sütunlar artık kendi SQL adlarıyla seçiliyor (`named`). Yeni sorgularda aynı kural geçerli.
- **Sayfalar** (`routes/{-$locale}/blog/*`, `authors/$slug`): SSR, edge cache, mobil öncelikli, JS'siz okunur.
  - `/blog/page/1` → `/blog` 301. Sayfa sayısı dışı 404. `0`, baştaki sıfır ya da fazladan parça 404.
  - 410'u sunucu fonksiyonu `setResponseStatus` ile verir (yerelde doğrulandı). 404 `notFound()`. 500 `x-vizcad-no-store` taşır.
  - Kapak boyutu biliniyorsa `width`/`height` yazılır, yoksa 1200:630 kutusu kullanılır (CLS 0). Listedeki ilk kapak ve yazı kapağı `fetchpriority="high"`.
  - Yazı gövdesi `.blog-prose` (`styles.css`): 17 px, ≤ 75 karakterlik satır. Tablo ve kod kendi içinde kayar.
  - Görünüm tipleri `shared/blogTypes.ts`'te tutulur; istemci `#/server`'a hiç bağlanmaz.
- **Head ve JSON-LD.** `BlogPosting` (`author` → `Person @id`, `publisher` → org, `isPartOf` → `Blog`), `Blog`, `ProfilePage` + `Person`, `BreadcrumbList`, `Organization`. OG `article:*` etiketleri ve RSS `alternate` bağlantısı eklendi. `HeadImage` boyutu artık isteğe bağlı (legacy kapakların boyutu bilinmiyor).
- **RSS, sitemap, llms.txt.**
  - `/blog/rss.xml`: son 20 yazı, `description` = özet.
  - `en` sitemap: landing, `/blog` (yalnız ilk sayfa), yayındaki yazılar (`lastmod` = çeviri `updatedAt`) ve yazısı olan yazarlar. Geçiş öncesi madde 3'ün blog kısmı böylece kapandı.
  - `/llms.txt`: yalnız var olan sayfalar (landing, blog), son 30 yazı, dil ana sayfaları.
  - Hepsi önbellekli; Db hatası 500 döner ve önbelleğe girmez.
- **`/api/blog/image/{key}`** (`http/blogImage.ts`):
  - Anahtar ham yoldan bir kez çözülür, legacy gibi. Yalnız `blog/` kabul edilir; `..` ve bozuk kaçış 404 olur.
  - `immutable` bir yıl, R2 ETag'i ve `nosniff`. SVG ve raster olmayan her tür `CSP: sandbox` alır. Türü olmayan nesne legacy gibi `image/jpeg` verilir.
  - Görseller Cloudflare önbelleğine girmiyor, legacy de girmiyordu. Her istek Worker ve R2'den geçer; trafik artarsa sonraki iş.
- **Legacy JSON uçları** (`/api/blog`, `/api/blog/{id}`, `/api/blog/slug/x`, `/api/blog/upload`) ve `/media/*` yeni Worker'da yok; rota testi 404'ü denetliyor.
- **`materializeLegacyTranslations`** (`scripts/`, Node).
  - Yayındaki ve arşivdeki yazılar `post_translations(en)`'e, taslaklar `post_drafts(en)`'e yazılır (revision 0, görünmez). `INSERT … ON CONFLICT DO NOTHING` ile idempotent.
  - `--source-wins` yalnız `posts.updatedAt` daha yeni olan satırları günceller ve `publishedAt`'e dokunmaz. Aynı saniye olup metni farklı olan satırlar (başlık, özet, slug, içerik uzunluğu) raporda ayrı listelenir.
  - **D1 ifade sınırı (100 KB).** Uzun yazı parçalı yazılır. Satır `readTimeMin = -1` ile başlar (taslakta `revision = 2147483647`), içerik ≤ 60 KB'lık parçalarla eklenir, son ifade gerçek değeri koyar. Var olan bir satır bu korumayla hiç eşleşmez. Yarıda kalan çalışmanın çeviri satırı bir sonraki çalışmada UPDATE ile yerinde tamamlanır (inceleme düzeltmesi 7); yarım taslak satırı silinip yeniden yazılır. Genel okumalar `readTimeMin > 0` şartı arar, yarım satır görünmez.
  - Başlık > 120 ya da özet > 300 olan yazı kopyalanmaz, `rejected` olarak raporlanır (tablo kontrolü).
  - Yazar slug'ları addan üretilir (`-2` çakışmada), yalnız `slug IS NULL` satırlara.
  - Rapor: ham HTML etiketleri, kuraldışı slug'lar, düşen bağlantılar, dış görseller. Doğrulama sorguları `publishedWithoutEn` ve `halfWritten` 0 olmalı (cutover kapısı).
  - Komutlar: `pnpm db:materialize:staging` (`scripts/staging.ts materialize`, staging koruması ile) ve `pnpm db:materialize:local`.
- **Örnek veri** (`scripts/fixtures/blogLegacySample.ts`): legacy biçimli 17 yazı (`fixture-` önekli). İçinde legacy görsel URL'li ve kapaklı bir yazı, ham HTML'li bir yazı, kuraldışı slug'lı bir yazı, bir taslak, bir arşiv ve ikinci liste sayfası için 12 yazı var. Görseller R2'de `blog/fixture/cover-step.png` (1200×630) ve `blog/fixture/step-tree.png`.
- **Pazarlama başlığı 320 px.** 6a kabuğu 320 px'te 6 px taşıyordu ("Sign in" ve "Start free" iki satıra iniyordu). `sm` altında aralıklar daraltıldı; sağ kenar 16 px boşlukta.

**Ölçümler.**
- **Worker giriş boyutu** (aynı yöntem: `dist/server/index.js` ve statik chunk'lar). Önce 944,8 kB (gzip 214,2 kB), sonra 946,1 kB (gzip 215,0 kB): +1,3 kB (gzip +0,8 kB). Girişte Effect, Drizzle ya da `entry.*` yok.
- **Lighthouse** (13.6.0, mobil). Yerelde `pnpm build` + `wrangler dev`, yerel D1/R2, `APP_ENV=production`, örnek veri ve script sonrası; iki koşu:

  | Sayfa | Performans | Erişilebilirlik | En iyi uygulamalar | SEO |
  |---|---|---|---|---|
  | `/blog` | 88 / 88 | 100 | 100 | 100 |
  | `/blog/step-vs-iges` | 91 / 88 | 100 | 100 | 100 |
  | `/authors/deniz-fixture` | 90 / 93 | 100 | 100 | 100 |
  | `/` (karşılaştırma, 6a) | 95 / 92 | 100 | 100 | 100 |

  - CLS 0, TBT 0. Gözlenen LCP 90 ms.
  - Simüle LCP 3,5–4 s. Sebep blog değil, pazarlama kabuğunun ilk JS'i: her pazarlama sayfası (landing dahil) 271 KiB gzip JS yüklüyor. Yalnız `index` chunk'ı 155 KiB gzip (528 KB ham, Radix içinde), ayrıca `i18n` 34 KiB ve `Button` 19 KiB.
  - §7.5 bütçesi ≤ 120 KB. Blog sayfalarında LCP bir kapak görseli olduğu için bu JS ile bant genişliğini paylaşıyor.
  - Blog tarafında yapılanlar: ilk kapak `eager` + `fetchpriority="high"`, Radix avatar çıkarıldı.
- **320/390/1280, açık ve koyu.** Yatay kaydırma yok, başlık 16 px kenar boşluğunda. Metin içi bağlantılar dışında her dokunma hedefi ≥ 44 px (metin içi bağlantılar WCAG 2.5.8 istisnası).

**Staging adımları (orkestratör, onaylı uzak komutlarla).**
1. `pnpm db:migrate:staging` (yeni migration yok; denetim için).
2. Örnek veri:
   - `node scripts/fixtures/blogLegacySample.ts .wrangler/blog-fixture.sql`
   - `pnpm exec wrangler d1 execute vizcad-staging --remote --file=.wrangler/blog-fixture.sql`
   - İki görsel: `pnpm exec wrangler r2 object put vizcad-files-staging/blog/fixture/cover-step.png --file <1200×630 png> --content-type image/png --remote`, `step-tree.png` için de aynısı.
3. Script öncesi: `curl -s -o /dev/null -w '%{http_code}\n' $S/blog/step-vs-iges` → 404, `/blog` "No posts yet".
4. `pnpm db:materialize:staging`. Rapor kullanıcıya gösterilir. Beklenen: `rawHtml` = `legacy-raw-html`, `nonconformingSlugs` = `Legacy_Odd_Slug`, iki doğrulama sayısı 0.
5. `pnpm deploy:staging`. Yeni `BUILD_ID`, script öncesi önbelleğe girmiş boş `/blog`'u geçersiz kılar; alternatif `cms purgeHost`.
6. Kontroller:
   - `/blog` 200 ve 2 sayfa; `/blog/page/2` 200; `/blog/page/1` → `/blog` 301; `/blog/page/3` 404.
   - `/blog/step-vs-iges` 200 ve görseller 200: `curl -s $S/blog/step-vs-iges | grep -o '/api/blog/image/[^"]*' | sort -u | while read u; do curl -s -o /dev/null -w "%{http_code} $u\n" "$S$u"; done`.
   - `/blog/Legacy_Odd_Slug` 200. `/blog/legacy-raw-html` 200 ve gövdede `&#x3C;script>` var, `<script>alert` yok.
   - `/blog/fixture-draft` 404, `/blog/fixture-archived` 410, `/authors/deniz-fixture` 200, `/tr/blog` 404.
   - `/blog/rss.xml`, `/sitemaps/en.xml` (blog, yazılar, yazar) ve `/llms.txt` 200.
   - `/api/blog/image/users%2Fx` 404, `/api/blog` 404.
7. JS kapalıyken yazı okunuyor (Chrome → Ayarlar → JavaScript kapalı). Ekran 320/390/1280, açık ve koyu.
8. Iska `cpuTime`: 6a adım 5'teki `wrangler tail` filtresi `/blog/step-vs-iges|/blog$` ile. Her turda `cms purgeUrls` ve `h`. Sonuç §7.5 bütçesiyle (≤ 8 ms ıska, ≤ 2 ms isabet) karşılaştırılır.
9. Lighthouse performans staging'de (staging `noindex` olduğu için SEO orada 100 olamaz; SEO yukarıda yerelde ölçüldü). Rich Results Test'e yazı ve yazar sayfasının HTML'i kod olarak yapıştırılır.
10. ETag ve `Last-Modified` doğrulaması yukarıda.

**Açık.**
- Pazarlama ilk JS'i 271 KiB gzip, bütçe 120 KB. Kabuk işi (6f ya da ayrı PR).
- Staging ölçümleri: ıska `cpuTime`, Lighthouse performans ve Rich Results.
- `renderMarkdown` CPU kapısı ölçümü (§7.5 madde 1) admin uçlarıyla 6c'de; Worker içinde ilk kez orada çalışacak.
- Blog görselleri Cloudflare önbelleğinde değil.
- 6b-2 ayrı PR'da (aşağıda).

### 6b-2 (PR: `rewrite-faz6b-2`, 6b-1'in üstünde)

- **Uygulama ve giriş yönlendirmeleri** (`server/edge/legacyRedirect.ts`, Effect'siz, `src/server.ts`'te `localeRedirect`'ten sonra, önbellekten ve router'dan önce):
  - `/dashboard` → `/app`, `/file/{id}` → `/app/files/{id}`, `/login` → `/sign-in`, `/signup` → `/sign-up`. 301, `private, no-store`, pazarlama önbelleğine girmez.
  - `/ModelSnap` ve `/modelsnap` → `/` (K12). 301, `public, max-age=86400`.
  - Sorgu her zaman atılır (`/signup?invite=x` → `/sign-up`). Sondaki `/` kabul edilir.
  - `/file/{id}` yalnız tek parçalı `[A-Za-z0-9_-]{1,64}` kimlik alır. `/file/a/b`, `/file/` ve `.` içeren kimlik router'a gider ve 404 olur.
  - Yalnız GET ve HEAD.
- **`/author/{userId}`** (`routes/author/$userId.ts`, `http/legacyAuthor.ts`, `legacyAuthorPath`): D1 gerektiği için rota.
  - Yazarın slug'ı ve yayında bir `en` yazısı varsa `/authors/{slug}`, yoksa `/blog`. 301, `private, no-store` (slug değişebilir).
  - Kullanıcı kimliği yanıtta hiç görünmez.
- **Rota gölgeleme testi router'dan üretiliyor** (`src/routes.test.ts`, 6a-2'den devir).
  - `routesById`'deki her yaprak rota için yolundan örnek bir URL üretilir: `$page` → `2`, `{$locale}` → `en`, splat → iki parça, diğer parametreler `x1`.
  - Her URL kendi rotasına çözülmeli. `{-$locale}` rotaları `/tr` önekiyle de çözülmeli, diğer rotalar önekle 404 olmalı.
  - Yeni rota bu dosya değişmeden kapsanır; en az 45 rota şartı listenin boş kalmasını engeller.
  - Elle yazılmış uygulama/API listesi kalktı. Dil öneki, blog ve legacy durumları için açık testler duruyor.
  - Mutasyon denemesi: `parseLocaleParam` `app` ve `sign-in`'i dil saysa bile test geçiyor. TanStack statik rotaları isteğe bağlı parametreden önce sıralıyor, yani önek bu rotaları gölgeleyemiyor. Asıl koruma bu sıralama; test, her rotanın hâlâ kendine çözüldüğünü denetliyor.
- **`/dev/cms-probe` kaldırıldı** (rota, `programs/cms/probe.ts` ve testi, `entry.cms.loadCmsProbe`, `CMS_PROBE_PATH` ve önbellek yolu listesindeki yeri).
  - 6a kabulünün 5. adımı (ıska `cpuTime`) henüz koşmadı ve probe'u kullanıyordu. §7.5 ölçümü 6b'de gerçek yazı sayfasıyla yapmayı öngörüyor ve yazı sayfası aynı biçimde (pazarlama kabuğu + tek batch'te ≤ 3 sorgu) daha gerçekçi. Bu yüzden 5. adım `/blog/step-vs-iges` ile yeniden yazıldı (yukarıda).
  - Adımı probe ile koşmak isteyen 6b-1'i (bu PR'dan önce) deploy edebilir; 6b-1'de probe duruyor.
  - `devOnly` (`components/dev/guard.ts`) artık kullanılmıyor, ama genel bir yardımcı ve testi var; kaldı.
- **Worker giriş boyutu.** 6b-1'e göre 946,1 kB → 947,9 kB (gzip 215,0 → 215,3 kB). Artış yönlendirme modülü ve yeni rota kaydından geliyor.
- **Yerel doğrulama** (production build, `wrangler dev`, `APP_ENV=production`):
  - 301: `/dashboard` → `/app`, `/file/abc123` → `/app/files/abc123`, `/login?next=x` → `/sign-in`, `/signup?invite=abc` → `/sign-up`, `/ModelSnap` → `/`, `/author/fixture-author` → `/authors/deniz-fixture`, `/author/nobody` → `/blog`.
  - 404: `/file/a/b` ve `/dev/cms-probe`.
- **Staging kontrolü:** `for p in /dashboard /file/abc123 /file/a/b '/login?next=x' '/signup?invite=x' /ModelSnap /author/fixture-author /author/nobody /dev/cms-probe; do curl -s -o /dev/null -w "%{http_code} %{redirect_url} <- $p\n" "$S$p"; done`. Beklenen sonuçlar yerel doğrulamadakiyle aynı.

### 6b-1 · İnceleme düzeltmeleri (PR #33)
Her düzeltmenin, düzeltme olmadan kırılan bir testi var (düzeltme geri alınarak denendi).

1. **Bozuk sosyal bağlantı yazar sayfasını boşaltıyordu.** `{"web":"https://exa mple.com"}` önek kontrolünden geçiyor, SSR'da `new URL` atıyordu; 200 ve boş gövde önbelleğe girebiliyordu.
   - `httpsLinks` artık `URL.canParse` da istiyor (`programs/cms/blog.ts`).
   - **Genel koruma** (`services/EdgeCache.ts`, `isCompleteHtml`): ıskada HTML 200'ün gövdesi tamamen okunur. Yalnız `</html>` ile biten ve React'in hatalı sınır işareti taşımayan (`<!--$!-->`, `$RX("`) belge saklanır. Akış hata verirse, gövde boş ya da yarımsa ziyaretçi `500` + `no-store` alır, hiçbir şey saklanmaz, log `edge-cache.render-incomplete`.
   - Yerelde doğrulandı (`pnpm build` + `vite preview`, yerel D1): gerçek sayfalar `</body></html>` ile bitiyor, işaret yok, ikinci istek `hit`. Bozuk bağlantılı yazar sayfası 200 dönüyor ve yalnız `x.com` listeleniyor.
   - Bedel: ıskada HTML akışla değil, tamamı okunduktan sonra gider (sayfalar ~15 KB). İsabet değişmedi.
2. **Sunucu hatası 200 "Something broke" veriyordu.** `markGone` yerine `markStatus` (`components/marketing/blog/data.ts`): 410 ve 500 SSR yanıtına yazılır; 404 rotanın `notFound()`'u olarak kalır. Hata sonucu `x-vizcad-no-store` + `no-store` taşır; edge cache yalnız 200/301 saklar. Yerelde ConfigError artık 500 döndü.
3. **İlgili yazılar ve temizleme uyuşmuyordu.** `pickRelated` yalnız puanı > 0 olanları alır (ortak kategori ya da etiket), `affectedUrls`'in `sharesTopic` kuralıyla aynı. Ortak konusu olmayan yazı ilgili listesine girmez; liste 3'ten kısa olabilir.
4. **Script doğrulama başarısızken 0 ile çıkıyordu.** `materializeVia` sayıları ve başarısız kontrolleri döner (`failedChecks`: tam 0 olmayan her sayı, NaN dahil). `--local` ve `staging.ts materialize` raporu basar ve başarısızlıkta 1 ile çıkar.
5. **Kötü niyetli girdi 404 alıyor, 500 değil.**
   - `BLOG_PAGE_MAX = 10000` ve `BLOG_SLUG_MAX = 1024` (`shared/marketingRoutes.ts`) rota ve sunucu tarafından ortak kullanılır.
   - `/blog/page/$page` her sayfa numarasıyla eşleşir; sınır dışında loader `notFound()` atar (10001–99999 artık 404). Slug sınırı yazı ve yazar loader'larında da aynı.
   - El yazısı doğrulayıcılar (`throw`) kaldırıldı. Sunucu fonksiyonları ham veriyi `http/blogPages.ts`'e verir; orada `Schema` (`ListInput`, `SlugInput`) çözer, geçersiz girdi D1'e gitmeden 404 olur. `data.ts` istemciye ulaştığı için Effect içermez.
   - Legacy slug sınırı 200'den 1024'e çıktı: listelenen uzun legacy slug artık açılıyor.
6. **Bozuk UTF-8 kaçışı `URIError` atıyordu.** `server/uri.ts` `decodeComponent`: hiç atmaz, sonuçta U+FFFD varsa null. `blogImageKey` (markdown, script) ve `blogImageKeyOf` (görsel rotası) bunu kullanır. `![x](/api/blog/image/blog%2F%FF.png)` artık script'i durdurmuyor; rota 500 vermiyor (HTTP'de çerçeve bozuk kaçışı daha önce 400 ile reddediyor, kodun kendisi 404 döner).
7. **Script yeniden çalıştırma durumları.**
   - Yarım çeviri satırı (`readTimeMin = -1`) artık silinip yeniden eklenmiyor; `repair` kipindeki UPDATE ile tamamlanıyor (`halfWrittenRepaired`). Yarıda kalan `--source-wins` böylece `publishedAt`, `coverAlt` ve `ogAssetId`'yi koruyor.
   - Önceki çalışmanın kopyaladığı taslak (revision 0, `updatedByUserId IS NULL`) legacy'de sonradan yayınlandıysa `en` satırı yazıldıktan sonra silinir (`supersededDraftsRemoved`). Editörün dokunduğu taslak kalır ve raporlanır (`supersededDraftsKept`). Dışa aktarma sorgusu `scriptCopy` sütununu da okur.
8. **`fitsInOne` kaçışlanmış boyutu ölçüyor.** Tırnak yoğun yazı (2×28 000 tırnak) artık tek ifadeye sığdırılmıyor; her ifade < 100 KB.
9. **`/tr/blog` 404 sayfası kendine bağlanıyordu.** `blogHomePath`: `blogLocales` dışındaki dilde `en` blog listesine bağlanır.
10. **Arşivlenmiş yazının eski slug'ı 404 veriyordu.** Yönlendirme sorgusu artık durumu da okur: arşiv → 410 (`PostGone`), görünür → 301, diğerleri 404.
11. **Önbellekteki 301 304 verebiliyordu.** `browserResponse` yalnız `status === 200` iken 304 döner.


### 6b-2 · İnceleme düzeltmeleri (PR #34)
- PR #33'ün düzeltmeleri bu dala birleştirildi. Birleştirmede tek değişiklik: `entry.cms`'te kullanılmayan `Locale` içe aktarması silindi (probe 6b-2'de kalkmıştı).
- **docs/12:** 6a kabul ölçütü ve 6a açıkları artık ıska `cpuTime`'ını `/blog/step-vs-iges` ile ölçüyor. `/dev/cms-probe` yok.
- **CPU ölçüm adımı** (6a staging kabul adımı 5) yeniden yazıldı:
  - önce 6b staging adımları 1–5 yapılır;
  - ıska ve isabet ayrı döngülerde ölçülür, isabet için yaklaşık 10 örnek alınır;
  - örnek yalnız `200` + `x-vizcad-cache: miss` (ya da `hit`) ise sayılır;
  - tail filtresi `/blog` listesini de alır.
- **Rota testi** (`src/routes.test.ts`): üretilen döngü her rotanın örnek URL'sinde `legacyRedirectTarget(...) === null` olduğunu da denetler. Worker'ın legacy 301'i ileride eklenecek bir rotayı gölgeleyemez. Test, `/blog` için sahte bir yönlendirme eklenerek denendi ve kırıldı.
- **`/author/{userId}` testi:** kullanıcı kimliği ile slug artık farklı (`u1` → `ada`). `/author/u1` → `/authors/ada` ve `/author/ada` → `/blog`. Sorgu kimlik yerine slug'a bakacak şekilde bozulunca test kırıldı; eski test bunu yakalamıyordu.

### 6b staging kabulü (28 Kasım 2026, 5839336, staging.viz-cad.com)
- **Örnek veri:** 17 yazı (75 satır) ve iki görsel R2'ye yüklendi. Script öncesi `/blog/step-vs-iges` 404 döndü.
- **`pnpm db:materialize:staging`:** çıkış kodu 0. Sonuçlar:
  - 16 çeviri, 1 taslak.
  - `rawHtml` = `legacy-raw-html` (`div`, `script`), `nonconformingSlugs` = `Legacy_Odd_Slug`.
  - `rejected` 0; `publishedWithoutEn` 0, `halfWritten` 0.
- **Deploy sonrası adresler:**
  - `/blog`, `/blog/page/2`, `/blog/step-vs-iges`, `/blog/Legacy_Odd_Slug`, `/blog/legacy-raw-html`, `/authors/deniz-fixture`, RSS, `/sitemaps/en.xml` (18 `<loc>`) ve `/llms.txt`: 200.
  - `/blog/page/1` → `/blog`: 301.
  - `/blog/page/3`, `/blog/fixture-draft`, `/tr/blog`, `/api/blog/image/users%2Fx` ve `/api/blog`: 404.
  - `/blog/fixture-archived`: 410.
- **Görseller ve ham HTML:** Yazıdaki iki görsel 200 dönüyor. Ham HTML'li yazıda `&#x3C;script>` kaçışlı, `<script>alert` yok.
- **Eski yönlendirmeler:** hepsi 301: `/dashboard` → `/app`, `/login` → `/sign-in`, `/signup` → `/sign-up`, `/file/01ABC` → `/app/files/01ABC`, `/ModelSnap` → `/`.
- **304:** `Last-Modified` Cloudflare'den geçiyor. Aynı tarihle `If-Modified-Since` 304 döndü, eski tarihle 200. Email Obfuscation kuralına gerek kalmadı. (ETag bu cevapta da görünüyor.)
- **Bekleyenler:**
  - Iska `cpuTime`, gerçek temizleme ve alan adı temizleme: `/api/cms` için staging test hesabının admin yapılmasını bekliyor; kullanıcı onayı lazım.
  - Staging'de Lighthouse ve Rich Results.
  - JS kapalı ve 320/390/1280 görsel kontrol.

## Uygulama notları · Faz 6c

### 6c-1 (PR: `rewrite-faz6c`)

Bölünme görev metnindeki gibi: **6c-1** yazı listesi ve editörü, yayın, temizleme, markdown, CPU kapısı (bu PR). **6c-2** yazarlar (dil başına bio, kullanıcıya bağlı, K13), görsel yükleme (R2, SHA tekilleştirme, boyut ve piksel sınırları, kullanım denetimiyle silme), önbellek ekranı ve admin cilası (OG şablon kartı, kapak ve OG seçici) ayrı PR'da.

- **Tel kafes.** `design/mockups/v2/14-cms.html` hazırlanmadı (§9 "6c başlamadan onaya sunulur"). Ekranlar §9 tablosuna ve 03 §2.15'e göre yapıldı. Onay açık; ekran görüntüleri staging'de alınabilir.
- **Migration yok.** 0016'nın tabloları yetti. Sıradaki numara (0019) boş.

**Programlar** (`programs/cms/posts.ts`, testleri `posts.test.ts`). Hepsi `/api/cms` dağıtıcısından (CSRF → oturum → `canManageContent` → yazımlarda `cmsWrite` → `Schema`).
- **İşlemler:** `listPostsAdmin`, `getPostAdmin`, `createPost`, `saveDraft`, `updatePostMeta`, `previewDraft`, `publishTranslation`, `unpublishTranslation`, `archivePost`, `restorePost`, `deletePost`.
  - `previewDraft` markdown çevirdiği için (CPU) yazım gibi hız sınırına girer.
  - `saveDraft` gövdesi 192 KiB'a kadar okunur, diğerleri 16 KiB. İçerik sınırı aşan ama gövdeye sığan istek `TextTooLong` döner (alan altında gösterilir), gövdeyi aşan 413.
- **Revizyon kilidi.** Her çevirinin kendi kilidi vardır. Değeri sırayla: taslağın `revision`'ı; taslak yoksa yayındaki satırın `updatedAt`'i (saniye); o da yoksa 0. Batch'in ilk ifadesi `batch_guard` ile aynı değeri SQL'de yeniden denetler; eski kopya `ContentConflict` (409) alır. `updatePostMeta` için `posts.revision` (NULL = 0) kullanılır.
  - Kalan risk (ABA): yayından sonra kilit yayın saniyesine döner. Eski bir kopya yalnız tam o sayıyı taşıyorsa geçer. Pratikte olmaz; tek yazar platform admini.
- **Yayın batch'i** (`publishTranslation`). Tek `db.batch`'te şunlar yazılır:
  - kilit denetimi;
  - yeni slug'ı tutan yönlendirme satırının silinmesi (slug artık bu yazının);
  - çevirinin upsert'i (`contentHtml` = `renderMarkdown` + `neutraliseRenderMarkers`, yani saklanan HTML zaten güvenli; `toc`; `readTimeMin`);
  - taslağın silinmesi;
  - slug değiştiyse eski slug için yönlendirme;
  - `en` için `posts` aynası (`slug/title/excerpt/content/metaTitle/metaDescription/keywords/readTime/status/publishedAt/updatedAt/updatedByUserId`);
  - `affectedUrls` hedefleri (şimdi ve +60 s).

  Batch'ten sonra kuyruk `PUBLISH_MAX_CALLS` ile hemen boşaltılır. Boşaltma hatası (D1 ya da API) yanıtı bozmaz: içerik yayındadır, `purge: null` döner, kuyruk ve cron tamamlar.
  - **Ret sırası:** `blogLocales` dışı dil `PublishBlocked locale-closed` (D9/K14). Arşiv `archived`. Taslak yok `no-draft`. `en` yayında değilken başka dil `en-not-live` (K3; bugün `locale-closed` önce geldiği için ulaşılamaz). Eksik ya da geçersiz alan `invalid-fields` (+ alan listesi). Slug çakışması `SlugConflict`: aynı dildeki başka çeviri ya da `en` için başka yazının `posts.slug`'ı (çeviri satırı olmayan legacy yazı ve taslaklar dahil). Yarış hâlinde aynı iki `UNIQUE` kısıtı da `SlugConflict`'e eşlenir. Temizleme yapılandırılmamışsa `CacheError`; o durumda hiçbir şey yazılmaz (kural 2).
  - Legacy slug (`Legacy_Odd_Slug`) değiştirilmedikçe yeniden yayınlanabilir. Legacy yazının ilk yayın tarihi (`posts.publishedAt`) korunur.
- **Yayından kaldırma.** Metin taslağa döner (taslak zaten varsa o kalır), çeviri satırı silinir. `en` kaldırılınca `posts.status = 'draft'` olur (ayna; tüm diller 404). Başka dil yayındaysa `confirm` bayrağı ister (`PublishBlocked other-locales-live`, dil listesiyle).
  - Not: `en` dışı bir dil kaldırılıp yeniden yayınlanırsa o dilin ilk yayın tarihi kaybolur (çeviri satırı silindiği için). `en` tarihi `posts.publishedAt`'te korunur.
- **Arşiv ve geri alma.** Arşiv yazıyı 410 yapar, geri alma `en` yayındaysa `published`, değilse `draft`'a döndürür. İkisi de ayna. `deletePost` yalnız hiç yayınlanmamış yazıyı siler (taslakları cascade ile gider); diğerleri `PublishBlocked published-before`.
- **`updatePostMeta`.** Kategori, etiketler, yazar (yazar profili olan kullanıcı, yoksa `AuthorUnavailable`), kapak (`AssetUnavailable`), öne çıkan, içindekiler. Anında yayındadır; yazı genelde görünüyorsa önce temizleme yapılandırması istenir, eski ve yeni kategori/etiket ile eski ve yeni yazar `affectedUrls`'e girer.
  - Ayna: `coverImage` = `/api/blog/image/{encodeURIComponent(r2Key)}`.
  - **Düzeltme:** yalnız URL'li legacy kapak (varlığı olmayan `coverImage`) başka alanlar kaydedilince silinmez. Kaldırmak için açık `removeCover` bayrağı gerekir (testi var).
- **Önizleme.** Taslaktan (yoksa yayındaki metinden), yayınla aynı çeviriciyle `PostView` kurulur, hiçbir şey yazılmaz. İlgili yazılar boş.
- **Yeni hatalar** (`errors.ts`, `respond.ts` `STATUS`): `ContentConflict` 409, `SlugConflict` 409, `PublishBlocked` 422, `TextTooLong` 422, `AssetUnavailable` 404. `PublishBlocked` yanıtı `reason` ve `fields`, `TextTooLong` yanıtı `field` ve `max` taşır. Bunlar sabit kodlardır, içerik yoktur. `AssetInUse` ve `InvalidAsset` 6c-2'de gelir.
- **Admin girişi ayrı chunk.** `/api/cms/*` artık `http/entry.cmsAdmin.ts`'i yükler. `entry.cms.ts` yalnız genel okumalar için kaldı, böylece blog ıskası markdown çeviricisini (mdast/micromark) hiç yüklemez. Build'de doğrulandı: `entry.cms` 18 kB ve çevirici içermiyor; `entry.cmsAdmin` 546 kB ham, 121 kB gzip.

**Admin arayüzü** (`src/admin/*`).
- **Tek rota.** `src/routes/admin.$.tsx`: `ssr: false`, `noindex`. İçerideki yönlendirme `admin/routes.ts` ile yapılır: `/admin/cms/posts`, `/admin/cms/posts/{id}?locale=tr` ve `/admin/cms/preview/post/{id}/{locale}`. Gerekçe: TanStack her rotanın kaydını, her pazarlama sayfasının yüklediği ana pakete koyar. Beş ayrı rota ana paketi 0,7 kB gzip büyütüyordu, tek rota 0,19 kB.
- **Erişim.** İlk çağrı (`listPurges`) kapıdır. 401 gelirse giriş bağlantısı (`next` ile), 403 gelirse "yalnız platform yöneticileri" gösterilir. Temizleme yapılandırılmamışsa kırmızı bant çıkar ve Yayınla devre dışı kalır, nedeni yazılıdır (03 §1).
- **Yazılar listesi.** Durum rozeti ve dil kapsaması (`EN ●`, `TR ◐`, `DE –`; ekran okuyucuya sözle), yazar, son yayın, legacy görüntülenme sayısı (K7). Filtreler: durum, çevirisi eksik dil, başlık araması (300 ms bekler). Sayfalama imleçle, 50'şer. Boş durum: "Henüz yazı yok. İlk yazıyı oluştur."
- **Editör.**
  - Üst çubuk: geri, başlık, durum, Kaydet, Önizle, Yayından kaldır, Yayınla. Devre dışı düğme nedenini söyler.
  - Dil sekmeleri durum işaretlidir. Kaydedilmemiş metin sekmeler arasında korunur.
  - Sol: başlık ve özet sayaçlı. Metin CodeMirror 6 markdown modunda (`MarkdownEditor.client.tsx`, `createClientOnlyFn` ile tembel; araç çubuğu: başlık, kalın, bağlantı, görsel, kod). Altta KB sayacı var.
  - Sağ sekmeler: **Ayrıntılar** (slug ve ipuçları; yazı alanları ayrı kaydedilir; arşiv, geri alma, silme onaylı). **SEO** (meta başlık ve açıklama önerilen ve en çok uzunluk sayaçlı, anahtar kelimeler, kapak alt metni, arama sonucu ve sosyal kart önizlemesi). **Çeviri** (çeviri yok uyarısı, "İngilizce N gün sonra güncellendi", İngilizce metni yan yana açma).
  - Kaydedilmemiş değişiklik uyarısı var (`useBlocker` + `beforeunload`).
  - `ContentConflict` gelince "Başkası bu yazıyı değiştirdi. Yeniden yükle" gösterilir.
  - Slug çakışması ve geçersiz alanlar alan altında gösterilir.
  - Yayın bildirimi: "Yayınlandı · önbellek temizlendi: N URL" ya da "N URL temizlenemedi, yeniden denenecek". Kuyruk boşalana kadar 20 s'de bir `drainPurges` çağrılır ("Önbellek temizleniyor · kalan N").
- **Önizleme.** Genel `MarketingShell` ve `PostArticle` ile, üstte "Önizleme · yayınlanmadı" bandıyla gösterilir (§7.2).
- **Metinler.** Admin metinleri `src/admin/text.ts`'tedir: İngilizce varsayılan, Türkçe tam, diğer diller İngilizceye düşer. Ortak i18n sözlüğüne girmedi, çünkü o sözlük her pazarlama sayfasında yükleniyor.
- **Geliştirme fikstürü.** `?fixture=admin` (ayrıca `admin-empty`, `admin-denied`, `admin-anon`, `admin-nopurge`) yalnız `vite dev`'de çalışır ve production build'den düşer. Admin ekran testleri (`admin.test.tsx`) aynı fikstürü kullanır.

**CPU kapısı (§7.5 madde 1, yerel; `node bench/cms/cpu-gate.ts`, Node 24 / V8, Apple M serisi).** Sayılar ısınmış koşu medyanı ve p95'idir.

| Girdi | Medyan / p95 |
|---|---|
| Fikstürdeki en uzun yazı (`STEP_POST`, 1,2 KB) | 0,66 / 0,84 ms |
| Sentetik en kötü girdi (her ~1,1 KB'da başlık, tablo, bağlantı, görsel, liste, kod), 8 KB | 4,9 / 5,7 ms |
| aynı, 16 KB | 10,1 / 10,9 ms |
| aynı, 24 KB | 16,7 / 18,3 ms |
| aynı, 32 KB | 22,4 / 24,5 ms |
| aynı, 64 KB | 49,7 / 54,2 ms |
| aynı, 200 KB | 167,8 / 175,9 ms |
| Canlıdaki 9 yazı (genel sayfalardan alındı; production D1'e komut yok), 8,0–13,4 KB | 2,6–4,7 ms (en uzun 13,4 KB: 4,65 ms) |
| Düz metin ağırlıklı 32 KB | 8,2 ms (bunun 7,5 ms'si GFM ayrıştırma) |
| Yükleme kontrolü (sihirli bayt + boyut + SHA-256), 1 / 3 / 5 MB | 0,34 / 1,0 / 1,68 ms |

- **Görsel.** 5 MB'ta 1,7 ms. Kural (8 ms altındaki en büyük boyutun yarısı) 5 MB üst sınırının üstünde kalıyor. Sınır **5 MB**, SHA-256 kalır, MD5/etag yedeğine gerek yok.
- **Markdown.** Kural uygulanamadı. En kötü girdide 8 ms'nin altında kalan en büyük boyut yaklaşık 12 KB, yarısı 6 KB. Canlıya benzer metinde 8 ms yaklaşık 23 KB, yarısı yaklaşık 12 KB. İkisi de canlıdaki en uzun yazının (13,4 KB) altında; §7.5'e göre bu **K6 sorusudur** (Workers Paid). Cevap gelene kadar sınır `POST_LIMITS.contentMd = 20 KB` (UTF-8 bayt):
  - canlıdaki her yazı sığıyor (en uzunu 1,5 kat payla);
  - canlıya benzer 20 KB yerelde yaklaşık 6,5 ms;
  - en kötü biçimli 20 KB yerelde yaklaşık 14 ms. Bu Free planda 1102 hatası verebilir. Hata yazımdan önce olur, çünkü çeviri batch'ten önce koşar: yarım yayın olmaz, admin yeniden dener ya da yazıyı böler.
  - Edge sunucusu yerel makineden yavaşsa sayılar kötüleşir. Staging ölçümü (aşağıda) kesin sonucu verir. K6 "Paid" derse sınır 200 KB'a çıkar; "hayır" derse ölçümle 12 KB'a iner ve canlıdaki 13,4 KB'lık yazı bölünmelidir.
- **İlk istek.** Admin chunk'ının ilk yüklemesi de CPU harcar. Node'da markdown modülünü içe aktarmak 37 ms sürüyor (dosya okuma dahil, Worker'da paketlenmiş hâli daha ucuz). Staging'de izolatın ilk admin isteği ayrıca ölçülür.

**Paket boyutları** (6a'dan beri aynı yöntem; `vite build` sonrası).
- **Worker girişi** (`dist/server/index.js` + statik chunk'lar): önce 950,2 kB / 215,5 kB gzip, sonra aynı. Girişte Effect, Drizzle ya da `entry.*` yok.
- **Pazarlama ilk JS'i** (manifestteki kök, `{-$locale}` ve sayfa preload'ları):
  - Landing: önce 894,0 / 275,1 kB gzip, sonra 894,4 / 275,4 kB gzip (+0,3).
  - Yazı sayfası: önce 898,2 / 276,4, sonra 898,8 / 276,9 (+0,5).
  - Artışın 0,19 kB'ı ana paketteki tek `/admin/$` rota kaydı, kalanı chunk sınırları. Önizleme `PostArticle`'ı paylaştığı için o modül ve `BlogParts` kendi chunk'larına ayrıldı.
  - Admin kodu, CodeMirror ve markdown çeviricisi genel sayfalarda yüklenmiyor (manifestle doğrulandı).
  - `absoluteUrl`, `BlogParts`'tan `blog/head.ts`'e taşındı: rota `head()`'leri ana paketin içinde çalışır ve `BlogParts`'ı oraya çekiyordu.
- **Yalnız admin'de yüklenenler:** `admin.$` chunk'ı 44,8 kB (14,4 kB gzip), CodeMirror chunk'ı 500 kB (171 kB gzip; `lang-markdown` gömülü HTML için `lang-html`/`css`/`javascript`'i de getiriyor), sunucuda `entry.cmsAdmin` 546 kB (121 kB gzip).

**Kontroller.**
- `pnpm check` (147 dosya, 9617 test) ve `pnpm build` yeşil.
- **Ekran** (`vite dev --port 3047`, `?fixture=admin`): 1280 koyu; 390 koyu; 320 açık. Liste, editör (`en` ve `tr`) ve önizlemede yatay kaydırma yok. Bunu sağlamak için editör ızgarası `minmax(0,1fr)` sütun aldı; önceden 320 px'te 4 px taşıyordu.
  - Dokunma hedefleri ≥ 44 px. İstisnalar: anahtarlar (satırın tamamı etiket, 60 px), önizlemedeki genel şablonun metin içi kırıntı bağlantıları (6b'de kabul edildi).
  - Yayın akışı fikstürle denendi: kaydet → yayınla → bildirim → temizleme sayacı.
- **Yeni testler:** `posts.test.ts` (31), `cms.test.ts` (HTTP üzerinden yayın ve editör ipuçları, gövde sınırları, işlem listesi), `admin.test.tsx` (12 ekran testi), `routes.test.ts` (admin yönlendirmesi).

**Staging adımları** (orkestratör; uzak komutlar onaylı, `S=https://staging.viz-cad.com`).
1. Migration yok. `pnpm deploy:staging`.
2. Platform admini oturumu gerekir: staging test hesabında `role = 'admin'` (uzak D1 komutu, kullanıcı onayı). 6a/6b'den beri bekleyen adım bu.
3. `$S/admin` → yazılar listesinde 6b fikstür yazıları ve dil kapsaması görünmeli.
4. **Yayın akışı.**
   - "Yeni yazı" ile yazı oluştur, metin yaz, Kaydet, Önizle (yeni sekmede bant ve genel şablon), Yayınla.
   - Bildirimde "önbellek temizlendi: N URL" çıkar.
   - `curl -s -o /dev/null -w '%{http_code} %header{x-vizcad-cache}\n' $S/blog/{slug}` iki kez: `200 miss`, sonra `200 hit`. `/blog` listesinde yazı görünür.
5. **Slug değişimi.** Yazıda slug'ı değiştir, Yayınla. `curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' $S/blog/{eski}` → 301 yeni adrese.
6. **Hatalar.**
   - Başka yazının slug'ını ver: Yayınla alan altında "başka bir yazı" der.
   - `tr` sekmesinde Yayınla devre dışı ve nedeni yazılı.
   - İki sekmede aynı taslağı kaydet: ikincisi çakışma bandı gösterir.
7. **Arşiv.** Yazıyı arşivle: adresi 410. Geri al: 200.
8. **Ayna.** `pnpm exec wrangler d1 execute vizcad-staging --remote --command "SELECT slug,status,title FROM posts WHERE id='{id}'"` (onaylı, salt okunur). Değerler yayındaki `en` ile aynı olmalı.
9. **Admin olmayan hesap.** Normal bir test hesabıyla `$S/admin` "yalnız platform yöneticileri" der. `cms listPostsAdmin` (6a kısaltması, admin olmayan çerezle) 403 döner. Oturumsuz 401.
10. **CPU.** `wrangler tail` (6a adım 5 filtresi `/api/cms/(publishTranslation|previewDraft)` ile).
    - İzolatın ilk admin isteği ayrı yazılır.
    - (a) Canlıdaki en uzun yazının metni (13,4 KB) ile önizle ve yayınla.
    - (b) Sentetik 20 KB en kötü girdi: `node -e` ile `bench/cms/cpu-gate.ts`'teki `block()` tekrarlanır, editöre yapıştırılır.
    - `cpuTime` buraya yazılır ve K6 kararına girer.
11. **Ekran.** 390 px'te editör (açık ve koyu), JS'siz gerekmez (admin istemcide çizilir).

**Açık.**
- **K6:** markdown sınırı, kural ve canlı içerikle çelişiyor (yukarıda). Kullanıcıya sorulacak. Staging `cpuTime` (adım 10) sonucu soruya eklenmeli.
- Tel kafes onayı (`14-cms.html`).
- **6c-2:** yazarlar, görsel yükleme ve kitaplık (kapak ve OG seçici), önbellek ekranı, OG şablon kartı, son 50 yayının temizleme sonucu.
- CodeMirror chunk'ı 171 kB gzip (admin, tembel). Gerekirse `lang-markdown` yerine yalnız `@lezer/markdown` ile hafifletilir.
- **PR #35 incelemesinin küçük bulguları** (önemli beşi düzeltildi: kirli dil yenilemede korunur, "Yeniden yükle" gerçekten yükler, dil sekmeleri ve silme çıkış uyarısı sormaz, temizleme yoklaması aynı `queued`'da sürer, liste ızgarası `xl`'den başlar):
  - Arşivdeki yazıda Yayından kaldır, arşivi kaldırıyor (`en` → `draft`).
  - Yayından kaldırıp yeniden yayınlanınca eski URL için yönlendirme kalmıyor.
  - Geri al (undo) diller arasında geçiyor; editör `key={locale}` ile yeniden kurulmalı.
  - Ayrıntılar alanları (kategori, etiketler…) sekme değişince kayboluyor.
  - Çevirici çıktısı için boyut ve iç içe derinlik tavanı yok.
  - Önizleme penceresi Safari'de engelleniyor (`window.open` `await`'ten sonra).
  - iOS'ta editör yazı tipi 16 px'in altında (odakta yakınlaştırma).
  - Araç çubuğu etiketleri çevrilmemiş (`Bold`, `Link`… sabit İngilizce).

### 6c-2 (PR: `rewrite-faz6c-2`, 6c-1'in üstünde)

Kapsam: yazarlar, görsel yükleme ve kitaplık (kapak, OG, avatar ve metin içi görsel seçici), önbellek ekranı, 6c-1 incelemesinin açıkları. **Migration yok:** 0016'nın `cms_assets`, `author_translations` ve `author_profiles` sütunları yetti. Sıradaki numara (0019) hâlâ boş.

**Yazarlar** (`programs/cms/authors.ts`, `listAuthors`, `saveAuthor`, `deleteAuthor`).
- **K13:** her profil bir kullanıcıya bağlı. Yeni profil için aday listesi profili olmayan platform adminleridir. Profilin kullanıcısı değiştirilemez.
- **Dil başına alanlar:** unvan ve bio `author_translations`'tadır. Boşaltılan dilin satırı silinir.
- **Ayna** (§1.5 adım 5): `en` değeri legacy `bio`/`role` sütunlarına da yazılır. Yüklenen avatar `avatarUrl`'e `/api/blog/image/...` olarak yazılır. Yalnız URL'li legacy avatar, açık `removeAvatar` olmadan silinmez.
- **Kilit:** profilin `updatedAt`'idir (saniye). Aynı saniyedeki iki kayıt da kilidi ilerletir (`max(şimdi, rev+1)`).
- **Slug:** §4.2'ye uymalı. Legacy slug değiştirilmedikçe korunur. Çakışma `SlugConflict`, aynı kullanıcıya ikinci profil `ContentConflict`.
- **sameAs:** yalnız https adresleri, en çok 8. Anahtar hosttan türetilir (`linkedin`, `x`, `github`, `website2` …).
- **Temizleme:** yazarın yayında yazısı varsa `affectedUrls` `author` türü çalışır: yazar sayfası (eski ve yeni slug, sitemap) ve yazıların URL'leri. Temizleme yapılandırılmamışsa `CacheError`, hiçbir şey yazılmaz.
- **Silme:** yalnız yazısı olmayan yazar silinir, aksi `AuthorHasPosts` (409). Batch içindeki guard yazım anında yeniden denetler. 0016 trigger'ları ayrıca geçerli (testli): yazısı olan kullanıcı silinemez.

**Görseller** (`programs/cms/assets.ts`, `cms/imageInfo.ts`, `POST /api/cms/assets`).
- **Tür** sihirli baytlardan okunur: yalnız PNG, JPEG ve WebP (VP8, VP8L, VP8X). SVG ve diğer türler `UnsupportedFileType` (415). Görev metni GIF ve AVIF'i dışarıda bıraktı; şemanın CHECK'i onları hâlâ kabul eder.
- **Sınırlar:** 5 MB gövde, kenar ≤ 4096 px, piksel ≤ 4096×3072. Okunamayan başlık ya da sınır aşımı `InvalidAsset` (422).
- **Tekilleştirme:** SHA-256 ile. Aynı bayt ikinci kez yüklenince ilk görsel döner, R2'ye yeniden yazılmaz. Yarışı kaybeden yükleme kendi nesnesini siler ve kazananı döner.
- **R2:** anahtar `blog/a/{ULID}.{ext}`, `httpMetadata.contentType` doğru MIME. URL legacy biçiminde: `/api/blog/image/{encodeURIComponent(key)}`, geri dönüşte çalışır.
- **Uç:** CSRF tür listesi `image/png|jpeg|webp|svg+xml|gif|avif` ve `application/octet-stream`; bunların hiçbiri CORS-safelisted değil. Ardından oturum, `canManageContent` ve yeni `cmsAsset` hız sınırı (yönetici ve IP başına saatte 120). Gövde akış hâlinde 5 MB'ta kesilir (413).
- **Kullanım denetimi:** silmeden önce bakılan yerler:
  - `posts`: `coverAssetId`, legacy `content` ve `coverImage` metni;
  - `post_translations` ve `post_drafts`: `contentMd`, `ogAssetId`;
  - `legal_documents.contentMd`;
  - `page_seo`: `ogAssetId`, `draftOgAssetId`;
  - `author_profiles`: `avatarAssetId`, `avatarUrl`;
  - `site_settings`: değer içinde id ya da URL.

  Metinlerde ham ve kodlanmış anahtar, varyantlar dahil, `instr` ile aranır (LIKE değil: legacy anahtarlarda `_` olabilir). Kullanımdaki görsel `AssetInUse` (409, yer kodlarıyla). Listede `inUse` tek sorguda ilişkili alt sorgularla hesaplanır.
- **Silme sırası:** önce satır, sonra R2 nesneleri. R2 hatası `blog/` altında sahipsiz bir nesne bırakır, kırık görsel bırakmaz.
- ~~**Varyant (800 px) üretilmedi.**~~ 6c-3'te yapıldı (aşağıda).

**Önbellek** (`programs/cms/cache.ts`).
- `retryPurges(ids)`: yalnız `attempts ≥ MAX_ATTEMPTS` satırları alır. Hedefler taze olarak yeniden kuyruğa girer (şimdi ve +60 s) ve yayın bütçesiyle boşaltılır.
- `clearPurges(ids)`: denemesi biten satırları siler.
- Kendi kendine yeniden deneyen satırlara ikisi de dokunmaz.

**6c-1 açıkları** (hepsi kapandı).
- **Arşivdeki yazı:** Yayından kaldır artık `PublishBlocked archived` döner. Önceden arşivi sessizce kaldırıyordu: 410 yerine 404.
- **Eski URL:** yayından kaldırma çeviri satırını siler ama ayna `posts.slug`'ı tutar. `en` yeni slug'la yeniden yayınlanınca eski URL için 301 yazılır ve eski URL temizlenir. Hiç yayınlanmamış yazının `draft-…` yer tutucusu sayılmaz.
  - Kalan: `en` dışı dillerde böyle bir iz yok. Bugün bu diller zaten kapalı (D9).
- **Undo:** editör `key={locale}` ile dil başına yeniden kurulur; geri alma geçmişi başka dile geçmez.
- **Ayrıntılar alanları:** Ayrıntılar, SEO ve Çeviri sekmeleri `forceMount` ile bağlı kalır, gizlenen sekme CSS ile gizlenir. Kaydedilmemiş yazı alanları sekme değişince kaybolmaz.
- **Çevirici tavanları** (`RENDER_LIMITS`):
  - **İşaret dizisi ön denetimi:** satır başındaki iç içe işaret dizisi (`> - 1. …`) 32'yi geçerse metin ayrıştırılmadan reddedilir. Ölçüm: micromark'ın maliyeti bu dizinin karesiyle büyüyor. 2000 seviye 0,7 s sürüyor, 3000'de yığın taşıyor. Bu, 20 KB sınırının içinde bir Worker'ı CPU'dan düşürebilirdi.
  - **Ağaç derinliği:** ağaç derinliği de 32 ile sınırlı.
  - **HTML boyutu:** HTML çıktısı 512 KiB ile sınırlı. Aynı uzun bağlantı tanımını tekrarlayan 20 KB'lık bir metin bunu aşabiliyordu.
  - **Sonuç:** aşım `PublishBlocked render-limit` (`fields: depth|output`) döner. Ayrıştırıcının kendi taşması da aynı ret olur (`Effect.try`), 500 olmaz.
  - **Cutover script'i:** aşan yazıyı kopyalamaz, `overRenderLimit` raporuna yazar.
- **Safari önizlemesi:** önizleme sekmesi tıklama anında, `await`'ten önce açılır. Kayıt başarısızsa kapanır. `opener` sıfırlanır.
- **Dokunmatik yazı tipi:** editör dokunmatik ekranda 16 px (`pointer-coarse:text-base`), masaüstünde 15 px.
- **Araç çubuğu:** etiketler çevrildi (`text.toolbar`, `en` ve `tr`).

**Admin arayüzü.**
- Kenar menüye Yazarlar, Görseller ve Önbellek eklendi (`/admin/cms/authors|assets|cache`, aynı `admin.$` splat'ı).
- **Görseller ekranı:** ızgara, alt metin, kullanıldığı yerler (yazılara bağlantıyla), URL kopyala, silme. Silme kullanımda devre dışı ve nedeni yazılı.
- **Yükleme:** istemcide SVG ve diğer türler nedeniyle reddedilir. 1600 px'ten büyük ya da 5 MB'ı aşan görsel küçültülür ve WebP'ye çevrilir; tarayıcı WebP kodlayamıyorsa JPEG'e.
- **`AssetPicker`:** kapak ve OG seçici (SEO sekmesi, sosyal kart önizlemesi seçilen OG'yi gösterir), avatar ve metin içi görsel. Metin içi görselde alt metin zorunlu; araç çubuğundaki görsel düğmesi imlece `![alt](url)` ekler.
- `getPostAdmin` artık OG görsellerinin URL'lerini (`images`) döner.
- **Önbellek ekranı:** kuyruk (hedef, durum, deneme, zamanı, son hata), şimdi boşalt, başarısız satırları seç / yeniden dene / kaldır, URL listesiyle temizleme (yalnız kendi hostumuzun önbellekli sayfaları) ve onaylı host temizliği.
- ~~**Yapılmadı:** "son 50 yayının temizleme sonucu" listesi ve OG şablon kartı.~~ İkisi de 6c-3'te yapıldı (aşağıda).

**Paket boyutları** (`vite build`; Worker girişi `dist/server/index.js` + statik içe aktarım kapanışı; pazarlama ilk JS'i manifestteki kök, `{-$locale}` ve sayfa preload'ları; gzip -9).

| | 6c-1 (`83fde7b`) | 6c-2 |
|---|---|---|
| Worker girişi | 950,2 / 215,5 kB | 950,2 / 215,5 kB (Effect, Drizzle, `entry.*` yok) |
| Landing | 894,4 / 275,4 | 894,5 / 275,4 |
| Yazı sayfası | 898,8 / 276,9 | 898,9 / 276,9 |
| Blog listesi | 894,3 / 275,3 | 894,4 / 275,3 |
| `admin.$` chunk'ı (yalnız admin) | 45,4 / 14,4 | 79,6 / 23,5 |
| `entry.cmsAdmin` (sunucu, tembel) | 546 / 121 | 578 / 130 |
| `entry.cms` (genel ıska) | 18 kB | 18 kB (çevirici yok) |

- Pazarlama sayfalarının 0,1 kB'lık ham artışı `index` chunk'ında 56 bayttır: dışa aktarım adları değişti. Gzip'te fark yok.
- Bir uyarı: Görseller ekranına lucide `Copy` ve `Trash2` ikonları eklenince Rolldown ortak chunk'ları yeniden böldü. Landing +0,7 / +1,8 kB gzip büyüdü ve üç chunk daha eklendi (radix collection/roving-focus, `Input`, `x`). İkonlar çıkarılınca boyut eski hâline döndü; düğmeler yalnız metinle kaldı (kodda not var). Admin'e yeni ortak bileşen eklerken bu ölçüm tekrarlanmalı.

**Kontroller.**
- `pnpm check` (152 dosya, 9664 test) ve `pnpm build` yeşil.
- **Yeni testler:**
  - `imageInfo.test.ts` (4) ve `assets.test.ts` (7): her kullanım yeri, varyantlar, SHA tekilleştirme, SVG/HTML reddi, sınırlar.
  - `authors.test.ts` (10): kilit, slug, sameAs, ayna, temizleme, yapılandırma yokken `CacheError`, silme guard'ı, 0016 trigger'ı.
  - `posts.test.ts` +4: arşivde kaldırma, kaldır-yeniden yayınla 301'i, yer tutucu slug, çevirici tavanı.
  - `markdown.test.ts` +2.
  - `cms.test.ts` +4: ikili yükleme uç zinciri, görseller, yazarlar ve başarısız satırlar HTTP üzerinden.
  - `library.test.tsx` (11 ekran testi): yazarlar, görseller, önbellek, Ayrıntılar sekmesi kalıcılığı, görsel ekleme, kapak seçimi, Safari önizleme sırası.
- **Ekran** (`vite dev --port 3047`, `?fixture=admin`):
  - **Genişlikler:** Görseller (ve ayrıntı penceresi), Yazarlar (ve düzenleme), Önbellek ve editör 320 px açık ve koyu, 390 px koyu ve 1280 px açık denendi. Yatay kaydırma yok.
  - **Dokunma hedefleri** ≥ 44 px, istisnalar:
    - önbellek satırındaki onay kutusu: 16 px'lik kutu 44×44'lük bir `label` içinde, dokunma alanı etiket;
    - editördeki anahtarlar: 6c-1'deki gibi, satır etiket.
  - Görsel penceresindeki yazı bağlantısı 33 px'ti, 44 px'e çıkarıldı.

**Staging adımları** (orkestratör; uzak komutlar onaylı, `S=https://staging.viz-cad.com`).
1. Migration yok. `pnpm deploy:staging`.
2. **Yazarlar.**
   - `$S/admin/cms/authors` açılır, legacy yazarlar görünür.
   - Bir yazara `tr` unvan ve bio yaz, kaydet. Yazısı yayındaysa bildirim "önbellek temizlendi: N URL" der.
   - `curl -s -o /dev/null -w '%{http_code} %header{x-vizcad-cache}\n' $S/authors/{slug}` iki kez: `200 miss`, sonra `200 hit`. Slug'ı değiştir: eski adres 404, yeni adres 200.
   - Yazısı olan yazarda Sil devre dışı ve nedeni yazılı.
3. **Görseller.**
   - Bir PNG, bir JPEG ve bir 3000 px WebP yükle. Büyük olan 1600 px'e iner.
   - SVG seçince "SVG yüklenemez…" çıkar. `curl` ile `image/svg+xml` gövdesi 415 döner (admin çerezi ve Origin ile, onaylı).
   - Aynı dosyayı ikinci kez yükle: "zaten kitaplıktaydı" der ve satır sayısı artmaz.
   - `curl -sI $S/api/blog/image/blog%2Fa%2F{id}.webp` → `200`, `content-type: image/webp`, `immutable`, `nosniff`.
4. **Seçici.**
   - Bir yazıda Kapak seç, Ayrıntıları kaydet. Genel sayfada kapak görünür.
   - Ayna: `SELECT coverImage FROM posts WHERE id='{id}'` (salt okunur, onaylı) legacy URL biçiminde olmalı.
   - Araç çubuğundaki Görsel düğmesiyle metne görsel ekle, alt metni yaz, Yayınla. Yazı sayfasında `width`/`height` dolu.
5. **Kullanım denetimi.** Kapak yapılan görselde Sil devre dışı ve "Kullanıldığı yerler"de yazı görünür. Kapağı kaldır, kaydet: Sil açılır, sil, `curl -sI` ile görsel adresi 404 döner.
6. **Önbellek ekranı.**
   - Kuyruk ve başarısız satırlar görünür.
   - "URL temizle"ye `$S/blog` yaz: bildirim gelir. Başka hostun adresi alan altında reddedilir.
   - Host temizliği onay ister. 429 alınırsa satır kuyrukta kalır.
7. **6c-1 açıkları.**
   - Arşivdeki yazıda Yayından kaldır hata verir, adres 410 kalır.
   - Yazıyı yayından kaldır, slug'ı değiştir, yeniden yayınla: eski adres 301.
   - Safari'de (macOS ya da iOS) Önizle yeni sekmede açılır.
   - iPhone'da editöre dokununca sayfa yakınlaşmaz.
8. **CPU.** `wrangler tail`, filtre `/api/cms/assets`. 5 MB'lık bir PNG yüklemesinin `cpuTime`'ı buraya yazılır; yerelde 1,7 ms ölçülmüştü.
9. **Admin olmayan hesap.** `POST /api/cms/assets` 403, oturumsuz 401.

**Açık.**
- ~~**Varyant:** 800 px varyant üretimi ve `srcset` yok.~~ 6c-3'te kapandı.
- ~~**OG ve temizleme listesi:** OG şablon kartı ve son 50 yayının temizleme sonucu listesi yapılmadı.~~ 6c-3'te kapandı.
- **GIF/AVIF:** görev gereği kapalı, şemanın CHECK'i hâlâ izin veriyor. İstenirse `imageInfo`'ya eklenir.
- **Dil izi:** `en` dışı dilde yayından kaldır, sonra yeni slug'la yeniden yayınla akışında eski URL izi yok. Bugün D9 yüzünden ulaşılamıyor.
- **Ortak chunk:** admin'e yeni ortak bileşen ya da ikon eklemek pazarlama chunk'larını yeniden bölebiliyor (yukarıda). Ölçüm her PR'da tekrarlanmalı.
- **K6 ve tel kafes:** önceki notlardaki gibi açık.

#### 6c-2 · İncelemeden açık kalanlar (PR #36 birleşti, 28 Kasım 2026)
Hepsi `rewrite-6c-leftovers` PR'ında kapandı (aşağıda), yalnız `site_texts` 6d'ye kaldı.
- ~~**İç içe liste koruması atlatılabiliyor.**~~ Kapandı.
- ~~**Görsel silme ile kaydetme yarışıyor.**~~ Kapandı.
- **Küçük notlar:**
  - ~~Yinelenen yüklemede `inUse` alanı `false` dönüyor.~~ Kapandı.
  - ~~1600 px ve altındaki JPEG'lerde EXIF GPS açığa çıkıyor, EXIF dönüşü boyutu ters gösteriyor.~~ Kapandı (sunucuda, istemcide yeniden kodlamadan).
  - ~~`cms_assets` ekleme başarısız olursa R2'de sahipsiz nesne kalıyor.~~ Kapandı.
  - ~~Kullanım araması büyük/küçük harfe duyarlı; `%2f` ile yazılmış URL'yi kaçırıyor.~~ Kapandı.
  - `site_texts` kullanım aramasına 6d'de eklenecek. **Açık.**

#### 6c-2 artıkları (PR: `rewrite-6c-leftovers`, 4 Aralık 2026)
Migration yok. 800 px varyant ve OG şablon kartı bu PR'ın dışındaydı; 6c-3'te kapandı (aşağıda).

- **İşaret dizisi ön denetimi** (`cms/markdown.ts` `markerDepth`). Satırlar micromark gibi `\r\n`, `\r` ya da `\n` ile bölünür. Baştaki BOM atlanır. `[^etiket]:` dipnot öneki de kap işareti sayılır (etiket micromark'taki gibi: 1–999 karakter, boşluk ve `[` yok, `\` kaçış). Üç atlatma yolu da (BOM, yalnız `\r`, dipnot) ve karışımları artık ayrıştırmadan önce `render-limit` alıyor. Tek satırdaki `[^a] - …` (iki nokta yok) gibi dipnot olmayan metin sayılmaz.
- **Silme yarışı.**
  - `deleteAsset` batch'inin ilk ifadesi `guard`: kullanım koşullarının hepsinin değili (aynı `usageConditions` SQL'i). Denetimle silme arasına giren bir kayıt (taslakta görsel, kapak) silmeyi durdurur ve `AssetInUse` güncel yerlerle döner. `ON DELETE SET NULL` kapağı boşaltmaz.
  - **Ters sıra** (silme önce, eski id'yle kayıt sonra): `saveDraft` (OG), `publishTranslation` (OG), `updatePostMeta` (kapak) ve `saveAuthor` (avatar) batch'lerine "görsel hâlâ var" guard'ı eklendi (`assetStillExists`). Önceden FK hatası 500 dönüyordu; şimdi `AssetUnavailable` (404) ve hiçbir şey yazılmaz. Guard düşünce görsel yeniden okunur: yoksa `AssetUnavailable`, varsa `ContentConflict`.
  - **Kalan (bilerek):** markdown içindeki görsel URL'si için böyle bir denetim yok. Silinmiş görselin URL'siyle yayınlanan metin kırık görsel gösterir, bilinmeyen her URL gibi. Silme kullanımı metinde de aradığı için bu yalnız tam yarışta olur.
  - Testler yarışı `testing/races.ts` `beforeGuardedBatch` ile kurar: diğer istek, programın guard'lı batch'inden hemen önce çalışır.
- **Kullanım araması.** `instr(lower(sütun), lower(iğne))`. `blog/a/` altındaki anahtarlar için iğne dosya adıdır (`{ULID}.{ext}`, tekil ve kodlanacak karakteri yok): `%2f`, `%2F`, karışık kodlama ve büyük harf hepsi eşleşir. Legacy anahtarlar ham ve kodlanmış hâlleriyle, harf duyarsız aranır. Yanlış pozitif yalnız görseli tutar (temkinli yön).
- **Sahipsiz nesne.** Ekleme `sha256` çakışması dışında bir nedenle düşerse satır id ile yeniden okunur. Satır yoksa nesne silinir. D1 hatası eklemenin olmadığını kanıtlamaz (yanıt kaybolmuş olabilir): satır varsa ya da okuma da düşerse nesne kalır. Kırık görsel hiç oluşmaz.
- **Yinelenen yükleme** `inUse`'u liste sorgusundaki aynı alt sorgularla döner.
- **Metadata temizliği** (`cms/imageMetadata.ts`, saf, bayt düzeyinde; görev metni sunucuda istedi, 6c-2 notundaki "istemcide yeniden kodla" yerine bu yapıldı: curl ile yüklenene de uygulanır, pikseller değişmez).
  - **JPEG:** APP1 (EXIF, XMP), APP13 (IPTC), APP3–APP12, APP15, COM ve ICC dışı APP2 (MPF) atılır. APP0 (JFIF), APP2 `ICC_PROFILE`, APP14 (Adobe) ve bütün tablo, çerçeve ve tarama segmentleri kalır. Entropi verisi `indexOf(0xFF)` ile geçilir (FF00, RST ve dolgu atlanır). İlk EOI'den sonrası atılır: eklenmiş önizleme, Ultra HDR kazanç haritası (kendi EXIF'iyle) ve kuyruk veri. Bedeli: HDR kazanç haritası kaybolur, görsel SDR kalır.
  - **PNG:** kritik parçalar ve görüntüye gereken yardımcı parçalar kalır (`tRNS`, `gAMA`, `cHRM`, `sRGB`, `iCCP`, `cICP`, `mDCV`, `cLLI`, `sBIT`, `bKGD`, `pHYs`, `hIST`, `sPLT`, APNG `acTL`/`fcTL`/`fdAT`). `tEXt`, `zTXt`, `iTXt`, `eXIf`, `tIME` ve bilinmeyen yardımcı parçalar (C2PA `caBX` gibi) atılır. IEND'den sonrası atılır. CRC'ler denetlenmez, yeni `eXIf` için hesaplanır.
  - **WebP:** `VP8X`, `VP8 `, `VP8L`, `ALPH`, `ANIM`, `ANMF`, `ICCP` kalır. `EXIF`, `XMP ` ve bilinmeyen parçalar atılır. VP8X bayrakları ve RIFF boyu düzeltilir. RIFF boyundan sonrası atılır.
  - **Yön.** EXIF yönü (1–8) okunur ve 1 değilse yalnız yönü taşıyan 26 baytlık bir TIFF olarak geri yazılır: JPEG'de APP0'dan sonra, PNG'de IHDR'den sonra, WebP'de (yalnız VP8X) sonda. 5–8 yönlerinde `cms_assets.width/height` gösterilen boyuttur (yer değiştirir), sayfadaki `width`/`height` doğru olur. Basit WebP EXIF taşıyamaz, yönü yazılmaz ve 1 sayılır.
  - **Bozuk yapı** (sona taşan segment ya da parça, JPEG'de 0xFF ile başlamayan segment) `InvalidAsset` `structure` (422). Saklanan baytlar temizlenmiş hâldir; SHA da onların: aynı dosya yine tekilleşir. 6c-2'den önce yüklenen görsellerin SHA'sı ham bayttır, aynı dosya bir kez daha yüklenirse yeni bir kayıt olur (staging'de birkaç görsel; önemsiz).
  - **Elle doğrulama:** Pillow ile EXIF (GPS, Make, yön 6), XMP, yorum ve ICC taşıyan progresif JPEG, PNG, kayıplı ve kayıpsız WebP üretildi. Temizlenen dosyalar Pillow ve macOS ImageIO (`sips`) ile açıldı: pikseller birebir aynı, yön 6 ve ICC duruyor, gizli metinlerin hiçbiri yok.
- **CPU** (`node bench/cms/cpu-gate.ts`, aynı makine, ölçüm sırasında yük vardı: aynı koşuda eski 5 MB yükleme denetimi 1,68 yerine 3,40 ms çıktı). Yükleme işi (başlık + temizleme + SHA-256), parantez içinde yalnız temizleme, medyan / p95 ms:

  | | 1 MB | 3 MB | 5 MB |
  |---|---|---|---|
  | JPEG (8 KB EXIF, FF00 ve RST'li entropi) | 1,11 / 2,17 (0,76 / 1,42) | 4,76 / 6,81 (3,67 / 8,83) | 5,59 / 8,03 (3,83 / 5,19) |
  | PNG (64 KiB IDAT parçaları) | 0,58 / 1,10 (0,06 / 0,25) | 2,71 / 3,93 (0,33 / 2,39) | 4,72 / 6,45 (0,99 / 2,05) |

  Yükün etkisi yarıya indirilirse 5 MB JPEG yaklaşık 3 ms, 10 ms sınırının altında. Yükleme yalnız admin'e açık ve seyrek. Staging adım 8'deki `cpuTime` ölçümü 5 MB'lık bir JPEG ile de tekrarlanmalı.
- **Paket.** Yeni kod yalnız tembel `entry.cmsAdmin`'de: 590 / 134 kB gzip (6c-2: 578 / 130). Worker girişi ve istemci paketleri değişmedi (`ICC_PROFILE` yalnız o chunk'ta).
- **Kontroller.** `pnpm check` (154 dosya, 9683 test) ve `pnpm build` yeşil.
  - **Yeni testler:** `imageMetadata.test.ts` (10: üç biçim, yön, iki bayt sırası, CRC, bozuk yapı, idempotent, 5 MB süresi); `assets.test.ts` +4 (metadata'sız saklama ve gösterilen boyut, sahipsiz nesne ve kaybolan yanıt, harf duyarsız arama, silme yarışı) ve tekilleştirme testine `inUse`; `posts.test.ts` +1 ve `authors.test.ts` +1 (silinen görselle kayıt); `markdown.test.ts` (BOM, `\r`, dipnot ve karışımları).
  - Markdown, görsel, yazı ve yazar testleri eski program dosyalarıyla da koşuldu: yenileri orada düşüyor, burada geçiyor (`imageMetadata` yeni modül).
- **Staging adımları** (deploy yok bu PR'da; birleşince orkestratör):
  1. Telefondan çekilmiş, GPS'li ve dikey bir JPEG (≤ 1600 px, istemci küçültmesin) yükle. `curl -s $S/api/blog/image/blog%2Fa%2F{id}.jpg | exiftool -` (yerelde): GPS ve Make yok, `Orientation` var. Görseller ekranında boyut dikey.
  2. Görseli bir taslağa koy, sekmeyi kapatmadan başka sekmede silmeyi dene: `AssetInUse`.
  3. Kapak seçili bir yazıda, başka sekmede kapağı kaldırıp görseli sil, ilk sekmede Ayrıntıları kaydet: "görsel artık yok" hatası (500 değil).

### 6a/6b staging kabulü · admin oturumlu adımlar (28 Kasım 2026, 83fde7b)
Staging test hesabı (`staging-uploader@vizcad.test`) yalnız staging'de `role='admin'` yapıldı. Hesabın parolası yenilendi ve yalnız oturum scratchpad'inde tutuluyor.
- **Gerçek URL temizleme:** `purgeUrls` (`/tr`) sonucu `done:1, queued:1, calls:1`. Ardından `/tr` miss döndü. 60 sn sonra `drainPurges` ile `done:1, queued:0`; kuyruk boş. Başka alan adına ait URL (`https://viz-cad.com/`) 400 `ValidationError` ile reddedildi.
- **Alan adı temizleme:** `purgeHost` sonucu `hostname: staging.viz-cad.com, done:1`; ardından `/` ve `/blog` miss döndü. Arka arkaya 7 çağrı yapıldı ve hiç 429 gelmedi. Belgede yazan "dakikada 5" sınırı Free planda bu hesapta görülmedi. Her çağrı 60 sn sonrası için ikinci bir satır kuyruğa ekliyor.
- **Önbellek yazımı:** `put` `waitUntil` ile yapıldığından, ıskadan hemen sonraki istek bazen yine miss alıyor. 2 sn sonra hit dönüyor. Bu beklenen davranış.
- **CPU (`wrangler tail`, `/blog/step-vs-iges`, 8 miss + 8 hit):**
  - **hit:** medyan 1 ms, en çok 23 ms (ilk istek).
  - **miss:** medyan **36 ms**, en çok 216 ms (25, 116, 37, 20, 216, 35, 34, 60).
  - **Sonuç: §7.5 bütçesi (miss ≤ 8 ms) aşılıyor.** Workers Free'nin 10 ms sınırında production'da her miss `exceededCpu` riski taşıyor; staging şimdilik burst kredisiyle 200 dönüyor. Yalnız hit yolu bütçe içinde. Karar kullanıcıda (K6): Workers Paid (ayda 5 $) ya da miss yolunun ciddi biçimde hafifletilmesi (SSR, Effect katmanı, D1 sorgu sayısı). Geçişten önce çözülmeli.

### 6c-2 staging kabulü · ilk tur (28 Kasım 2026, 4dcb48f)
- **Adresler:** deploy temiz. `/admin`, blog, yazı ve yazar sayfaları 200 dönüyor.
- **Görsel yükleme** (admin oturumuyla, `content-type: image/png`): 800×500 PNG kabul edildi. Anahtarı `blog/a/{id}.png`, URL'si eski `/api/blog/image/...` biçiminde ve 200 `image/png` dönüyor. Aynı dosya ikinci kez yüklenince aynı kayıt geldi (SHA ile tekilleştirme çalışıyor). PNG gibi gösterilen bir SVG 415 ile reddedildi.
- **Not:** `multipart/form-data` CSRF kontrolünde reddediliyor. Bu bilerek böyle: uç ham gövde bekliyor, admin istemcisi de dosyayı kendi türüyle gönderiyor.
- **Bekleyen:** yazar ekranı, önbellek ekranı ve editörde görsel seçicinin tarayıcıda gözle kontrolü.

### Pazarlama JS bütçesi (PR: `rewrite-marketing-js`, 4 Aralık 2026)

**Karar (4 Aralık 2026): bütçe brotli ile ölçülür.** Cloudflare tarayıcıya brotli gönderir; 120 KB hedefi tel üzerindeki boyuttur. `pnpm size:marketing` brotli'ye göre karar verir: tavan 125 KB (6d sayfaları için pay), hedef 120 KB, 60 KB altı ölçüm hata sayılır (betik parçaları bulamıyor demektir). Her rotanın seçenekleri giriş parçasında durduğu için her yeni rota her sayfayı biraz büyütür; 6d-2 birleşince en kötü sayfa 135,8 KB gzip / 119,2 KB brotli oldu. Hidrasyonsuz pazarlama sayfaları (0 JS) gerekirse 6f'de yeniden değerlendirilir. Açık: pazarlama bileşenlerinin `useToast` kullanmadığını denetleyen test (kök sağlayıcısı pazarlamada yok); uygulama sayfalarında sağlayıcı parçası ön yüklemesi.
Ölçüm `pnpm size:marketing` (`scripts/checkMarketingJs.ts`) ile yapıldı. Script, TanStack Start manifest'inden her pazarlama sayfasının giriş script'ini ve modulepreload listesini (kök, `{-$locale}` ve yaprak rota) okur. Bunlara statik import zincirini ekler; `import()` ile yüklenen chunk'lar sayılmaz. Boyutlar gzip -9 ve brotli 11 ile ölçülür.

| Sayfa | Önce (gzip / brotli) | Sonra (gzip / brotli) |
|---|---|---|
| `/` (landing) | 275,4 / 239,0 KB | 126,2 / 110,8 KB |
| `/blog`, `/blog/page/N` | 275,3 / 238,9 KB | 128,4 / 112,7 KB |
| `/blog/{slug}` | 276,9 / 240,3 KB | 129,9 / 114,0 KB |
| `/authors/{slug}` | 276,0 / 239,5 KB | 129,0 / 113,2 KB |

**Sebep.** Rota seçeneklerinden `head`, `validateSearch`, `loader` ve `headers` bölünmez, istemci giriş chunk'ında kalır. Bunlar büyük modüllerden import ediliyordu:
- `noindexHead` `#/auth/pages`'ten geliyordu ve giriş formlarını getiriyordu.
- `validateFileSearch` `FileDetailPage`'ten geliyordu ve dosya sayfasının tamamını, Radix ile birlikte getiriyordu.
- Kök rota tüm uygulama sözlüklerini (`I18nProvider`), Radix toast'ları ve Radix `Button`'ı statik yüklüyordu.

**Yapılanlar.**
- `noindexHead` `shared/noindexHead.ts`'e, `validateFileSearch` `app/files/fileSearch.ts`'e, `isNodePath` `viewer/tree/nodePath.ts`'e taşındı.
- Uygulama sağlayıcıları `components/AppProviders.tsx`'te toplandı ve kökten `lazy()` ile yükleniyor. Pazarlama yolları sağlayıcısız çizilir; bu sayfalar uygulama metni ve toast kullanmaz. Kök 404 sayfası düz işaretlemedir.
- Blog loader ve head'i `components/marketing/blog/list.ts`'e taşındı. `pageHeaders` kendi modülünde. Loader'lar sunucu fonksiyonlarını `import()` ile yükler.
- Pazarlama ikonları ve kök 404 ikonu düz SVG (`components/staticIcons.tsx`), böylece `lucide-react` çalışma zamanı girişte yok.

**Kural.** Rota dosyalarındaki bölünmeyen seçenekler yalnız küçük, bileşensiz modüllerden import eder. Kök rotaya statik import eklemek her sayfanın ilk JS'ine eklemektir.

**Kalan ve karar.** Kalan ~115 KB gzip'in tamamı çerçeve: react-dom 63,6, router-core 20,6, seroval ve Start istemcisi ~11, React + store + scheduler ~6,5, router hook chunk'ları ~5. Bizim kodumuz ~13 KB. Hidrate eden bir TanStack Start 1.169 + React 19 sayfası 120 KB gzip'in altına inemez. Brotli'de (Cloudflare tarayıcıya brotli gönderir) bütün sayfalar 120 KB'ın altında.
- `pnpm build` ve `pnpm deploy:staging` script'i koşturur. En kötü sayfa **132 KB gzip** tavanını aşarsa build düşer. Tavan bir mandaldır: sayfalar küçüldükçe düşürülür, gerekçesi buraya yazılmadan yükseltilmez. §7.5 hedefi (120 KB) raporda ayrıca gösterilir.
- 120 KB gzip için tek yol pazarlama sayfalarını hiç hidrate etmemek (JS 0). Router-core `serverSsr.disableHydration()` içeriyor ama Start 1.169 her istekte `dehydrate()` çağırıyor; bu yüzden ya Start yükseltmesi (`hydrate: false` rota seçeneği) ya da kökte `<Scripts>` ve modulepreload'ları atlayan bir uyarlama gerekiyor. Bunun bedeli, landing three.js (6f) ve iletişim formu (6d) için ada (island) script'leri. Karar bekliyor.

## 6d-2 iletişim notları (PR: `rewrite-6d-contact`)

Kapsam: yalnız iletişim formu. Site metinleri kaydı, `page_seo`, SSS ve fiyatlandırma 6d'nin diğer PR'ında. Migration yok: `contact_messages` ve `site_settings` 0016'da zaten var.

- **Program** (`programs/contact.ts`). `submitContactMessage(body, { ip })` sırası: `Schema` → hız sınırı → alıcı → Turnstile → kayıt → e-posta.
  - `Schema` ad ve şirkette CR/LF ve kontrol karakterini, e-postada görünen adı ve boşluğu reddeder. Fazla alan da reddedilir. Boş şirket `null` yazılır.
  - Hız sınırı yeni `contact` eylemi: IP başına saatte 5. Geçersiz gövde sayaç yakmaz.
  - Turnstile `contact` eylemiyle doğrulanır. Token yoksa (tarayıcıda betik çalışmadıysa) siteverify'a gitmeden `CaptchaFailed('missing-token')` döner.
  - Mesaj e-postadan önce kaydedilir. E-posta hatası ziyaretçiye hata olarak dönmez: mesaj saklı, `emailedAt` boş kalır, cron yeniden dener. Hata dönseydi ziyaretçi yeniden gönderir ve mesaj iki kez kaydedilirdi. §3.1'deki `EmailError` satırı bu anlamda uygulandı.
  - IP ve tarayıcı bilgisi saklanmaz.
- **Alıcı.** Önce `site_settings['contact.recipient']`, sonra yeni ortam değişkeni `CONTACT_RECIPIENT`. İkisi de yoksa form `ConfigError` ile kapalıdır (500, form yolunda `reason=unavailable`). Geçersiz ayar değeri yok sayılır. Ayarlar ekranı (6d metinler PR'ı) aynı anahtarı ve e-posta biçimini kullanmalı.
- **E-posta** (`emails/contact.ts`). Yalnız düz metin, HTML yok. `Reply-To` gönderendir. Mesajın her satırı `> ` ile alıntılanır, kontrol karakterleri atılır. Konu: `VizCad contact form: {ad}`.
- **Cron.**
  - Saatlik `retryContactEmails`: çalışma başına en çok 5 mesaj, en eskiden başlar. Mesaj başına toplam 5 deneme (gönderim anındaki deneme dahil). 5 dakikadan genç satırlara dokunmaz, böylece gönderim isteğiyle yarışmaz. Alıcı yoksa atlar ve deneme saymaz.
  - Günlük `pruneContactMessages`: 365 günden eski mesajları siler.
  - Cron girişine `Email` katmanı eklendi.
- **Uç** (`POST /api/contact`, `http/contact.ts`, kendi chunk'ı `entry.contact.ts`).
  - CSRF: POST, güvenilir `Origin`, `Sec-Fetch-Site: same-origin`. İçerik türü JSON ya da `application/x-www-form-urlencoded`. Form türü CORS'ta serbesttir ama başka sitenin formu `Origin` denetiminde 403 alır; CSRF reddi hiçbir zaman yönlendirme yapmaz. Gövde sınırı 64 KiB.
  - JSON (sayfa betiği): `{ ok: true }` ya da `respond.ts` hata gövdesi döner. Durumlar: 400, 403, 413, 429 (`retry-after` ile), 500.
  - Düz form (JS yok): 303 ile `/{locale}/contact/sent` ya da `/{locale}/contact/failed?reason=invalid|captcha|rate|unavailable` sayfasına gider. 5xx ve captcha günlük satırları JSON yoluyla aynıdır (yalnız etiket ve sabit sebep kodu).
- **Sayfa** (`/{-$locale}/contact`).
  - Pazarlama rotası: SSR + edge cache, HTML ziyaretçiye göre değişmez.
  - `en` dışında sayfa koddaki çeviriyle çizilir; canonical `en`'i gösterir, hreflang yoktur. Sebep: `page_seo` ve `setPageLive` henüz yok, §6.2 kuralı uygulanır. Metinler `components/marketing/contact/texts.ts`'te (5 dil, İngilizce varsayılan). Metin kaydı gelince `contact` sayfası anahtarları olarak oraya taşınmalı.
  - Form gerçek bir `<form method="post">`. Hidrasyondan önce ya da betik olmadan tarayıcının kendi denetimleriyle (`required`, `maxLength`, `type=email`) gönderilir. Hidrasyondan sonra alanları kendisi denetler (hata alanın altında), JSON gönderir, sonucu yerinde gösterir. Başarıda "Mesajın ulaştı. 2 iş günü içinde dönüyoruz." çıkar.
  - Turnstile, Cloudflare'in örtük widget'ıdır (`data-response-field-name="turnstileToken"`), iki yolda da aynı. Kapsayıcıya React dokunmaz (`dangerouslySetInnerHTML` + `suppressHydrationWarning`). Başarısız gönderimden sonra `reset`, başarıdan sonra `remove` çağrılır.
  - Sonuç sayfaları pazarlama yolu değildir: önbelleğe girmez, `noindex` meta ve `X-Robots-Tag` taşır.
  - JS yoksa Turnstile token üretemez; form gönderilir ama `captcha` sonucu alır. Sayfa `<noscript>` ile bunu söyler.
- **Admin** (`/admin/cms/messages`, `listContactMessages`, salt okunur). En yeni mesaj üstte, sayfa başına 50. Toplam, iletilemeyen (5 deneme bitti) ve bekleyen sayıları gösterilir. "N mesaj iletilemedi" uyarısı bu ekranda. Yanıt bağlantısı `mailto:` ile açılır; adres kodlanır, içindeki `?` başlık ekleyemez. Metinler `admin/messagesText.ts`'te, `admin/text.ts`'e dokunulmadı.
- **Doğrulama.**
  - `pnpm check` yeşil: 158 dosya, 9697 test. `pnpm build` yeşil.
  - İstemci chunk'ı `ContactPage` 2,3 KiB gzip, içinde Effect yok.
  - 390 ve 320 px'te açık ve koyu temada kontrol edildi: yatay kaydırma yok, dokunma hedefleri 44 px.
  - Lighthouse 13.6.0, mobil, yerelde build + `wrangler dev`, `APP_ENV=production`: `/contact` ve `/tr/contact` 100/100/100/100, LCP 0,8 s, TBT 0, CLS 0.
- **Yerel not.** Cloudflare'in test secret'ı (`1x0000…AA`) siteverify'da `contact` eylemini geri döndürmüyor (`action-mismatch`). Bu yüzden yerelde gerçek gönderim captcha hatası alır. Başarı yolu testlerle ve staging'de doğrulanır.
- **Staging kabulü için.** `CONTACT_RECIPIENT` (ya da ayar) staging `EMAIL_ALLOWLIST`'teki bir adres olmalı. Kontroller: formdan gönderim → e-posta ulaşıyor, `Reply-To` gönderen; JS kapalıyken 303 ve sonuç sayfası; e-posta hatasında satırın cron'la iletilmesi.

## 6d-1 uygulama notları (PR: `rewrite-6d-texts`)

Kapsam: site metinleri kaydı, `resolveText`, dil başına taslak ve yayın, `page_seo`, `setPageLive`, landing yer tutucusu, fiyatlandırma iskeleti, SSS + `FAQPage`, canlı sayfalara göre sitemap ve `llms.txt`, admin Sayfalar, Site metinleri ve Ayarlar ekranları. İletişim formu 6d-2'de (#39). **Migration yok:** `site_texts`, `page_seo` ve `site_settings` 0016'da var. Sıradaki numara (0019) hâlâ boş.

- **Kayıt** (`i18n/marketing.ts`, D3, K4). Her anahtar İngilizce varsayılan, sayfa grubu (`shared`, `landing`, `pricing`, `faq`; `contact`, `blog`, `legal` grupları tanımlı ama boş), `max`, isteğe bağlı `required: false` ve `hideable` (SSS) ile tanımlı. Türkçe çeviriler kodda tam. Anahtar adı tiptir; yazım hatası derleme hatası.
  - `resolveText`: D1[dil] → kod[dil] → D1[en] → kod[en]. Boş D1 değeri değerdir (gizli SSS maddesi), eksik değer bir sonrakine düşer.
  - Parametreler (`{count}`) İngilizceyle aynı küme olmalı, yoksa `PlaceholderMismatch` (422). Kontrol karakteri `ValidationError`, sınır aşımı `TextTooLong`.
  - **Pazarlama JS kuralı (#38):** türler, `shared` metinleri, `faqItems` ve `formatText` `i18n/marketingBase.ts`'te. `MarketingShell` ve rota `head`'leri yalnız onu yükler; kayıt (bütün sayfaların varsayılan metinleri) giriş parçasına ve blog/iletişim sayfalarına girmez. Bu ayrım en kötü sayfayı 122,4'ten 120,3 KB brotli'ye indirdi (tavan 125).
- **Taslak ve yayın** (`programs/cms/siteTexts.ts`). Kayıt yalnız `draftValue` yazar. `publishTexts(grup, dil)` grubun o dildeki bütün taslaklarını tek batch'te `value`'ya taşır; değer SQL'de satırdan kopyalanır, okumadan sonra kaydedilen taslak kaybolmaz. Boş taslak düz anahtarda satırı siler (varsayılana döner), `hideable` anahtarda maddeyi o dilde gizler. `discardTextDrafts` taslakları atar.
  - **Temizleme:** `shared` grubu host temizliği. Sayfa grubu o sayfanın o dildeki URL'si; `en` değişikliği o sayfanın bütün dilleri (kapalı dil İngilizce gösterir). Yapılandırma yoksa `CacheError`, hiçbir şey yazılmaz.
  - "İngilizce sonradan değişti" işareti: `site_texts[en].publishedAt > site_texts[L].publishedAt`.
- **Sayfa SEO'su ve canlılık** (`programs/cms/pages.ts`). `savePageSeoDraft` yalnız `draft*` alanlarını yazar; `publishPageSeo` onları yayına kopyalar (`en`: bütün dillerin URL'si temizlenir). Boş alan sayfanın `{page}.meta.*` metnine düşer. Başlık ≤ 120, açıklama ≤ 300; arama sonucu ipuçları 60/155.
  - `setPageLive(sayfa, L, true)` sayfanın ve `shared`'in her zorunlu anahtarı `L`'de (D1 ya da kod) varsa geçer, yoksa eksik listesiyle `TranslationIncomplete` (422). Kapatmak her zaman serbest. `en` kapatılamaz. Canlılık değişince sayfanın bütün dilleri, bütün sitemap'ler ve dizin temizlenir.
- **Genel okuma** (`programs/cms/pagesPublic.ts`, `getPublicPage`). Tek `db.batch`, üç sorgu: sayfanın ve `shared`'in metinleri (URL dili ve `en`), her sayfanın SEO satırı (canlılık haritası, bu sayfanın SEO'su ve OG görseli), ayarlar ve görselleri. Kapalı dil İngilizce metin ve SEO ile çizilir (`contentLocale = en`): canonical `en`, hreflang yok, `<main lang="en">`. Alt bilgi bağlantıları kapalı dildeki sayfaya değil İngilizcesine gider (§6.2).
  - Sunucu fonksiyonu `components/marketing/pageServer.ts`'te; loader onu `import()` ile yükler (#38 kuralı). Geçersiz girdi 404, D1/yapılandırma hatası 500 ve önbelleğe girmez.
- **Sayfalar.** Landing yer tutucusu (6f'ye kadar, yalnız bugün olan özellikler). Fiyatlandırma iskeleti: fiyat yok (Q10), ücretsiz planın gerçek sınırları `Entitlements` varsayılan planından, "yakında" yok. SSS: kodda sıralı 7 madde; sorusu ya da cevabı boş madde hem sayfadan hem `FAQPage`'den düşer.
- **JSON-LD:** landing `Organization` + `WebSite` + `SoftwareApplication` (`offers` yok), fiyatlandırma `Organization` + `SoftwareApplication`, SSS `Organization` + `FAQPage`. `Organization` adı, `legalName`, `sameAs` ve logo ayarlardan.
- **Sitemap ve `llms.txt`.** Sitemap dili: `en`, blog dilleri ve sayfası canlı olan her dil. Listelenen sayfalar `landing`, `pricing`, `faq`; `lastmod` = sayfanın SEO ve metinlerinin en yeni yayını. `llms.txt` özeti `landing.llms.summary` metni (yalnız `en`), landing'in canlı olduğu her dilin ana sayfası listelenir.
- **Ayarlar** (`programs/cms/settings.ts`). Anahtarlar tipli, değerler `Schema` ile çözülür; bozuk değer ayarlanmamış sayılır. Kayıt hepsini tek batch'te yazar (boş olan silinir) ve host temizler. `sameAs` yalnız https, en çok 10. Veri sorumlusu üç alanın hepsi ya da hiçbiri. `contact.recipient` iletişim formunun okuduğu anahtarla aynı (test: `saveSettings` → `contactRecipient`); boşsa `CONTACT_RECIPIENT`'e düşer.
- **Admin ekranları** (§9; masaüstü öncelikli, mobilde tam).
  - **Sayfalar** (`/admin/cms/pages`): sayfa × dil ızgarası, durum sözle (yayında / İngilizce yedek / N metin eksik / yayınlanmamış metin / SEO taslağı). Ayrıntı (`/admin/cms/pages/{sayfa}?locale=tr`): dil sekmeleri, "Bu dilde yayınla" anahtarı (eksik varsa kapalı, eksik anahtar listesi ve "Site metinlerini aç" bağlantısı), SEO taslağı/yayını, OG görseli, arama sonucu ve sosyal kart önizlemesi.
  - **Site metinleri** (`/admin/cms/texts?page=landing&locale=tr&missing=1`): solda gruplar (dar ekranda seçim kutusu), dil, "Yalnız eksikler". Her satırda anahtar, durum rozeti (eksik / taslak / İngilizce sonradan değişti / özel / varsayılan / gizli), İngilizce metin, sayaç ve korunacak parametreler. "Yayınla" önce kaydedilmemiş düzenlemeleri kaydeder, sonra grubu yayınlar. Parametre ve uzunluk hataları alanın altında. SSS maddelerinde "Bu maddeyi bu dilde gizle" kutusu.
  - **Ayarlar** (`/admin/cms/settings`): kuruluş adı, resmî profiller, logo, iletişim alıcısı, dil başına varsayılan OG görseli, veri sorumlusu.
  - Ekranlar `?fixture=admin` ile ağsız açılır (`admin/fixtureSite.ts`). 390 px'te açık ve koyu temada kontrol edildi, yatay kaydırma yok.
- **Doğrulama.**
  - `pnpm check` yeşil: 167 dosya, 9779 test. `pnpm build` yeşil; pazarlama JS raporu en kötü sayfa 120,3 KB brotli (iletişim), landing/fiyat/SSS 118,4–118,8.
  - Lighthouse 12.8.2 mobil, yerelde build + `wrangler dev --local`, `APP_ENV=production`: `/` 99/100/100/100 (LCP 2,1 s), `/pricing` ve `/faq` 100/100/100/100. TBT 0, CLS ≤ 0,011.
  - Yerelde `/tr/faq` (kapalı): canonical `/faq`, hreflang yok, `FAQPage` var.
- **Açık kalanlar.**
  - ~~`/contact` CMS'i okumuyor.~~ Kapandı, aşağıdaki "İletişim CMS'te" notuna bak.
  - `blog` ve `legal` gruplarının anahtarları, o kabuklar CMS'i okuyunca eklenir (6e).
- **Staging kabulü için.** Bir `tr` metnini değiştir → yayınla → `/tr/...` birkaç saniyede güncel, `en` değişmedi; `de`'de eksik varken anahtar kapalı ve liste görünüyor; `tr` sayfasını aç → `/sitemaps/tr.xml` sayfayı listeliyor, `/tr/pricing` kendi canonical'ını ve hreflang'i basıyor; kapat → canonical `en`, hreflang yok; ayar kaydı host temizliği yapıyor.

### İletişim CMS'te (PR: `rewrite-contact-cms`, 4 Aralık 2026)

- **Metinler.** `/contact` metinleri kayıtta, `contact` grubunda: 31 anahtar (`contact.meta.*`, `contact.title`, `contact.lead`, `contact.field.*`, `contact.error.*`, `contact.fail.*`, `contact.sent.*`, `contact.failed.title`, `contact.back`, `contact.home`). Beş dilin çevirisi kodda duruyor. Uzunluk hataları `{max}` parametresi alıyor, değer `CONTACT_LIMITS`'ten geliyor. `contact/texts.ts` artık yalnız çözülmüş metinlerden formun düz nesnesini kuruyor.
- **Sayfa.** Rota `cmsPageLoader('contact')` ve `marketingHead` kullanıyor. Başlık, açıklama ve OG görseli `page_seo`'dan geliyor; canonical, hreflang ve alt bilgi bağlantıları canlılık haritasından. Kapalı dil İngilizce çizilir (`<main lang="en">`), canonical `en`'e gider ve hreflang basılmaz. Bu, 6d-2'deki "kapalı dilde kodun çevirisi" davranışının yerini alır (§6.2). Form gizli `locale` alanında URL'nin dilini gönderir, böylece JS'siz gönderim aynı ön ekteki sonuç sayfasına düşer. Turnstile dili sayfanın içerik dilidir.
- **Sonuç sayfaları** (`/contact/sent`, `/contact/failed`). Hâlâ `no-store` + `noindex` (`contact/result.ts`). Metinleri aynı sunucu fonksiyonundan okurlar. Veri yüklenemezse URL dilinin kod metniyle çizilirler, çünkü ziyaretçi sonucu yine görmeli.
- **Sitemap.** `contact` artık `SITEMAP_PAGES`'te: `en` sitemap'i `/contact`'ı listeler, canlı her dil kendi URL'siyle girer. Sayfalar ekranındaki "CMS'i okumuyor" uyarısı kaldırıldı.
- **#40 inceleme artıkları.**
  - `legalController.address` artık `checkText`'ten geçiyor: CRLF LF olur, satır sonu dışındaki kontrol karakterleri `ValidationError` alır.
  - `publishTexts` `IN (...)`'e grubun bütün anahtarlarını değil, yalnız taslağı olanları bağlıyor; büyük bir grup D1'in 100 parametre sınırına takılmaz.
  - `sitemapXml` yorumu düzeltildi.
- **JS.** İletişim ikonları `lucide-react` yerine düz SVG (`staticIcons.tsx`). En kötü sayfa iletişim: 121,5 KB brotli (önce 120,3; tavan 125). Artış, kaydın iletişim sayfasına da girmesinden geliyor. Landing, fiyatlandırma ve SSS 118,1–118,5 KB.
- **Doğrulama.**
  - `pnpm check` yeşil: 168 dosya, 9788 test. `pnpm build` yeşil.
  - Yerelde `vite dev`: kapalı `/tr/contact` İngilizce çizildi, canonical `/contact`. `tr` canlı yapılınca Türkçe çizildi, canonical `/tr/contact`, hreflang basıldı ve `/sitemaps/tr.xml` sayfayı listeledi.
  - `/tr/contact/failed` `no-store` ve `noindex` ile Türkçe çizildi.
  - 390 px'te açık ve koyu temada yatay kaydırma yok.

## 6e uygulama notları (PR: `rewrite-6e-legal`)

Kapsam: yasal belgelerin sürümlü taslak/yayın akışı, genel `/legal/{belge}` ve `/legal/{belge}/v/{n}` sayfaları, admin Yasal ekranı, kayıtta kabul kaydı, taslak metinler. **Migration yok:** `legal_documents`, `legal_acceptances` ve yayınlanmış sürümü koruyan iki tetikleyici (`legal_documents_published_immutable`, `..._undeletable`) 0016'da var. Sıradaki numara (0019) hâlâ boş. **Hiçbir yasal metin yayınlanmadı.**

- **Taslak metinler** (`server/cms/legalDrafts/*.md`, K10). `terms`, `privacy`, `cookies`, `subprocessors` için İngilizce ve Türkçe, `kvkk` için Türkçe. Ürünün gerçek akışından yazıldı: hesap ve Google girişi, workspace'ler, dosyalar R2/D1'de, GLB kopyaları ve küçük resimler, parola ve süreli paylaşım linkleri, yorumlar, aktivite kaydı 365 gün, güvenlik kaydı IP/tarayıcı 90 gün, iletişim mesajları 365 gün, çöp kutusu 30 gün, Turnstile, Cloudflare Email, çerezsiz Web Analytics. Çerez listesi koddaki çerezlerden (`__Secure-better-auth.session_token` 30 gün, `dont_remember`, Google state çerezleri, `__Host-vizcad-share-…` en çok 12 saat). Ödeme maddesi yok (Faz 8).
  - Her metin `> **DRAFT. …**` / `> **TASLAK. …**` notuyla başlar ve `[[TO DECIDE: …]]` / `[[KARAR: …]]` maddeleri taşır (uygulanacak hukuk, mahkeme, sorumluluk sınırı, yaş sınırı, sunucu kaydı süresi vb.).
  - **§8.2'den sapma:** taslaklar D1'e otomatik yazılmaz (üretim verisine dokunan bir migration ya da betik yok). Admin ekranında "Taslak başlat" ilk sürümü bu dosyalardan oluşturur; sonraki sürümler son yayındaki metinden kopyalanır. Diğer diller İngilizceden başlar, editörde çevrilir.
- **Yayın kuralları** (`programs/cms/legal.ts`, saf yardımcılar `server/cms/legal.ts`).
  - Bir belge × dil için aynı anda tek taslak (`publishedAt IS NULL`); sürüm = en büyük + 1, `(kind, locale, version)` tekil (iki admin aynı anda: `ContentConflict`).
  - `publishLegal` şu durumlarda `PublishBlocked` döner: boş başlık/metin (`invalid-fields`), DRAFT notu ya da açık madde kaldıysa (`draft-marker`; tohum metin incelenmeden yayınlanamaz), `privacy`/`kvkk` ya da `{{controller.name|address|email}}` kullanan metin için veri sorumlusu (`legal.controller`) yoksa (`no-controller`), yürürlük tarihi önceki sürümünkinden önceyse (`invalid-fields: effectiveAt`).
  - Yer tutucular yayında doldurulur (tek satır, Markdown işaretleri kaçışlı); yayınlanan `contentMd` doldurulmuş metindir. Önizleme aynı doldurmayı yapar.
  - Yayın tek batch: metin okunduğu gibi duruyor mu koruması (araya giren kayıt `ContentConflict`), `contentHtml` + `publishedAt`, temizleme kuyruğu (`reason: 'legal'`). Temizleme yapılandırılmamışsa `CacheError`, hiçbir şey yazılmaz.
  - Yayınlanmış sürüm değişmez: program `LegalImmutable` (409) döner, ham SQL `UPDATE`/`DELETE` tetikleyiciye takılır (test).
  - Metin sınırı 20 KB (yazılarla aynı CPU kapısı), başlık 160, değişiklik özeti 500.
- **Genel sayfalar** (`routes/{-$locale}/legal/$kind/index.tsx`, `v.$version.tsx`, `programs/cms/legalPublic.ts`). Tek `db.batch`: belgenin yayınlanmış sürüm özetleri + metin satırı.
  - Dilde kendi sürümü yoksa İngilizce gösterilir (`contentLocale = en`, "henüz dilinizde yok" notu, `<main lang="en">`): canonical `en`, hreflang yok. `kvkk` yalnız `tr`; başka dilde 404.
  - hreflang yalnız kendi metni olan diller arasında ve `en` varsa (her kümede `x-default` gerekir); `kvkk` ve yalnız tek dilde olan metin canonical'ı kendisi, hreflang yok (`buildHead` yeni `hreflang: false` seçeneği).
  - `/v/{n}`: o dildeki tam sürüm, yedek yok, `noindex`, "artık yürürlükte değil" notu ve güncel sürüm bağlantısı. Güncel sürümün kendi numarası ana sayfaya 301 verir. Sürüm geçmişi listesi değiştiği için her yayında o belgenin o dildeki bütün `/v/{n}` adresleri temizlenir. Gelecek tarihli yürürlük reddedilir (en yüksek sürüm yürürlükte sayılır; yayın yürürlük günü ya da sonrasında yapılır). İnceleme (#42) taslaklarda koda uymayan iddiaları `[[KARAR]]` maddesi yaptı: süresi dolan oturumların silinmemesi, yönetici erişiminin kaydedilmemesi, yaş sınırı, koşullar §1 ile §6 çelişkisi.
  - Sayfa: başlık, "Sürüm N · Yürürlük {tarih}", içindekiler (saklanan HTML'deki `h2`/`h3`'ten, 3+ başlıkta), metin, sürüm geçmişi (özetleriyle), diğer belgeler. Çerçeve metinleri 5 dilde kodda (`components/marketing/legal/texts.ts`). `BreadcrumbList` JSON-LD. Dil seçici belgeyi her dilde açar.
  - Temizleme (`affectedUrls`): ilk yayın o dildeki bütün yasal sayfaları (`en` ise her dili) + belgenin her dildeki URL'si + bütün sitemap'ler; sonraki sürüm belgenin o dildeki URL'si (`en` ise belgenin bütün dilleri) + o dilin sitemap'i; her zaman dizin ve `llms.txt`.
  - Sitemap: kendi sürümü olan dilde listelenir, `lastmod` = son yayın; yasal sürümü olan dil sitemap dillerine girer. `llms.txt` ürün bölümüne yayındaki İngilizce yasal belgeleri ekler.
- **Kabul kaydı** (§8.3, `programs/legalAcceptances.ts`). better-auth `databaseHooks.user.create.after` (await edilir) → `recordSignupAcceptances`: `terms` ve `privacy` için kullanıcının dilindeki yürürlükteki sürüm, yoksa İngilizcesi; `onConflictDoNothing`. Dil: kayıt formunun gönderdiği `x-vizcad-locale` başlığı, yoksa (Google) `Accept-Language`. Hook hatası yalnız etiketle loglanır, kaydı bozmaz (test: tablo yokken kayıt 200). Gerçek SDK ile test: 0/1/2 satır, başlık önceliği, aynı e-postayla ikinci kayıtta satır yok.
- **Admin Yasal ekranı** (`/admin/cms/legal`, `/admin/cms/legal/{taslakId}`, `admin/LegalPage.tsx`, metinler `admin/legalText.ts`). Belge × dil listesi (yürürlükteki sürüm, taslak rozeti, Görüntüle, Taslak başlat / Yeni sürüm / Taslağı düzenle), "taslaklar hukuki inceleme ister" notu, veri sorumlusu yoksa Ayarlar bağlantılı uyarı. Editör: başlık, yürürlük tarihi (UTC gün), değişiklik özeti, CodeMirror (tembel), boyut sayacı, Önizleme (sunucu render'ı), Taslağı sil, Sürümü yayınla (geri alınamaz onayı). Yayın düğmesi nedeniyle kapalı: temizleme kapalı, kaydedilmemiş değişiklik, DRAFT notu, veri sorumlusu yok. `?fixture=admin` ile ağsız açılır (`admin/fixtureLegal.ts`, `legal-seed` taslağı). 390 px açık/koyu kontrol edildi.
- **Doğrulama.** `rewrite` (#41) birleştirildikten sonra `pnpm check` yeşil (174 dosya, 9822 test), `pnpm build` yeşil. Pazarlama JS: en kötü sayfa 122,5 KB brotli (iletişim; #41 sonrası 121,5), landing/SSS 119,1, yasal sayfalar 116,7; tavan 125. Artış iki yeni rotanın giriş parçasındaki seçenekleri ve ortak `legalHead`. Yerelde (`pnpm dev`, yerel D1'e elle yazılmış sürümler): `/legal/terms` 200 + hreflang en/tr, `/de/legal/terms` İngilizce yedek + canonical `en`, `/tr/legal/kvkk` 200 hreflang yok, `/legal/kvkk` 404, `/legal/terms/v/1` `noindex`, `/de/legal/terms/v/1` 404, `/legal/bogus` 404.
- **Açık kalanlar.**
  - Metinlerin hukuki incelemesi ve `[[KARAR]]` maddeleri sahibin ve avukatın işi; veri sorumlusu (Q9) gelince `privacy`/`kvkk` yayınlanabilir.
  - Çerçeve metinleri CMS'in `legal` grubuna taşınmadı (kodda, 5 dil). Gerekirse küçük bir ek PR.
  - ~~Alt bilgi hâlâ yalnız gizlilik ve şartlara bağlanıyor~~: 6e-2'de Çerezler ve KVKK bağlantıları eklendi (§8.2 taslak kararları).
  - Web Analytics'in gerçekten çerezsiz olduğu ve Google state çerezlerinin adları staging'de tarayıcıdan doğrulanmalı (taslakta `[[TO DECIDE]]`).
  - Mevcut kullanıcılar için kabul satırı yok (§8.3); yeni sürümde yeniden kabul akışı Faz 8.
- **Staging kabulü için** (yayın kullanıcı onayıyla; yayınlanan sürüm silinemez, staging'de de kalıcıdır).
  1. Admin → Yasal: `terms/en` için "Taslak başlat" → DRAFT notu yüzünden yayın kapalı ve nedeni yazılı; Önizleme açılıyor.
  2. `privacy/en` taslağı: veri sorumlusu yokken yayın kapalı ("Ayarlar'ı aç").
  3. Onaylı (ya da açıkça "staging deneme" diye işaretlenmiş) bir `terms` metniyle notu kaldır → kaydet → yayınla → `/legal/terms` 200, `/tr/legal/terms` İngilizce yedek, `/sitemaps/en.xml` belgeyi listeliyor, `/llms.txt` bağlantıyı içeriyor.
  4. Yeni hesap aç → `legal_acceptances`'ta bir `terms` satırı (sürüm, dil). Google ile kayıtta da.
  5. İkinci sürüm → `/legal/terms` v2, sürüm geçmişinde v1 bağlantısı, `/legal/terms/v/1` `noindex`; v1'i düzenleme denemesi 409.
  6. Sahte `legal.controller` ile `privacy` yayınla (§10 6e satırı), sayfayı ve sürüm geçmişini sına, ayarı sonra sil.

### 6c-3 · 800 px varyant, OG şablon kartı, temizleme geçmişi (PR: `rewrite-6c-3-variants-og`, 5 Aralık 2026)
Migration `0019_cache_purge_log` (yalnız rewrite tabloları; legacy'ye dokunmaz). 6c-2'den açık kalan üç iş kapandı.

**800 px varyant** (§7.3).
- **İstemci** (`admin/imagePrep.ts`, `AssetsPage`'ten taşındı). Görsel 800 px'ten genişse aynı bitmap'ten tam 800 px genişliğinde, aynı oranda bir kopya çizilir (WebP, kodlayıcı yoksa JPEG). Yükleme sırası: önce görsel, sonra `POST /api/cms/assets?variant=800&of={id}`. Kopya yalnız sunucudaki görselin kopyası yoksa ve genişliği 800'ü aşıyorsa gönderilir (yinelenen yüklemede eksik kopya tamamlanır). Kopya başarısızsa görsel yine yüklenmiş olur; bildirim "800 px kopya yüklenemedi" der (`srcset` olmaz).
- **Sunucu** (`programs/cms/assets.ts` `uploadVariant`). Görsel yüklemesiyle aynı denetimler: sihirli baytlar, başlıktan boyut, metadata temizliği, 5 MB. Sonra kopya görsele karşı denetlenir:
  - görsel `blog/a/` altında ve 800 px'ten geniş olmalı;
  - kopyanın gösterilen genişliği tam 800, yüksekliği orana ±1 px uymalı (EXIF yönü 5–8 dahil);
  - uymazsa `InvalidAsset` `variant` (422), bilinmeyen görsel `AssetUnavailable` (404).
  - Anahtar `blog/a/{id}-800.{webp|jpg|png}`, `cms_assets.variants = {"800": anahtar}` (`json_set`). Sunucuda görsel çözülmez.
- **Yarışlar.** Yazım guard'lı: görsel hâlâ var ve kopyası yok. Önce başka kopya yazıldıysa bizimki silinir (anahtar aynıysa kalır) ve kazanan `duplicate` döner. Görsel silindiyse `AssetUnavailable` ve nesnemiz silinir. `deleteAsset` artık satırda yazmasa da üç olası kopya anahtarını da siler: silme okumasından sonra gelen kopya sahipsiz kalmaz.
- **Uç.** Sorgu dizgisi ya hiç yoktur ya da tam `variant=800&of={id}`. Bilinmeyen anahtar, tekrarlanan anahtar, başka genişlik ya da ikisinden biri eksikse 400. Hız sınırı görsel yüklemesiyle aynı (`cmsAsset`): kopya da bir yükleme sayılır, saatte 120 istek yaklaşık 60 görsele denk gelir.
- **Çıktı.** `srcset`/`sizes` çeviricide zaten vardı. Yayın ve önizleme `cms_assets`'ten genişlik, yükseklik ve varyantı okur (test: `posts.test.ts`). Saklanan HTML yayında üretilir: kopyası sonradan eklenen bir görsel, yazı yeniden yayınlanınca `srcset` alır.
- `AdminAsset.variant` (kopyanın URL'si) eklendi. Görsel penceresinde "Küçük ekranlar için 800 px kopya" yazar. Kullanım denetimi kopya anahtarlarını zaten arıyordu.

**OG şablon kartı** (`admin/OgCard.tsx`, saf model `admin/ogCardModel.ts`). SEO sekmesindeki küçük sosyal önizlemenin yerini aldı.
- Kart genel sayfanın `head()`'i gibi okunur:
  - `og:title`: meta başlık ya da başlık + ` · VizCad Blog` (`blogTitle`, admin zaten içe aktarıyordu, ortak chunk değişmedi);
  - `og:description`: meta açıklama ya da özet;
  - görsel: OG görseli, yoksa kapak;
  - alan adı: admin hostu (staging'de staging hostu).
- Görsel 1200×630 çerçevede ortadan kırpılır (`object-cover`). Yüklenince doğal boyutu ölçülür ve altta yazılır: "uyuyor", "küçük, bulanık görünebilir" ya da "üstten ve alttan / yanlardan yaklaşık %N kırpılır". Oran toleransı %3. Görsel yoksa "yalnız metin gösterir" uyarısı çıkar.
- Sunucuda görsel üretilmez.

**Temizleme geçmişi** (önbellek ekranı, "Son 50 değişiklik").
- **Neden tablo.** Kuyruk, temizlenen satırı siler. Mevcut veriyle sonuç gösterilemezdi, bu yüzden küçük bir kalıcı kayıt eklendi.
- **Kayıt.** `enqueuePurges` her değişiklik için `cache_purge_log`'a bir satır yazar. Kuyruk satırlarının `logId`'si aynı batch'teki `(SELECT max(id) FROM cache_purge_log)`'dur: D1 batch'i ifadeleri sırayla tek işlemde koşar. Aynı ifade günlüğü en yeni `PURGE_LOG_KEEP = 200` kayda budar (bağlı parametre 1). Hedefi olmayan değişiklik (arşiv, yayında olmayan yazı) hiç satır yazmaz.
- **Konu.** Konu metni yazı başlığı · dil, sayfa · dil, grup · dil, yasal tür · dil · sürüm ya da yazar adıdır. Ayarlar ve elle temizlemede konu yoktur; ekran neden adını ve ilk hedefi gösterir.
- **Sayaçlar.**
  - `drainCachePurges` her çalışmada başarılı satırları `purged`'a, site dışı düşürülenleri `dropped`'a ekler ve hatayı `lastError`'a yazar. Aynı artışı alan kayıtlar tek ifadede güncellenir, kimlikler 90'lık parçalardadır.
  - `clearPurges` kaldırılan satırları `dropped` sayar. `retryPurges` satırları kendi `logId`'leriyle yeniden kuyruğa koyar, geçmiş kaydı devam eder.
  - Bekleyen ve başarısız sayıları okuma anında ilişkili alt sorguyla `logId` indeksinden sayılır.
- **Durum** (`purgeLogStatus`, saf): başarısız > bekliyor > kısmen (temizlenmeden kaldırılan var) > temizlendi.
- **Parametre bütçesi.** Kuyruk ekleme satır başına 7 parametreye çıktı (yeniden denemede `logId` bağlı). `INSERT_ROWS_PER_STATEMENT` 16'dan 14'e indi (98 ≤ 100); test en büyük parçayı denetler.
- **Bilinen sınır.** Aynı satırları okuyan iki eşzamanlı boşaltma ikisi de başarılı olursa `purged` iki kez artabilir. Sayaç bilgi amaçlıdır; durum bekleyen ve başarısız satırlardan hesaplandığı için doğru kalır.

**Kontroller.**
- `pnpm check` yeşil: 180 dosya, 9864 test.
- **Yeni testler:**
  - `cachePurges.test.ts` +5: kayıt, kesme, yeniden deneme parametre sınırı, budama, boşaltma sayaçları;
  - `cms/cacheHistory.test.ts` (6): durumlar, son 50, yeniden deneme, kaldırma, elle temizleme;
  - `migration0019.test.ts` (2);
  - `assets.test.ts` +7: kopya yazımı, JPEG, red nedenleri, EXIF yönü, iki yarış, silmede kopya;
  - `posts.test.ts` +1 (`srcset` yayında), `cms.test.ts` +1 (sorgu dizgisi);
  - `imagePrep.test.ts` (7), `ogCardModel.test.ts` (4), `library.test.tsx` +2 (geçmiş listesi, OG kartı ve ölçüm).
- **Paket** (`pnpm build`, aynı makinede `rewrite` ile karşılaştırma).
  - Pazarlama JS chunk'ları bayt bayt aynı. Kapı: en kötü 122,6 KB brotli (iletişim), tavan 125.
  - Fiyatlandırma gzip'te +0,1 KB: ortak CSS'teki yeni yardımcı sınıflar.
  - İstemci `admin.$` 133,9 → 140,9 kB (gzip 37,1 → 39,3), chunk sayısı aynı.
  - `entry.cmsAdmin` 684 → 687 kB.
- **Ekran.** `vite dev --port 3047`, `?fixture=admin`, Playwright ile denendi: önbellek ekranı, editör SEO sekmesi (OG kartı) ve görsel penceresi. Genişlikler: 390 px açık ve koyu, 320 px koyu. Yatay kaydırma yok. Rozetler ve uyarılar iki temada da okunuyor.

**Staging adımları** (orkestratör; `pnpm db:migrate:staging` 0019'u uygular, onaylı).
1. 3000 px'lik bir fotoğraf yükle.
   - Görseller ekranında "800 px kopya" yazar.
   - `curl -sI $S/api/blog/image/blog%2Fa%2F{id}-800.webp` (Safari'de `.jpg`) `200` döner, `immutable`.
2. Görseli bir yazıya koy, yayınla. Sayfa kaynağında `srcset="…-800.webp 800w, ….webp 1600w"` ve `sizes` olur. Dar ekranda Ağ sekmesi 800'lük dosyayı yükler.
3. 800 px'lik bir görsel yükle: ikinci istek gitmez.
4. Yazının SEO sekmesinde OG görseli seç: kart ve kırpma notu görünür. Kapaksız ve OG'siz yazıda "yalnız metin" uyarısı çıkar.
5. Bir yazı yayınla, önbellek ekranını aç.
   - "Son 50 değişiklik"te yazı "Bekliyor" görünür. 60 sn sonra "Şimdi temizle" ile "Temizlendi" olur.
   - Elle URL temizliği ayrı satır olarak görünür.
6. `wrangler tail` ile `/api/cms/assets?variant=800…` isteğinin `cpuTime`'ı ölçülür. Beklenen: görsel yüklemesinin altında, çünkü gövde küçük.
