# UPA Kontraktor — Daily Inspector Recap

Aplikasi manajemen proyek konstruksi (laporan harian, absensi & gaji, kas OP, hutang, inventaris, RAB, PDF A4).

**Database utama: Google Spreadsheet "UPA co DATABASE".** Foto lapangan disimpan di Google Drive.

```
apps-script/   Backend Google Apps Script (Code.gs + appsscript.json)
web/           Aplikasi web / PWA (dihosting GitHub Pages) — juga dipakai Apps Script
android/       Proyek Android (Trusted Web Activity) -> APK dibangun GitHub Actions
.github/       Workflow: deploy web, deploy Apps Script, build APK
scripts/       make_icons.py (ikon dari LOGO.jpg)
00 Mentahan/   Bahan asli — TIDAK ikut di-push (lihat .gitignore)
```

## Arsitektur

```
 Android (APK/TWA) ──┐
 iPhone (Home Screen)┼──► GitHub Pages: web/index.html ──POST JSON──► Apps Script Web App ──► Spreadsheet (12 sheet)
 Browser / Laptop ───┘                                                  (Code.gs)          └► Google Drive (foto)
 URL Apps Script langsung ──► index.html di Apps Script ──google.script.run──┘
```

Satu `index.html`, tiga mode otomatis:
| Mode | Kapan | Data |
|---|---|---|
| `gas` | dibuka dari URL `script.google.com/.../exec` | Spreadsheet via `google.script.run` |
| `remote` | dibuka dari GitHub Pages / APK / iOS setelah **aktivasi perangkat** | Spreadsheet via `fetch` POST |
| `local` | dipilih "Coba mode demo" di layar aktivasi | browser saja (login `DEMO` / `demo`) |

### Aktivasi perangkat (wajib sekali per HP/laptop)
URL server **tidak** ditanam di situs publik. Saat aplikasi pertama dibuka (atau setelah diinstal ke layar utama),
muncul layar **Aktivasi Perangkat** yang meminta **Kode Aktivasi** (`UPA1.…` = URL server + kunci akses).
Setiap permintaan ke server — termasuk login — ditolak bila kunci akses salah.

- Ambil kode: jalankan `tampilkanKodeAktivasi()` di editor Apps Script (lihat Execution log), atau
  login sebagai Direktur/Admin → **Master** → **Aktivasi Perangkat Baru → Salin Kode Aktivasi**.
- Ganti kode (HP hilang / kode bocor): Direktur → **Ganti Kode**, atau `gantiKodeAktivasi()` di editor.
  Semua perangkat lain otomatis kembali ke layar aktivasi.
- **iPhone:** aplikasi di Layar Utama punya penyimpanan terpisah dari Safari, jadi aktivasi dilakukan
  **setelah** ikon ditambahkan, dari dalam aplikasi itu.
- Kunci disimpan di Script Properties (bukan di kode/repo). Kode aktivasi adalah kunci bersama:
  bagikan lewat chat pribadi, jangan di grup.

## 1. Siapkan backend (sekali)

1. Buka Spreadsheet **UPA co DATABASE** → **Ekstensi → Apps Script**
   (atau buat proyek baru di script.google.com — Code.gs memakai `openById`, jadi tidak wajib terikat).
2. Salin isi `apps-script/Code.gs` ke file `Code.gs`.
3. Buat file HTML bernama **`index`**, isi dengan `web/index.html`.
4. Project Settings → centang *Show "appsscript.json"* → ganti isinya dengan `apps-script/appsscript.json`.
5. Pilih fungsi **`setupDatabase`** → **Run** → izinkan akses (Spreadsheet & Drive).
   Buka **Execution log**: di sana tercetak **password awal** akun `UPAKONTRAKTOR` (Direktur) dan `ADMINUPA` (Admin).
   Catat, lalu ganti dari menu *Ganti Password* di aplikasi.
6. **Deploy → New deployment → Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   Salin **Web app URL** (berakhiran `/exec`) dan **Deployment ID**.
7. Jalankan fungsi **`tampilkanKodeAktivasi`** → salin **KODE AKTIVASI** dari Execution log
   (jika URL tidak tercetak, gunakan kunci akses + URL `/exec` secara manual di layar aktivasi).

Setiap mengubah Code.gs secara manual: **Deploy → Manage deployments → Edit (pensil) → Version: New version**
supaya URL tetap sama.

## 2. Deploy lewat GitHub

1. Buat repository (mis. `upa-kontraktor`), push folder ini (folder `00 Mentahan` otomatis diabaikan).
2. **Settings → Pages → Source: GitHub Actions.**
3. **Settings → Secrets and variables → Actions → Variables**, isi:
   | Nama | Isi |
   |---|---|
   | `APPS_SCRIPT_URL` | **Sengaja dikosongkan** — URL dimasukkan lewat Kode Aktivasi agar tidak terbuka di situs publik |
   | `APPS_SCRIPT_ID` | Script ID (Project Settings Apps Script) — untuk deploy otomatis |
   | `APPS_SCRIPT_DEPLOYMENT_ID` | Deployment ID web app — untuk deploy otomatis |
   | `TWA_URL` | (opsional) URL aplikasi bila bukan `https://<akun>.github.io/<repo>/` |
   | `ANDROID_CERT_SHA256` | (opsional) sidik jari kunci APK, lihat bagian Android |
4. Push ke `main` → workflow **Deploy Web** menerbitkan aplikasi di `https://<akun>.github.io/<repo>/`.

### Deploy Apps Script otomatis (opsional)
Agar setiap push juga memperbarui Code.gs di Google:
```powershell
npm install -g @google/clasp@2.4.2
```
```powershell
clasp login
```
Aktifkan Apps Script API di https://script.google.com/home/usersettings, lalu salin isi
`%USERPROFILE%\.clasprc.json` ke **Secret** `CLASPRC_JSON`. Workflow **Deploy Apps Script** akan
`clasp push` + memperbarui deployment yang sama (URL tidak berubah). Tanpa secret ini, workflow dilewati.

## 3. Android

**Cara tercepat (tanpa APK):** buka URL GitHub Pages di Chrome Android → menu ⋮ → **Instal aplikasi / Tambahkan ke layar utama**.

**APK:** Actions → **Build Android APK** → *Run workflow* → unduh artifact `upa-kontraktor-android`.
Push tag `v1.0.0` untuk melampirkan APK ke GitHub Release.

- Tanpa keystore: menghasilkan APK **debug** (bisa dipasang, tetapi kuncinya berubah tiap build → update harus uninstall dulu).
- Dengan keystore tetap (disarankan), buat sekali:
  ```powershell
  keytool -genkeypair -v -keystore upa-release.jks -alias upa -keyalg RSA -keysize 2048 -validity 10000
  ```
  ```powershell
  [Convert]::ToBase64String([IO.File]::ReadAllBytes("upa-release.jks")) | Set-Clipboard
  ```
  Simpan sebagai Secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
  **Simpan file .jks di tempat aman — hilang = tidak bisa update aplikasi.**

**Bilah alamat di atas APK:** TWA menyembunyikan bilah URL hanya bila `/.well-known/assetlinks.json` ada di **akar domain**.
Situs proyek `akun.github.io/repo/` tidak bisa menaruh file di akar domain, jadi APK tetap jalan normal tetapi dengan bilah URL tipis.
Untuk menghilangkannya: pakai repo `<akun>.github.io` atau domain sendiri, lalu isi variable `ANDROID_CERT_SHA256`
(tercetak di ringkasan workflow build rilis).

## 4. iPhone / iPad (tanpa install)

Buka URL GitHub Pages di **Safari** → tombol **Bagikan** → **Tambah ke Layar Utama**.
Aplikasi tampil layar penuh dengan ikon UPA. Aplikasi menampilkan petunjuk ini otomatis untuk pengguna iOS.

## Struktur database (sheet)

| Sheet | Kolom utama |
|---|---|
| Proyek | ID_Proyek, Nama_Proyek, Lokasi, Tanggal_Mulai, Folder_ID |
| Users | ID_User, Username, Password, Nama_Lengkap, Role (DIREKTUR/ADMIN/PENGAWAS), ID_Proyek |
| Pekerja | ID_Pekerja, ID_Proyek, Nama_Pekerja, Kategori, Upah_Harian, Tarif_Lembur |
| Jurnal | ID_Jurnal, ID_Proyek, Tanggal, No_Laporan, Pengawas, Cuaca_*, Uraian_Pekerjaan, Material_Masuk (JSON) |
| Absensi | ID_Absensi, ID_Proyek, Tanggal, Nama_Pekerja, Hadir, Jam_Lembur, Pinjaman_Rabu, Total_Upah, … |
| Operasional | ID_OP, ID_Proyek, Tanggal, Jenis (MASUK/KELUAR), Sumber (HARIAN/MANUAL), Nominal, … |
| Transaksi | ID_Transaksi, ID_Proyek, Tanggal, Kategori, Uraian, Jumlah |
| Hutang | ID_Hutang, ID_Proyek, Tanggal, Nama_Pekerja, Jenis, Nominal |
| Foto | ID_Foto, ID_Proyek, Tanggal, Caption, File_ID, Url (file di Drive: `<ID> - <Nama Proyek>/Foto Lapangan`) |
| Inventaris | ID_Inventaris, ID_Proyek, Jenis, Kode, Nama_Barang, Total, Baik, Rusak, … |
| RAB | ID_Proyek, No, Uraian, Volume, Satuan, Harga_Satuan, Jumlah |
| Config | Key, Value (meta RAB, versi) |

Tanggal disimpan sebagai teks `yyyy-MM-dd`. Data boleh diedit langsung di Spreadsheet (jangan ubah nama kolom baris 1).

## Keamanan — perlu diketahui

- Lapis 1: kunci akses perangkat (Kode Aktivasi) wajib untuk semua permintaan, termasuk login.
- Lapis 2: login memakai token bertanda tangan (HMAC) yang dicek server pada setiap permintaan; Pengawas hanya bisa membaca/menulis proyeknya sendiri.
- Ganti password membatalkan semua sesi lama akun itu. `resetAllSessions()` memaksa semua orang login ulang.
- 5× salah password → akun dikunci 10 menit.
- **Password disimpan apa adanya (plain text) di sheet Users**, karena UI Master Akun menampilkan password pengawas ke Direktur/Admin. Jangan bagikan Spreadsheet ke orang lain.
- Foto dibagikan "siapa pun yang punya link" agar bisa tampil di aplikasi. Matikan dengan `SHARE_PHOTOS_BY_LINK: false` (foto tidak akan tampil di aplikasi GitHub Pages).
