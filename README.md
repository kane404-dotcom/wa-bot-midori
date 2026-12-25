# wa-bot-midori

Bot WhatsApp ringan yang jalan di **Termux** (Android), dibuat dengan [Baileys](https://github.com/WhiskeySockets/Baileys).

## Fitur

| Perintah | Siapa | Fungsi |
|---|---|---|
| `ping` | semua | Tes bot hidup |
| `!menu` | semua | Tampilkan menu |
| `!waktu` | semua | Jam dan tanggal (WIB) |
| `!dl <link>` | semua | Download video YouTube atau TikTok (TikTok tanpa watermark) |
| `!s` | semua | Gambar atau video jadi stiker (caption `!s`, atau reply medianya) |
| `!ssound` | semua | custom suara stiker (caption `!sssound`, atau reply medianya) |
| `!adminM` | admin | Panel admin |
| `!status` | admin | Status perangkat (baterai, WiFi, RAM, storage) |
| `!baterai` | admin | Detail baterai |
| `!ip` | admin | IP lokal HP |
| `!restart` | pemilik | Restart bot |
| `$ perintah` | pemilik | Jalankan perintah terminal |

Hasil perintah admin dikirim ke chat pribadi, bukan ke grup.

## Persyaratan

- Android dengan [Termux](https://github.com/termux/termux-app) (dari F-Droid atau GitHub, **bukan** Play Store)
- Aplikasi Termux:API dari sumber yang sama dengan Termux (untuk `!status`, `!baterai`, `!ip`)
- Satu akun WhatsApp untuk ditautkan ke bot

## Instalasi

```bash
pkg install git -y
git clone https://github.com/kane404-dotcom/wa-bot-midori.git
cd wa-bot-midori
sh install.sh
```

## Menautkan akun WhatsApp

```bash
node index.mjs                              # tampil QR, scan lewat WhatsApp > Perangkat tertaut
PAIR_NUMBER=628xxxxxxxxxx node index.mjs    # atau kode pairing (nomor tanpa +)
```

Kode pairing: WhatsApp > Perangkat tertaut > Tautkan perangkat > **Tautkan dengan nomor telepon saja**. Login tersimpan di folder `session/`, jadi tidak perlu scan ulang tiap restart.

## Pemilik dan admin

- **Pemilik** = akun WhatsApp yang tertaut ke bot (pesan yang kamu ketik dari akun itu).
- Kalau bot dipasang di **nomor terpisah**, buka `index.mjs`, lalu ganti `ISI_ID_KAMU@lid` di daftar `ADMINS` dengan ID WhatsApp kamu. Entri pertama itu pemilik utama.
- **Admin tambahan**: `sh tambah-admin.sh 1234567890@lid`, lalu restart bot.
- Cara tahu ID seseorang: minta dia kirim `!status` ke bot. Bot menolaknya dan mencatat `Ditolak (bukan admin): <ID>` di log.

## Menjalankan di latar belakang

```bash
tmux new -s bot 'cd ~/wa-bot-midori && while true; do node index.mjs; sleep 3; done'
```

Lepas dengan `Ctrl+B` lalu `D`, kembali dengan `tmux attach -t bot`. Loop itu juga yang menyalakan bot lagi setelah `!restart`.

Otomatis nyala saat HP hidup (pasang aplikasi Termux:Boot, buka sekali):

```bash
mkdir -p ~/.termux/boot
cat > ~/.termux/boot/start-bot.sh << 'EOF'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
sleep 15
tmux has-session -t bot 2>/dev/null || tmux new-session -d -s bot 'cd ~/bot-wa-midori && while true; do node index.mjs; sleep 3; done'
EOF
chmod +x ~/.termux/boot/start-bot.sh
```

## Memperbarui

```bash
cd ~/bot-wa-midori && git pull origin main && npm install && node index.mjs
                                or use 
cd ~/bot-wa-midori && git pull origin main && npm install && node index.mjs
```

## Catatan penting

- Baileys **bukan jalur resmi** WhatsApp. Ada risiko akun dibatasi atau diblokir. Coba pakai nomor cadangan dan jangan untuk spam.
- Folder `session/` setara kunci akun WhatsApp kamu. Jangan di-commit atau dibagikan.
- Mengunduh video bisa melanggar ketentuan platform atau hak cipta pemiliknya. Gunakan untuk keperluan pribadi dan konten yang boleh kamu simpan.
- Perintah terminal `$` memberi akses shell penuh ke Termux, hanya untuk pemilik. Hapus bagian itu dari kode kalau tidak mau.

## Masalah umum

| Gejala | Solusi |
|---|---|
| `!status` atau `!baterai` gagal | Pasang aplikasi Termux:API, buka sekali, set baterai Tanpa batasan |
| `!dl` gagal | `pip install -U yt-dlp yt-dlp-ejs` |
| `ENOTFOUND web.whatsapp.com` | Internet atau DNS HP bermasalah, nyambung sendiri setelah pulih |
| `Logged out` di log | Hapus folder `session`, lalu tautkan ulang |

## License

Copyright (c) 2026 kane404-dotcom. All Rights Reserved.

This software is **free to use for the public**, including for personal and internal commercial operations, provided that proper credit is given to the original author (`kane404-dotcom`).

However, you **must obtain prior written permission** from the copyright holder (`kane404-dotcom`) before doing any of the following:
1. **Modifying**, altering, or creating derivative works from the source code.
2. **Creating public forks**, redistributing, or republishing this code.
3. **Selling** or reselling the source code or any modified version of this bot to third parties.

