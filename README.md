# UkurPresisi — Aplikasi Pengukur Benda Kamera Otomatis

Aplikasi web mobile-first (**PWA**) yang dapat mengukur benda secara **otomatis** melalui kamera HP dengan **koreksi perspektif (Homography)** sehingga hasil sesuai ukuran nyata (`mm`, `cm`, atau `inci`).

## Fitur Utama (3 Mode Pengukuran)
1. **Mode AR Langsung (Tanpa Alat Bantu — WebXR ARCore)**: Otomatis muncul di Chrome Android yang mendukung ARCore. Arahkan kamera ke dinding/gypsum/lantai lalu tandai titik untuk langsung mendapat **panjang (cm/m)** dan **luas (m²)** tanpa kartu acuan.
2. **Mode Tanpa Kartu (FOV Kamera + Jarak)**: Mode default yang langsung mengukur tanpa menempel kartu apa pun. Cukup atur perkiraan jarak HP ke bidang benda/gypsum (20–500 cm) lalu jepret.
3. **Mode Presisi Kartu (e-KTP / A4)**: Untuk akurasi paling tinggi (±0.3 – 1.0 mm) menggunakan **koreksi perspektif (Homography 3×3)**.

Fitur tambahan:
- **Deteksi & Ukur Otomatis**: Mendeteksi benda pada bidang ukur secara otomatis dan menghitung **Panjang × Lebar**, **Diameter** (untuk benda bulat seperti koin), dan **Luas**.
- **Mode Penggaris Manual + Kaca Pembesar (Loupe)**: Seret titik dengan kaca pembesar untuk akurasi sub-piksel pada sudut tertentu.
- **Indikator Waterpass / Level HP**: Membantu menjaga posisi HP datar sejajar saat memotret.
- **Ekspor & Riwayat**: Simpan hasil ke riwayat lokal, unduh gambar beranotasi (**PNG**), atau ekspor data ke **CSV**.
- **Bisa Offline**: Sudah mendukung Service Worker & manifest PWA (dapat dipasang ke layar utama HP).
- **Foto Contoh Bawaan**: Tekan tombol **Contoh** untuk langsung menguji akurasi tanpa perlu kamera.

## Cara Menjalankan
Karena browser HP mewajibkan **HTTPS** (atau `localhost`) untuk mengaktifkan kamera belakang, Anda dapat menjalankannya dengan salah satu cara berikut:

### 1. Uji di Komputer / Laptop
Jalankan server lokal sederhana di folder proyek:
```powershell
npx serve .
```
atau dengan Python:
```powershell
python -m http.server 8080
```
Lalu buka `http://localhost:8080` di browser.

### 2. Buka di HP (Kamera Aktif Penuh)
Upload seluruh file folder ini ke hosting HTTPS gratis seperti **GitHub Pages**, **Netlify**, atau **Vercel**, lalu buka link-nya dari Chrome (Android) atau Safari (iOS). Anda juga bisa menekan **"Tambahkan ke Layar Utama"** agar tampil seperti aplikasi native.

## Tips Agar Presisi Maksimal (±0.3 – 1.0 mm)
1. Letakkan kartu acuan (mis. **e-KTP / ATM**) satu bidang datar di samping benda.
2. Gunakan latar belakang kontras dan polos agar deteksi otomatis bersih.
3. Foto dari atas hingga indikator level di kamera berwarna **hijau**.
4. Gunakan kaca pembesar (**loupe**) saat merapikan 4 sudut kartu acuan.
