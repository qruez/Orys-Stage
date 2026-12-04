# Orys Stage

[English](README.md)

Orys Stage, Windows masaüstünü Spotify'da çalan şarkının sahnesine çevirir. Bir "şimdi çalıyor"
kartı kapağı ve kontrolleri gösterir, sözler müzikle birlikte kelime kelime belirir, canlı 3D
sahneler ritme göre hareket eder.

## Özellikler

- **Kelime kelime senkron sözler.** Ağır kelimeler vurgu alır, renk kelimeleri kendi renginde
  görünür, bazı kelimelerin kendi anı vardır (ateşle ilgili bir kelime söylendiği süre boyunca
  tutuşur, "lay low" çöküp bekler).
- **Çalan şarkı kartı.** Masaüstünde açılıp bir oynatıcıya dönüşen cam bir kart: oynat/duraklat,
  sonraki, önceki, sarma ve ses.
- **Sahneler.** Ritme tepki veren 3D figürlü, sisli ve ışıklı katmanlı canlı sahneler.
- **Saat ve takma ad widget'ları**, ve her widget'ı istediğin yere koyduğun bir düzenleyici.
- **Hafif.** Masaüstünü bir pencere kapattığında ya da tam ekran oyun açıldığında kendini durdurur.

## Gereksinimler

- Windows 11 (Windows 10'da çalışabilir ama denenmedi).
- Spotify masaüstü uygulaması. Orys Stage çalan şarkıyı Windows'un medya kontrollerinden okur;
  Spotify hesabına ihtiyaç duymaz.
- Microsoft Edge WebView2 Runtime (Windows 11'de zaten var).

## Kurulum

[Releases](https://github.com/qruez/orys-stage/releases) sayfasından
`Orys.Stage_x.y.z_x64-setup.exe` dosyasını indirip çalıştır.

Kurulum dosyası kod imzalı değil, bu yüzden Windows SmartScreen "Windows bilgisayarınızı korudu"
uyarısı gösterebilir. **Ek bilgi**'ye, sonra **Yine de çalıştır**'a tıkla. İstemezsen kendin derle
(aşağıda).

## Kaynaktan derleme

[Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) (stable, MSVC) ve Visual Studio C++
derleme araçları gerekir.

```powershell
npm install
npm run tauri dev      # canlı yenilemeyle çalıştır
npm run tauri build    # kurulum dosyası src-tauri/target/release/bundle/nsis içinde
```

Testler:

```powershell
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

`cargo`'yu Git Bash'ten değil PowerShell'den çalıştır: Git Bash'in `link` komutu MSVC
bağlayıcısını gölgeliyor.

## Kişisel proje

Orys Stage kendi masaüstüm için yaptığım bir hobi projesi ve olduğu gibi paylaşılıyor. Destek ya
da güncelleme takvimi yok. Issue ve pull request'ler açık ama yanıt gecikebilir.

## Yasal

- **Spotify ile bağlantılı değil.** Orys Stage, Spotify AB ile bağlantılı değildir, onun
  tarafından onaylanmamış ya da desteklenmemiştir. Spotify, Spotify AB'nin ticari markasıdır.
- **Şarkı sözleri.** Sözler uygulama çalışırken [LRCLIB](https://lrclib.net)'den çekilir ve bu
  repoda saklanmaz. Sözlerin hakları sahiplerine aittir.
- **Lisans.** Kaynak kod [GNU Genel Kamu Lisansı v3.0 veya sonrası](LICENSE) ile lisanslıdır,
  GSAP kütüphanesi için ek bir izinle. Sahne medyası [CC BY-SA 4.0](LICENSE-ASSETS) ile
  lisanslıdır. Orys logosu yeniden kullanım için lisanslanmamıştır. Neyin hangi lisansla
  korunduğu, isim kuralları ve üçüncü taraf lisansları için [NOTICE.md](NOTICE.md) dosyasına bak.
  Hukuki olarak geçerli olan metinler İngilizce lisans dosyalarıdır.
