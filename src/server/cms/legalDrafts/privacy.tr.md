> **TASLAK. Hukuki görüş değildir ve yürürlükte değildir.** VizCad'in bugünkü işleyişinden hazırlandı. Yayından önce sahibi ve bir hukukçu incelemeli, her `[[KARAR: …]]` maddesini karara bağlamalı ve bu notu silmelidir. Aşağıdaki veri sorumlusu bilgileri, metin yayınlanırken Ayarlar ekranından doldurulur.

Bu politika VizCad'in hangi kişisel verileri, neden ve ne kadar süre işlediğini, kimlerden yardım aldığımızı ve haklarını anlatır. Türkiye'de yaşıyorsan [KVKK aydınlatma metnimizi](/tr/legal/kvkk) de oku.

## 1. Sorumlu kim

Veri sorumlusu **{{controller.name}}**, {{controller.address}}. Verilerinle ilgili her konu için: {{controller.email}}.

[[KARAR: şirketin merkezi belli olunca (Q9) gerekirse AB/Birleşik Krallık temsilcisi.]]

## 2. Neleri işliyoruz

**Hesap.** Ad, e-posta adresi, parolanın özeti (parolanın kendisi asla), e-postanın doğrulanıp doğrulanmadığı, kullandığın dil ve kayıt tarihi. Google ile girersen: Google hesap kimliğin, adın, e-posta adresin ve Google'ın döndürdüğü belirteçler (şifreli saklanır).

**Oturumlar.** Süresiyle birlikte oturum kaydı, en son seçtiğin workspace ve giriş yaparken tarayıcının gönderdiği teknik bilgiler.

**Workspace'ler ve ekipler.** Workspace adları, üyeler ve rolleri, misafirler, davetler (davet edilen e-posta adresi ve davet eden), projeler ve erişim ayarları, kayıttan sonraki kısa sorulara verdiğin cevaplar (örneğin ekip büyüklüğü ve VizCad'i ne için kullanacağın).

**Dosyalar.** Yüklediğin CAD dosyaları, adları, boyutları ve sürümleri, onlardan üretilen görüntüleme kopyaları (GLB model) ve küçük resimler, sahne ayarları (parça adları, renkler, kayıtlı görünümler) ve çöpte durdukları sürece silinen dosyalar.

**Paylaşım ve yorumlar.** Paylaşım bağlantıları (isteğe bağlı parola yalnız özet olarak saklanır, son kullanma tarihi), kimin neye erişimi olduğu, yazarı ve zamanıyla yorumlar.

**Aktivite kaydı.** Bir workspace'te ne olduğu (örneğin yükleme, indirme, paylaşım, erişim değişikliği) ve kimin yaptığı. IP adresi ve tarayıcı bilgisi içermez.

**Güvenlik kaydı.** Girişler, başarısız girişler, parola sıfırlama istekleri, açılan paylaşım bağlantıları, yanlış bağlantı parolaları ve dosya indirmeleri için: zaman, olay, ilgili hesap ya da bağlantı, IP adresin ve kısaltılmış tarayıcı bilgisi (user agent). Yalnız platform yöneticileri görebilir.

**İletişim formu.** Adın, e-posta adresin, firman (isteğe bağlı), mesajın ve dilin.

**Bot ve kötüye kullanım koruması.** Kayıt, giriş ve iletişim formunda Cloudflare Turnstile isteğin bir insandan geldiğini denetler. Kötüye kullanımı durdurmak için istekler kısa bir süre IP adresine göre sayılır; bu sayaçlar hesabınla birlikte saklanmaz.

Reklam ya da izleme çerezi kullanmıyoruz, kişisel veri satmıyoruz.

## 3. Neden ve hangi hukuki sebeple

| Amaç | Veri | Hukuki sebep |
|---|---|---|
| Hesabını, workspace'lerini, dosya depolamayı, görüntüleyiciyi, paylaşımı ve yorumları sunmak | hesap, oturumlar, workspace'ler, dosyalar, paylaşım, yorumlar | seninle yaptığımız sözleşmenin ifası |
| Hizmetin ve dosyaların güvenliği, kötüye kullanımın incelenmesi | oturumlar, aktivite kaydı, güvenlik kaydı, kötüye kullanım sayaçları | güvenli bir hizmet sunmadaki meşru menfaatimiz |
| Hesap e-postaları (e-posta doğrulama, parola sıfırlama, davetler) | ad, e-posta adresi | sözleşmenin ifası |
| Mesajlarına cevap vermek | iletişim formu | talebin / meşru menfaatimiz |
| VizCad'i kimlerin kullandığını anlamak (kayıt sonrası cevaplar) | onboarding cevapları | ürünü geliştirmedeki meşru menfaatimiz |
| Yasal yükümlülükler | gerektiği kadar | hukuki yükümlülük |

## 4. Bize kimler yardım ediyor (veri işleyenler)

- **Cloudflare, Inc.** VizCad'i barındırır: uygulama (Workers), veritabanı (D1), dosya depolama (R2), e-posta gönderimi, bot koruması (Turnstile) ve çerezsiz ziyaretçi istatistikleri (Web Analytics).
- **Google LLC** yalnız Google ile girmeyi seçersen.

Güncel liste [alt işleyenler sayfasında](/tr/legal/subprocessors). Verileri yetkili makamlarla yalnız kanun gerektirdiğinde paylaşırız.

## 5. Yurt dışına aktarım

Veritabanı (Cloudflare D1) ve dosya depolama (Cloudflare R2) Cloudflare'in Doğu Avrupa bölgesi için konum tercihiyle kurulmuştur. Konum tercihi Cloudflare'in en iyi çabasıdır; verinin orada kalacağının garantisi değildir. Cloudflare küresel bir ağ işletir; istekler ve içerdikleri veriler sana en yakın Cloudflare noktasında karşılanır ve ABD dahil başka ülkelerde işlenebilir. Google ile giriş, yine ABD'de, Google tarafından işlenir.

- **AB, AEA ve Birleşik Krallık'tan:** bu aktarımlar, AB Standart Sözleşme Maddelerini (ve Birleşik Krallık ekini) içeren Cloudflare veri işleme ekiyle güvence altındadır.
- **Türkiye'den:** yurt dışına aktarım, KVKK md. 9 uyarınca Kişisel Verileri Koruma Kurulu'nun yayımladığı standart sözleşmeye dayanır. [[KARAR: KVKK standart sözleşmelerinin işletmeci şirketçe (Q9) imzalanması ve 5 iş günü içinde Kurul'a bildirilmesi.]]

## 6. Saklama süreleri

| Veri | Süre |
|---|---|
| Hesap ve workspace'ler | hesabın var olduğu sürece |
| Dosyalar ve kopyaları | sen ya da workspace silene kadar; silinen dosyalar 30 gün çöpte kalır, sonra kaldırılır |
| Aktivite kaydı | 365 gün |
| Güvenlik kaydı (IP adresi, tarayıcı) | 90 gün |
| İletişim mesajları | 365 gün |
| Oturumlar (IP adresi ve tarayıcı bilgisiyle) | çıkış yapınca silinir; çıkış yapılmazsa oturum süresi dolduktan 30 gün sonra silinir |
| Veritabanı kurtarma geçmişi | Cloudflare D1 veritabanının 7 günlük bir zamana dönük kurtarma geçmişini tutar; silinen kayıtlar 7 güne kadar geri getirilebilir, sonra tamamen gider |
| Dosyalar | yedek yok: çöp süresi bitince depodan kaldırılan dosya kalıcı olarak silinir |

## 7. Hakların

Verilerine erişmeyi, ortak bir biçimde kopyasını almayı, düzeltilmesini, silinmesini, işlemenin kısıtlanmasını isteyebilir, meşru menfaate dayanan işlemeye itiraz edebilirsin. Verdiğin her rızayı istediğin zaman geri alabilirsin. {{controller.email}} adresine yaz. En geç 30 gün içinde cevap veririz.

Kişisel Verileri Koruma Kurumu'na (ya da yaşadığın ülkenin veri koruma otoritesine) şikâyette bulunabilirsin.

Hesap silme henüz uygulamada bir düğme değil: bize yaz, hesabını ve kişisel workspace'ini sileriz. Firma workspace'indeki dosyalar o workspace'e aittir ve orada kalır.

## 8. Güvenlik

Bağlantılar şifrelidir (HTTPS). Parolalar yalnız tuzlanmış özet olarak saklanır; Google belirteçleri ve bağlantı parolaları şifreli ya da özet olarak tutulur. Dosya erişimi her istekte denetlenir. Veritabanına ve dosya depolamaya erişim birkaç yöneticiyle sınırlıdır.

## 9. Çocuklar

VizCad yalnız 18 yaşını doldurmuş kişiler içindir; daha küçüklerin verisini bilerek toplamayız. Reşit olmayan birinin hesap açtığını düşünüyorsan {{controller.email}} adresine yaz, hesabı sileriz.

## 10. Değişiklikler

Bu politika değişince yeni sürüm yürürlük tarihiyle burada yayınlanır; önceki sürümler bu sayfada okunabilir kalır.
