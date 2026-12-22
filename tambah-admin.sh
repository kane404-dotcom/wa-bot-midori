#!/data/data/com.termux/files/usr/bin/sh
# Pemakaian: sh tambah-admin.sh 1234567890@lid
case "$1" in
  ""|*[!0-9a-z.@]*) echo "Format ID salah. Contoh: 1234567890@lid"; exit 1;;
esac
cd "$(dirname "$0")" || exit 1
if grep -q "\"$1\"" index.mjs; then echo "ID sudah terdaftar"; exit 0; fi
cp index.mjs index.mjs.sebelum-admin
sed -i "/^const ADMINS = \[/,/^\];/ s|^\];|  \"$1\",\n];|" index.mjs
if node --check index.mjs; then
  echo "OK: $1 ditambahkan sebagai admin. Restart bot biar aktif."
else
  cp index.mjs.sebelum-admin index.mjs
  echo "Gagal, file dikembalikan"
fi
