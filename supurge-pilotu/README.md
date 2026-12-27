# Süpürge Pilotu

Roborock robot süpürgeni bilgisayardan, evinin 3D görüntüsünde oyun gibi sürersin. Ekranda nereye
sürersen gerçek robot da oraya gider.

![Sürüş ekranı](docs/surus.webp)

Evin 3D görüntüsü, robotun kendi çıkardığı haritadan kurulur: duvarlar, odalar, oda adları, yasak
bölgeler ve şarj istasyonu oradan gelir. Koltuk, yatak, masa gibi eşyaları menüdeki **Eşya
yerleştir** ile sen koyarsın.

> **Gerçek robotta henüz denenmedi.** Program, robotun davranışını taklit eden bir benzetimle
> baştan sona test edildi. Robota giden komutlar Roborock uygulamasındaki uzaktan kumandanın
> kullandıklarıyla aynıdır, ama ilk sürüşü robotu görerek ve yavaş viteste yap.

## Gerekenler

- Roborock S8 (Roborock uygulamasının desteklediği başka modeller de çalışabilir)
- Robotun **Roborock** uygulamasına ekli ve evin haritasının çıkarılmış olması (Mi Home'a ekliyse
  Roborock uygulamasına taşıman gerekir)
- Robotla aynı ev ağında bir Windows ya da Mac bilgisayar
- İnternet: giriş yapmak ve haritayı almak için gerekli, sürüş komutları ev ağından gider

## Kurulum

Önce projeyi indir: GitHub sayfasında yeşil **Code** düğmesi, sonra **Download ZIP**. ZIP'i bir
klasöre çıkar ve içindeki `supurge-pilotu` klasörünü aç.

**Windows:** `baslat.bat` dosyasına çift tıkla. "Windows bilgisayarınızı korudu" derse *Ek bilgi*,
sonra *Yine de çalıştır*. Bilgisayarda Python yoksa program kurmayı önerir.

**Mac:** Önce [python.org](https://www.python.org/downloads/) adresinden Python'u kur. Sonra
Terminal'i aç, `bash` yazıp bir boşluk bırak, `baslat.command` dosyasını pencereye sürükle ve
Enter'a bas. "Yerel ağdaki aygıtları bulma" izni sorulursa izin ver.

İlk açılış gereken paketleri kurduğu için bir iki dakika sürebilir. Sonrakiler birkaç saniyedir.

## İlk bağlantı

1. Açılan ekranda **Robotuma bağlan**'a bas.
2. Roborock uygulamasında kullandığın e-postayı yaz. Sana tek kullanımlık bir kod gelir; şifren
   istenmez.
3. Kodu gir. Birkaç saniye içinde evin 3D olarak açılır.
4. **Direksiyona geç** ve sür.

Robot istasyondaysa önce hangi yöne süreceğin ekranda yazar.

## Sürüş

| Ne yapar | Klavye | Dokunmatik ekran | Oyun kolu |
| --- | --- | --- | --- |
| Sür | W A S D ya da ok tuşları | Kumanda kolu | Sol çubuk |
| **Dur** | **Boşluk** | **DUR** | A ya da B |
| Vites | Q ve E | Yavaş, Normal, Hızlı | |
| Görünüm | 1 Takip, 2 Göz, 3 Üstten | Sağ üstteki düğmeler | |

- Yerde bir noktaya tıklayıp **Buraya git** dersen robot kendi yolunu bulup gider.
- Ekrandaki robot komutuna anında uyar. Yerdeki halka, robotun en son bildirdiği gerçek yeridir;
  ekrandaki robot da kendini sürekli ona göre düzeltir.
- Menüden robotu istasyona gönderebilir, ses çıkartıp bulabilir, motor sesini açabilirsin.

![Üstten görünüm](docs/ustten.webp)

## Güvenlik

- Robotu görebildiğin yerde sür. Merdivenden ve basamaklardan uzak dur; elle sürerken düşme
  sensörüne güvenme.
- Tuşu bırakınca robot durur. Program kapanır ya da bağlantı koparsa son komutun süresi dolar ve
  robot en geç bir saniyede kendiliğinden durur.
- Beş dakika sürmezsen direksiyon kendiliğinden bırakılır.
- Robotun üzerindeki düğmeler her zaman çalışır.

## Bilgilerin nerede duruyor?

- Program yalnızca bu bilgisayardan açılabilen bir adreste (`127.0.0.1`) çalışır; ev ağındaki
  başka cihazlar ona bağlanamaz.
- Oturum bilgin kullanıcı klasöründeki `.supurge-pilotu` içinde durur ve yalnızca Roborock'un kendi
  sunucularına gönderilir. Açılış ekranında ya da menüde **Hesabı değiştir** dersen silinir ve başka
  bir hesapla bağlanabilirsin.
- Programı tamamen kaldırmak için `.supurge-pilotu` klasörünü ve indirdiğin klasörü silmen yeterli.

## Sorun çıkarsa

| Belirti | Çözüm |
| --- | --- |
| Kod gelmiyor | Gereksiz klasörüne bak. E-posta, Roborock uygulamasındakiyle aynı olmalı. |
| Yanlış hesapla bağlandım | Açılış ekranında **Hesabı değiştir**'e bas, öteki e-postayı yaz. |
| "Robotta kayıtlı harita yok" | Roborock uygulamasından evin haritasını çıkar, sonra yeniden dene. |
| "Robot yanıt vermiyor" | Robot açık, şarjlı ve Wi-Fi'a bağlı mı, bak. |
| Sol üstte "İnternet" yazıyor | Bilgisayar robotla aynı ağda değil. Sürüş yine çalışır ama gecikir. |
| Robot ters yöne dönüyor | Menüden **Direksiyonu ters çevir**'i aç. |
| Ekrandaki robot gerçeğinden kaydı | Bir süre bekle, robot yerini bildirince düzelir. |

Başka bir durumda `.supurge-pilotu` klasöründeki `gunluk.txt` ne olduğunu yazar; içinde e-posta ya
da şifre yoktur.

## Geliştirenler için

Tarayıcıdaki oyun (`web/`, derleme adımı yok, Three.js) yerel bir Python sunucusuyla (`pilot/`,
aiohttp) WebSocket üzerinden konuşur. Sunucu robota
[python-roborock](https://github.com/Python-roborock/python-roborock) ile bağlanır.

| Dosya | Görevi |
| --- | --- |
| `pilot/driver.py` | Direksiyon, güvenlik zamanlayıcıları, konum ve harita sorguları |
| `pilot/session.py` | Giriş, robot seçimi, bağlantının durumu |
| `pilot/mapdata.py` | Robotun harita dosyasını çözer |
| `pilot/server.py` | Sayfayı sunar, tarayıcıyla mesajlaşır |
| `web/connect.html` | Giriş ve robot seçme pencereleri; sayfaya sunucu ekler, sayfa tek başına yalnızca örnek evi açar |
| `web/js/geometry.js`, `house.js` | Haritayı odalara, duvarlara ve 3D eve çevirir |
| `web/js/motion.js` | Komuta anında uyan, robotun bildirdiği yere göre düzelen konum tahmini |
| `web/js/virtual.js`, `demo-home.js` | Robotsuz denemek için sanal robot ve örnek ev |

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest          # sahte S8 ile: giriş, sürüş, durma, kopan bağlantı...
npm test                            # harita çizimi, konum tahmini, sanal robot (Node 22)
.venv/bin/python -m tests.play      # programın tamamını robotsuz aç (kod: 123456)
```

Üçüncü taraf dosyalar: [Three.js](https://threejs.org) (MIT) ve
[Barlow](https://github.com/jpt/barlow) yazı tipi (OFL), lisansları `web/vendor/` içinde.
