# Kod incelemesi, 7 Aralık 2026

`rewrite` @ `da62096`. Dört Opus incelemesi, pstack ilkeleriyle (Lauren Tan, "All Code Is Slop (Except Mine)"): kalite yazılı kurallarla değil, makinenin kontrol ettiği şeylerle (tip, lint, test, uygulamayı çalıştırarak doğrulama) korunur. Ayrıntılar alan raporlarında:

| Rapor | Alan | Sonuç |
|---|---|---|
| [review-1-server-security.md](review-1-server-security.md) | Sunucu güvenliği ve doğruluk | Kritik/yüksek yok; 1 orta, 11 düşük |
| [review-2-architecture.md](review-2-architecture.md) | Mimari, Effect, tipler, testler, lint önerisi | 1 yüksek, 7 orta |
| [review-3-client.md](review-3-client.md) | İstemci, UI, erişilebilirlik, i18n | 2 yüksek, 12 orta, 9 düşük |
| [review-4-viewer-perf-infra.md](review-4-viewer-perf-infra.md) | Görüntüleyici, Worker CPU, altyapı, doğrulama | 3 yüksek, 7 orta |

İyi olan: sunucuda `try`/`throw`/`any`/`process.env` yok, `STATUS` tam, istemci paketine sunucu kodu sızmıyor, yetki ve workspace kapsamı her sorguda var, 9865 test geçiyor.

## Düzeltme dalgaları

**Dalga A, hatalar (paralel):**
- A1 sunucu: R2 anahtar sütunlarına kısmi index (S-F1), anahtarı put'tan önce silme kuyruğuna ayır (S-F2), cron işlerini birbirinden yalıt ve hataları görünür yap (S-F3, V-F2), teslim GET'lerine rate limit (S-F5), link parolasında kilitleme yerine Turnstile (S-F4), erişim izni düşürülmez (S-F7), sayfalama imleci (S-F8), askıya alınmış hesap (S-F6, S-F11), blog HEAD (S-F12), çift oturum çerezi (S-F9), `setActiveWorkspace` tipi (S-F10).
- A2 istemci: yükleme kuyruğu workspace'i tutar (C-H1), güvenli çıkış (C-H2), `t()` yer değiştirme (C-M1), Esc (C-M7), `next` önceliği ve Google (C-M9/M10), onboarding hata durumu (C-M8), son istek kazanır + tek `usePagedList` (C-M11/M12, A-F7), etiketlerin zorunlu olması ve Türkçe varsayılanlar (C-M3), 404 ve yerelleştirilmiş sayfalardaki sabit metinler (C-M4/M5), dokunmatikte devre dışı nedenleri (C-M6).
- A3 görüntüleyici: indirmede tek tampon (V-F7), iPad (V-F8), cihaz kaynaklı hatalar kalıcı sayılmaz (V-F9), `postMessage` sızıntısı (V-F10), WebGL bağlamı kaybı (V-F11).

**Dalga B, yapısal kontroller (A'dan sonra, çok dosyaya dokunur):**
- ESLint 9 flat + typescript-eslint (tipli) + react-hooks + jsx-a11y, `pnpm check`'te. Kurallar ve bugünkü ihlal sayıları: review-2 tablo.
- Tipli API sözleşmesi (A-F1): istemci `call` türünü sunucu tablolarından alır.
- `src/architecture.test.ts`: CLAUDE.md kuralları (istemcide `effect`, sunucuda `try`/`throw`, çekirdekten `member`/`defaultPlan`).
- Paket bütçeleri derlemede: görüntüleyici (brotli), Worker (~2,2 MB gzip), giriş grafiği (V-F3/F4/F5).
- Sorgu planı testi: büyük tablolarda `SCAN` yok. Rate limit kapsama testi. Test çıktısında beklenmeyen ERROR başarısızlık.
- Katman düzeltmeleri (A-F3), yetki girdileri birlik tipi (A-F4), tekrar eden tanımlar (A-F5), D1 JSON'u decode (A-F6), ölü kod (knip).

**B1/B3a lint durumu (2026-12-17, `eslint.config.js`):** `pnpm lint` 0 hata ile geçer; `pnpm check` onu çalıştırır. Bugün tutan kurallar `error`: istemci import yasakları (effect, drizzle-orm, better-auth, aws4fetch, sunucu kodu, `cloudflare:workers`; yalnız tip importu serbest) ve `import('effect')` seçicisi, sunucuda `try`/`throw`/`.transaction()`/`process.env`/`toDate`/`toSeconds` (`vizcad/server-effect`), `vizcad/core-layering`, `vizcad/effect-gen-arrow`, `vizcad/effect-catch-all`, `vizcad/server-json-parse`, `vizcad/server-date-now`, sunucu ve betiklerde `no-non-null-assertion` ve `no-unnecessary-type-assertion`, `no-explicit-any`, JSX `style` (viewer hariç), `src`'de `no-console` (3 bilinçli dosyada satır içi muafiyet), `rules-of-hooks`, `exhaustive-deps`, `switch-exhaustiveness-check` (bilinçli `default` yeterli), `no-floating-promises`, jsx-a11y recommended. Azaltılacak kurallar `warn`; sıfıra inen `error` olur (`pnpm knip` ~3 s sürer; sunucu ve betikler temiz, istemci B3b sonrasında `pnpm check`'e eklenir):

| Kural | B1 | B3a |
|---|---|---|
| `@typescript-eslint/consistent-type-assertions` (testler hariç) | 186 | 109 (sunucu 6, betikler 4, istemci 99) |
| `@typescript-eslint/no-non-null-assertion` (testler hariç; sunucu+betik `error`) | 58 | 56 (sunucu+betik 0) |
| `@typescript-eslint/no-unnecessary-type-assertion` (sunucu+betik `error`) | — | 43 (sunucu+betik 0) |
| `vizcad/effect-gen-arrow` (`=> Effect.gen`, sunucu) | 44 | 0 (`error`) |
| `vizcad/core-layering` (çekirdekte `schema.member`/`FROM member`/`defaultPlan`, A-F3) | 32 | 0 (`error`) |
| `vizcad/vi-mock-internal` (`vi.mock('./…')`) | 16 | 16 |
| `vizcad/includes-cast` (`(X as …).includes`, A-F5) | 15 | 0 |
| `max-lines` 500 (testler hariç) | 11 | 11 |
| `vizcad/effect-catch-all` (`Effect.catch(() =>`) | 5 | 0 (`error`) |
| `vizcad/server-json-parse` | 5 | 0 (`error`) |
| `vizcad/server-date-now` | 3 | 0 (`error`) |
| `vizcad/home-path` (`/Users/` literali; `.cjs` betikleri lint dışı) | 0 | 0 |

**B1 paket bütçeleri (`scripts/checkBundles.ts`, `pnpm build` ve `deploy:staging` çalıştırır; 2026-12-17 ölçümü / bütçe):** görüntüleyici grafiği (`Viewer.client` statik import kapanışı eksi kök giriş grafiği) 204,2 / 215 KB brotli (19 dosya; `three.core` ve ortak görüntüleyici bağımlılıkları otomatik dâhil); Worker paketi (`dist/server` .js/.wasm) 1.557,6 / 1.700 KB gzip (Free sınırı 3 MB); sunucu giriş grafiği (`index.js` statik importları, V-F3) 215,9 / 225 KB gzip; istemci giriş grafiği (kök rota) 112,2 / 115 KB brotli. Bütçe küçülünce düşürülür, yükseltme commit mesajında gerekçe ister.

**B1 test çıktısı:** `src/test/logs.ts` (vitest `setupFiles`) beklenmeyen `console.error` ya da Effect ERROR/FATAL satırını yazan testi düşürür. Bekleyen test `allowErrorLogs()` çağırır; konusu sabit bir satır yazan dosya `allowErrorLogsMatching(/…/)` kullanır (bugün: better-auth hata mesajları, jsdom'da WebGL yok). Rate limit kapsama (`http/rateLimitCoverage.test.ts`) ve sorgu planı (`db/queryPlans.test.ts`) testleri A1'de vardı.

**Dalga C, doğrulama ve yayın kapısı:**
- GitHub Actions: `rewrite*` için check + build.
- Kapılı `deploy:staging`: check, bekleyen migration, build, yayın, sağlık ve önbellek kontrolü (V-F12).
- `staging-cpu.ts`: yayındaki Worker'da yol başına `cpuTimeP99`, bütçe tablosuyla (V-F1).
- `verify-vizcad` skill'i: yerel başlatma + tohum kullanıcı, doktor adımı, yolculuklar (yükleme → GLB, stüdyo, paylaşım 390 px, pazarlama önbelleği, 320/390/1280 taşma ve 44 px), kanıt `.verify/` altında (V raporu §verification).
- Ekran görüntüsü betikleri bu projenin Playwright'ıyla, taşmada çıkış kodu 1 (V-F15).

Kısaltmalar: S = review-1, A = review-2, C = review-3, V = review-4.
