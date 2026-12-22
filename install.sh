#!/data/data/com.termux/files/usr/bin/sh
# Installer untuk Termux. Jalankan dari folder repo: sh install.sh
set -e
cd "$(dirname "$0")"
pkg update -y
pkg install -y nodejs git ffmpeg python tmux termux-api
pip install -U yt-dlp yt-dlp-ejs
npm install
echo ""
echo "Selesai. Jalankan bot: node index.mjs"
echo "Pasang juga aplikasi Termux:API (satu sumber dengan Termux) untuk !status dan !baterai."
