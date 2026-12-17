# Altyapı kod olarak: Alchemy (staging)

Durum: **staging Alchemy ile yönetiliyor** (7 Aralık 2026). Production modellenmedi; cutover planı §4'te, uygulanmadı. Numara 13: `12` zaten CMS/SEO tasarımı ve kodda "docs/12 §…" diye anılıyor.

## 1. Ne yönetiliyor

`alchemy.run.ts` (Alchemy v2, Effect tabanlı) staging yığınını anlatır. Değerler `scripts/stagingStack.ts`'te düz veri olarak durur; `scripts/stagingStack.test.ts` onları `wrangler.jsonc` üst seviyesine eşit tutar ve production adı geçerse kırılır.

| Kaynak | Alchemy'de | Not |
|---|---|---|
| Worker `vizcad-rewrite` | `Cloudflare.Worker('App')` | `vite build` çıktısı (`dist/server`, `dist/client`) paketlenmeden yüklenir; `wrangler deploy` ile aynı artefakt. Uyumluluk tarihi/bayrağı, değişkenler, cron'lar, observability, workers.dev |
| D1 `vizcad-staging` | `Cloudflare.D1.Database('Database')` | Sahiplenildi (adopt), aynı id |
| R2 `vizcad-files-staging` | `Cloudflare.R2.Bucket('Files')` | CORS ve yaşam döngüsü kuralı canlı kovadan kopyalandı; Alchemy bunları **tümüyle** yönetir (listede olmayan silinir) |
| DO `RateLimiter` | `Cloudflare.DurableObject` bağlaması | Var olan namespace ve verisi korunur; sınıf `exports` ile bildirilir. **İstisna:** DO bir kaynak değil bağlama olduğu için `protect()` onu kapsamaz; bağlamayı kaldırmak ya da sınıfı `renamedFrom` olmadan yeniden adlandırmak namespace'i ve verisini siler. Sınıf adı testle sabit |
| `send_email` `EMAIL` | `Cloudflare.Email.SendEmail` | Kısıtsız, eskisi gibi |

Bilerek **yönetilmeyenler**:

- **Secret'lar** (`wrangler secret put` ile kalır; adlar `stagingStack.ts`'te). Cloudflare, yüklemede verilmeyen secret'ı korur; Alchemy yalnız kendi yüklediği secret'ı siler.
- **Özel alan adı** `staging.viz-cad.com`: production bölgesinde (`viz-cad.com` zone) durduğu için cutover'a kadar IaC dışında. `domain` verilmediği sürece bağlantıya dokunulmaz.
- **D1 migration'ları**: `pnpm db:migrate:staging` (Wrangler) ile kalır. Alchemy'ye verilirse `d1_migrations` tablosunu tek yönlü kendi tablosuna çevirir; production Wrangler ile göç edeceği için staging aynı aracı provalamaya devam ediyor.
- **Kaynak haritaları**: Alchemy `bundle: false` ile `.map` yüklemez (`upload_source_maps` yalnız Wrangler yolunda var). Loglarda yığın izleri küçültülmüş kodu gösterir.

Her kaynak `RemovalPolicy.protect()` altında: kaynağı değiştirip yeniden yaratacak ya da silecek bir plan uygulanmadan önce durur; `alchemy destroy` da reddedilir.

## 2. Nasıl kullanılır

Kimlik bilgisi ortam değişkenlerinden okunur (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`); `alchemy login` gerekmez.

```sh
pnpm infra:plan                  # build + alchemy plan --stage staging (hiçbir şey uygulanmaz)
pnpm deploy:staging:alchemy      # kapılı staging yayını + alchemy deploy --stage staging (onay sorar)
pnpm deploy:staging:alchemy --yes
pnpm deploy:staging              # kapılı staging yayını (Wrangler yolu, yedek olarak çalışır durumda)
pnpm staging:cpu                 # yayındaki vizcad-rewrite Worker'ı için son 24 saatlik CPU P50/P99 bütçe denetimi
```

İki yayın komutu da `scripts/staging.ts` üzerinden gider: `CLOUDFLARE_ENV` silinir, build'in hedefi staging guard'dan geçer, sahne her zaman `staging` verilir, telemetri kapalıdır. Alchemy'ye yalnız `--adopt`, `--yes`, `--detailed` geçer; kapı geçersiz kılma bayrakları (`--allow-dirty`, `--allow-branch`) yalnız `scripts/staging.ts` tarafından tüketilir. `alchemy.run.ts` başka bir sahne adıyla çalışmayı reddeder.

### 2.1 Yayın kapıları (V-F12)

`pnpm deploy:staging:alchemy` ve `pnpm deploy:staging`, yayından önce ve sonra aşağıdaki kapıları sırayla koşturur; ilk başarısızlıkta durur, kalan adımları `SKIP` olarak işaretler ve sonunda özet tablo basar (`scripts/stagingGates.ts`):

1. **`git`:** Çalışma ağacı temiz ve aktif branch `rewrite` olmalıdır (istisnai durumlar için açıkça `--allow-dirty` ve/veya `--allow-branch` verilebilir).
2. **`check`:** `pnpm check` (`check:migrations`, `tsc --noEmit`, `vitest run`).
3. **`migrations`:** Salt-okunur `wrangler d1 migrations list vizcad-staging --remote` çalıştırılır. Bekleyen migration varsa adları listelenir ve yayın durdurulur; uygulama ayrı ve açık bir komut olarak kalır (`pnpm db:migrate:staging`).
4. **`build`:** `pnpm build` çalıştırılır, üretilen `.wrangler/deploy/config.json` yönlendirmesi ve `dist/server/wrangler.json` `stagingGuard` ile doğrulanır.
5. **`target` (yalnız Alchemy):** `CLOUDFLARE_ACCOUNT_ID` staging hesabı ve `vizcad-staging` D1 kimliği doğrulanır.
6. **`deploy`:** `alchemy deploy --stage staging` (veya Wrangler yolunda `wrangler deploy`). `--yes` etkileşimsiz kullanım için korunur.
7. **`smoke:health`:** `https://staging.viz-cad.com/api/health` 200 ve `{"ok":true}` döndürmelidir.
8. **`smoke:routes`:** `/`, `/pricing` ve `/sign-in` (yönlendirme izlenmeden) 200 döndürmelidir.
9. **`smoke:cache`:** Pazarlama sayfasına (`/faq`) ardışık iki istek atılır; ilk istekte `x-vizcad-cache` (`miss` veya `hit`), ikinci istekte `x-vizcad-cache: hit` dönmelidir (`src/server/services/EdgeCache.ts`).

### 2.2 CI iş akışı (`.github/workflows/check.yml`)

`rewrite` ve `rewrite-*` branch'lerine her `push` ve `pull_request`'te GitHub Actions üzerinde secret gerektirmeden (yayın yapmadan) şu adımlar çalışır: `package.json` `packageManager` alanındaki `pnpm` 10 sürümü, `.node-version` ile eşleşen Node sürümü, pnpm store önbelleği, `pnpm install --frozen-lockfile`, `pnpm check` ve `pnpm build`.

### 2.3 Staging CPU bütçe denetimi (`pnpm staging:cpu`, V-F1)

Workers Free planı istek başına 10 ms CPU sınırı uygular. `scripts/staging-cpu.ts`, Cloudflare GraphQL Analytics API (`workersInvocationsAdaptive`, `scriptName: "vizcad-rewrite"`) üzerinden son N saatteki (varsayılan `--hours=24`, isteğe bağlı `--minutes=N` veya `--json`) yol başına `cpuTimeP50` / `cpuTimeP99` değerlerini ve `exceededCpu` durumlarını okur; betikteki bütçe tablosuyla karşılaştırır (bütçe aşımı veya `exceededCpu > 0` durumunda çıkış kodu 1).

```sh
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... pnpm staging:cpu --hours=6
```

`CLOUDFLARE_API_TOKEN` ve `CLOUDFLARE_ACCOUNT_ID` yalnızca ortam değişkenlerinden okunur; hiçbir zaman çıktıya veya hata mesajlarına yazdırılmaz. Staging kabul betiklerinden (`scripts/staging-verify-*.sh`) sonra `--minutes=30` ile koşturulması önerilir.

Planda Worker her seferinde `update` görünür: her build yeni bir build id taşır. D1 ve R2'nin `noop` olması beklenir; başka bir şey görünürse uygulamadan önce bakılır.

**Durum (state):** yerel, `.alchemy/` altında, git dışında. Cloudflare'de tutulan durum deposu (`Cloudflare.state()`) Secrets Store yetkisi istiyor; mevcut token'da yok. Yerel durum kaybı ölümcül değil: Worker artık `alchemy:*` etiketleri taşıyor (sahiplik), D1 ve R2 adla okunuyor, bu yüzden boş bir `.alchemy/` ile sonraki deploy kaynakları sessizce yeniden sahiplenir. Kilit yok: iki makineden aynı anda deploy edilmemeli. Token'a "Secrets Store: Edit" eklenince `state: Cloudflare.state()` yapılır.

**Sürüm:** `alchemy` ve `@alchemy.run/cloudflare` `2.0.0-beta.87`'ye sabit. `beta.88` `effect ~4.2` istiyor, uygulama `effect 4.1.5`'te; `@effect/sql-d1` de bu yüzden `4.1.5`'e override edildi. Effect 4.2'ye geçişle birlikte yükseltilir. Alchemy v2 beta: kırıcı değişiklik bekleniyor, yükseltmeden önce `pnpm infra:plan`.

## 3. Sahiplenme (adoption) sonucu, 7 Aralık 2026

1. Kuru plan (`--adopt` olmadan): D1 ve R2 `adopted`, Worker `create` (bağlamaları plan anında çözülmediği için; uygulama anında okunup sahipleniliyor). Silme ya da yeniden yaratma yok.
2. `--adopt` ile deploy: D1 ve R2 değişmeden sahiplenildi; Worker okundu, sahiplenildi, aynı adla güncellendi. DO uzlaştırması: yeni, silinen, yeniden adlandırılan sınıf yok.
3. Kontroller: `/`, `/api/health`, `/app` her iki adreste 200; sahte hesapla giriş 401 (rate limiter DO çalışıyor); D1 sayıları önce/sonra aynı (3 kullanıcı, 10 oturum, 4 organizasyon, 20 migration, 47 tablo); 11 secret, cron'lar, alan adı, CORS ve yaşam döngüsü aynen duruyor.
4. Yan etki: Worker artık DO'yu `exports` ile bildiriyor; Cloudflare bundan sonra eski `migrations` listesini reddediyor. `wrangler.jsonc` üst seviyesi `exports`'a geçirildi; `exports` ortamlara miras geçtiği için `env.production` `"exports": {}` ile ezip kendi `migrations`'ını koruyor (testte). Bundan sonra `pnpm deploy:staging` (Wrangler) yeniden çalıştı; Alchemy etiketlerini ve secret'ları korudu, ardından gelen Alchemy deploy'u `--adopt` olmadan geçti.
5. Bağımsız tekrar (aynı gün, commit'li ağaçtan): `pnpm infra:plan` → D1/R2 `noop`, Worker `update`; `pnpm deploy:staging:alchemy --yes` geçti. DO namespace id'si, D1 sayıları, 11 secret ve 3 cron değişmedi; altı smoke isteği 200, sahte giriş 401; `pnpm cf-typegen` fark üretmedi.

## 4. Production cutover planı (uygulanmadı, kullanıcı onayı gerekir)

Faz 9'da, ayrı bir PR ile:

1. Production'ı ayrı bir sahne olarak ekle (`production`), kaynak adları ayrı bir düz veri modülünde; guard testini "staging dosyası production adı içermez, production dosyası staging adı içermez" diye ikiye böl.
2. Token: production için ayrı, en dar yetkili token; durum deposunu önce `Cloudflare.state()`'e taşı (yerel durumla production yönetilmez).
3. Önce `scripts/staging.ts`'e ayrı bir production komutu eklenir (bugün `--stage` reddedilir, yanlışlıkla çalışmaz). Sonra yalnız kuru plan: Beklenen: D1 `vizcad_auth` ve R2 `vizcad-files-bucket` `adopted`, `noop`; Worker `vizcad`. R2 CORS/yaşam döngüsü canlı kovadan birebir kopyalanmadan plan çalıştırılmaz (Alchemy eksik kuralı siler).
4. DO: production Worker hiç `exports` ile deploy edilmedi; ilk Alchemy deploy'u RateLimiter'ı yeni sınıf olarak yaratır. Eski uygulamanın DO'su varsa sınıf adları önceden karşılaştırılır.
5. Alan adı `viz-cad.com` ve `staging.viz-cad.com` `domain` ile modele alınır (aynı zone; önce plan).
6. Migration'lar: production D1 göçü Wrangler ile yapılır; Alchemy'ye devri ayrı karar.
7. Geçiş tamamlanınca `wrangler.jsonc` yalnız `wrangler dev` ve tip üretimi için kalır ya da `alchemy dev`'e geçilir (Alchemy `@cloudflare/vite-plugin` ile uyumsuz; `Cloudflare.Website.Vite`'a geçiş ayrı iş).

## 5. Tek doğruluk kaynağına giden yol

Alchemy Wrangler yapılandırması ya da `wrangler types` çıktısı üretmiyor. Şimdilik iki dosya var ve test onları eşit tutuyor (`stagingStack.test.ts`). Hedef: cutover sonrası `alchemy.run.ts` kaynak, `wrangler.jsonc` yalnız yerel geliştirme için; tipler `Cloudflare.InferEnv<typeof App>` ile üretilir ve `worker-configuration.d.ts` emekliye ayrılır.

## Asla çalıştırma

- `alchemy destroy` (protect zaten reddeder) ve **`alchemy unsafe nuke`**: nuke bu stack'in state'ine değil hesaptaki bütün kaynaklara bakar; `protect()` onu sınırlamaz ve aynı hesaptaki production D1 `vizcad_auth` ile R2 `vizcad-files-bucket` dahil olur.
- `pnpm infra:plan` ve `pnpm deploy:staging:alchemy`, `CLOUDFLARE_ACCOUNT_ID` staging hesabı değilse ya da D1 `vizcad-staging` beklenen id'de değilse durur; yerel state olmadan yanlış hesapta boş bir veritabanı yaratılamaz.
