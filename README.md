# TOEIC Master

Web học từ vựng TOEIC bằng lặp lại ngắt quãng (SRS). Chạy trên Cloudflare Workers + D1 (gói free).

- `src/` — API (Hono): đăng nhập, tiến độ, thống kê, thuật toán SRS (`srs.js`)
- `public/` — giao diện (HTML/JS thuần) + `vocab.json` (sinh tự động)
- `data/vocab.txt` — nguồn từ vựng. **Chỉ thêm vào cuối file**, rồi chạy `npm run build:vocab`
- `migrations/` — schema D1

## Lệnh
```
npm install
npm run db:local     # tạo DB local (chạy 1 lần)
npm run dev          # http://localhost:8787
npm run build:vocab  # data/vocab.txt -> public/vocab.json
npm run db:remote    # áp migration lên D1 thật
npm run deploy
```
