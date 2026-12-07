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

**Dalga C, doğrulama ve yayın kapısı:**
- GitHub Actions: `rewrite*` için check + build.
- Kapılı `deploy:staging`: check, bekleyen migration, build, yayın, sağlık ve önbellek kontrolü (V-F12).
- `staging-cpu.ts`: yayındaki Worker'da yol başına `cpuTimeP99`, bütçe tablosuyla (V-F1).
- `verify-vizcad` skill'i: yerel başlatma + tohum kullanıcı, doktor adımı, yolculuklar (yükleme → GLB, stüdyo, paylaşım 390 px, pazarlama önbelleği, 320/390/1280 taşma ve 44 px), kanıt `.verify/` altında (V raporu §verification).
- Ekran görüntüsü betikleri bu projenin Playwright'ıyla, taşmada çıkış kodu 1 (V-F15).

Kısaltmalar: S = review-1, A = review-2, C = review-3, V = review-4.
