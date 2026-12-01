# Konfigurasi Telegram Admin Bot (BotFather & Whitelist User ID)

> **Keamanan:** Jangan pernah mengirimkan `TELEGRAM_BOT_TOKEN` melalui chat, commit ke Git, atau menyimpannya di luar file `.env` yang terproteksi.

## 1. Membuat Bot Baru di BotFather
1. Buka Telegram dan cari akun resmi **@BotFather**.
2. Kirim perintah `/newbot`.
3. Masukkan nama tampilan bot, misalnya: `HOME DIGITAL Admin Bot`.
4. Masukkan username bot (harus berakhiran `bot`), misalnya: `homedigital_claim_admin_bot`.
5. BotFather akan memberikan **HTTP API Token**. Simpan langsung ke file `.env` pada mesin lokal / VPS (jangan pernah kirim via chat).
6. Kirim `/setprivacy` -> pilih bot Anda -> set **Enabled**, dan kirim `/setjoingroups` -> pilih bot Anda -> set **Disable** (bot admin hanya boleh digunakan di private chat).

## 2. Mendapatkan Numeric Telegram User ID (Bukan `@username`)
Sistem **tidak pernah mempercayai `@username`** karena username dapat diubah. Anda wajib menggunakan **Numeric Telegram User ID**:
1. Buka Telegram dan cari **@userinfobot** (atau **@RawDataBot**).
2. Kirim `/start`.
3. Catat nilai angka `Id` (contoh format: `1234567890`).

## 3. Mengisi `.env`
Buka file `.env` di root project Anda dan isi:
```env
TELEGRAM_BOT_ENABLED=true
TELEGRAM_BOT_TOKEN=<paste-token-dari-botfather-di-sini>
TELEGRAM_ADMIN_WHITELIST=<numeric-telegram-user-id-anda>
TELEGRAM_ALERT_CHAT_ID=<numeric-telegram-user-id-anda>
```

## 4. Mendaftarkan Whitelist ke Database
- Jalankan `npm run db:seed` (otomatis mendaftarkan ID pertama dari `TELEGRAM_ADMIN_WHITELIST` ke akun Super Admin), **atau**
- Login ke Dashboard Website (`/admin`) -> buka menu **Administrator Management** -> isi form **Whitelist Telegram Admin (Numeric ID)**.

## 5. Menjalankan & Menguji Bot
1. Kirim `/start` ke bot Anda melalui **private chat** terlebih dahulu (agar Telegram mengizinkan bot mengirim notifikasi).
2. Jalankan `npm run dev:bot` (lokal) atau `docker compose up -d telegram-bot` (staging/VPS).
3. Menu inline keyboard dengan 11 fitur admin akan muncul.
