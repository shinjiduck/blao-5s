# BLAO SPORT | Báo cáo vi phạm 5S (không cần Supabase)

Website tiếng Việt để báo cáo vi phạm 5S tại xưởng. Người dùng chọn 1 trong 14 khu vực (01–12, 14, Collection, **không có 13**), nhập họ tên, gửi 1–5 ảnh. Trang tổng hợp lọc theo chuyền và ngày giờ Việt Nam.

Máy chủ có thể dùng nhiều loại CSDL và kho ảnh, chọn bằng biến môi trường:

| | Mặc định (không cấu hình gì) | Tùy chọn |
|---|---|---|
| CSDL | **SQLite** tích hợp sẵn trong Node, tệp `data/blao-5s.db` | **PostgreSQL** bất kỳ: điền `DATABASE_URL` |
| Ảnh | **Ổ đĩa** máy chủ, `data/photos/` | **S3 / Cloudflare R2 / Backblaze B2**: điền `S3_*` |

Có thể kết hợp tự do, ví dụ SQLite + ổ đĩa, Postgres + R2 hoặc Postgres + ổ đĩa.

---

## 1. Chạy thử trên máy Windows

Cài **Node.js 22.13 trở lên** (khuyên dùng 24 LTS). Mở PowerShell trong thư mục `app`:

```powershell
copy .env.example .env      # để nguyên là chạy SQLite + ổ đĩa
npm install
npm run setup               # tạo CSDL, kiểm tra 14 khu vực và kho ảnh
npm start                   # mở http://localhost:3000, dừng bằng Ctrl+C
```

Điện thoại cùng mạng Wi-Fi mở `http://<IP-máy-tính>:3000` (xem IP bằng lệnh `ipconfig`). Nếu không vào được, cho phép Node.js qua Windows Firewall.

Sửa giao diện trong `src/` thì chạy `npm run build` rồi khởi động lại. Kiểm thử: `npm test`.

---

## 2. Chọn cách triển khai

### Cách A: Máy tính hoặc mini PC đặt tại xưởng (miễn phí, đơn giản nhất)
Dùng SQLite + ổ đĩa. Máy cần bật liên tục.
1. Chạy như mục 1. Để máy tự chạy khi khởi động, dùng Task Scheduler (*At startup*, chạy `npm start` trong thư mục app) hoặc `npm i -g pm2` rồi `pm2 start server.mjs --name blao5s`.
2. Có link HTTPS dùng ở ngoài xưởng: cài [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) rồi chạy
   `cloudflared tunnel --url http://localhost:3000`. Lệnh này cho một link `https://….trycloudflare.com` tạm thời, đổi mỗi lần chạy. Muốn link cố định cần tên miền riêng và *named tunnel*.
   Khi chạy sau Cloudflare, đặt `TRUST_PROXY=cloudflare` trong `.env` để giới hạn tần suất tính đúng theo IP từng điện thoại.
3. **Sao lưu** thư mục `data/` định kỳ (dừng app hoặc chép khi ít người dùng).

### Cách B: VPS (khoảng 100–150 nghìn đồng/tháng: Vultr, DigitalOcean, Hetzner, nhà cung cấp VN…)
Dùng SQLite + ổ đĩa. Ổn định, dữ liệu nằm trên ổ VPS.
```bash
# Ubuntu: cài Node 24 và Caddy (Caddy tự cấp HTTPS)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash - && sudo apt install -y nodejs caddy
# chép thư mục app lên /opt/blao5s (scp/WinSCP/git), rồi:
cd /opt/blao5s && cp .env.example .env && npm ci --omit=dev && npm run setup
```
Trong `.env` đặt `TRUST_PROXY=1`. Tạo dịch vụ `/etc/systemd/system/blao5s.service`:
```ini
[Service]
WorkingDirectory=/opt/blao5s
ExecStart=/usr/bin/npm start
Restart=always
User=www-data
[Install]
WantedBy=multi-user.target
```
```bash
sudo chown -R www-data /opt/blao5s && sudo systemctl enable --now blao5s
```
`/etc/caddy/Caddyfile` (trỏ tên miền về IP VPS trước):
```
5s.tencongty.vn {
  request_body { max_size 52MB }
  reverse_proxy localhost:3000
}
```
Chạy `sudo systemctl reload caddy`. Mở `https://5s.tencongty.vn`.
Có thể dùng Docker thay cho systemd: `docker build -t blao5s . && docker run -d --restart always -p 3000:3000 -v blao5s-data:/app/data --env-file .env blao5s`.

### Cách C: Dịch vụ đám mây miễn phí (không có ổ đĩa cố định)
Render/Koyeb gói miễn phí **xóa ổ đĩa mỗi lần khởi động lại**, nên phải dùng CSDL và kho ảnh bên ngoài:
1. **CSDL Postgres miễn phí**: tạo dự án ở [Neon](https://neon.com) (hoặc Render Postgres, Aiven…). Chép *connection string* dạng `postgresql://…?sslmode=require`.
2. **Kho ảnh**: Cloudflare → R2 → *Create bucket* `blao-5s` (để **riêng tư**, KHÔNG bật Public access). Vào *Manage API tokens*, tạo token quyền *Object Read & Write* cho bucket đó. Chép Access Key ID, Secret và endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Gói miễn phí có 10 GB.
3. Đưa thư mục `app` lên GitHub (repo riêng tư; `.env` và `data/` đã bị `.gitignore` loại ra).
4. Render → *New Web Service* → chọn repo:
   - Build command: `npm ci --omit=dev && npm run setup`
   - Start command: `npm start`
   - Environment: `DATABASE_URL`, `S3_ENDPOINT`, `S3_BUCKET=blao-5s`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `TRUST_PROXY=1`
   - Health check path: `/api/health`
5. Render cấp sẵn HTTPS. Gói miễn phí sẽ "ngủ" khi không ai dùng, nên lần mở đầu tiên chậm khoảng 30–60 giây.

`npm run setup` tự tạo bảng trên Postgres (tệp `schema-postgres.sql`, chạy lại an toàn). Cũng có thể dán tệp này vào SQL Editor của Neon.

---

## 3. Giới hạn và chống spam (cấu hình trong `.env`)

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `RATE_POST_PER_IP` | 20 | Số lần gửi tối đa mỗi IP trong 10 phút (cả xưởng dùng chung Wi-Fi thì có thể chung 1 IP, khi đó nên tăng lên) |
| `RATE_POST_GLOBAL` | 600 | Tổng số lần gửi toàn hệ thống mỗi giờ |
| `RATE_GET_PER_IP` | 1200 | Số request xem (kể cả ảnh) mỗi IP mỗi phút |
| `DAILY_UPLOAD_MB` | 3000 | Tổng dung lượng ảnh nhận mỗi ngày (theo giờ VN) |
| `MAX_CONCURRENT_UPLOADS` | 6 | Số lượt gửi xử lý cùng lúc, bảo vệ RAM (mỗi lượt tối đa 51 MB) |
| `TRUST_PROXY` | (trống) | `1` khi chạy sau Nginx/Caddy/Render; `cloudflare` khi chạy sau Cloudflare |

Có thêm ô bẫy ẩn chống bot. Các bộ đếm nằm trong bộ nhớ, khởi động lại sẽ đặt lại và chỉ đúng khi chạy **1 tiến trình**.

## 4. API

- `POST /api/reports`: multipart gồm `line`, `person`, `photos` (lặp lại 1–5 lần), `id` (UUID, tùy chọn), header `x-report: 5s`. Trả về 201 với báo cáo mới. Nếu gửi lại cùng `id`, trả 200 với báo cáo cũ, không tạo trùng.
- `GET /api/reports?line=&date=YYYY-MM-DD&limit=20&before=`: mảng `{id,line,person,created,photos}`, mới nhất trước. `created` tính bằng mili giây Unix. Nếu còn trang sau, header `X-Next` chứa giá trị để truyền vào `before`.
- `GET /api/reports?summary=1&date=`: số báo cáo và số ảnh của từng chuyền.
- `GET /api/reports?photo=<uuid>-<n>.<jpeg|png|webp>`: trả về ảnh gốc, không chỉnh sửa.
- `GET /api/health`: kiểm tra máy chủ còn sống.

Lỗi trả về dạng `{"error": "thông báo tiếng Việt"}`. Không có API sửa hay xóa.

## 5. Kiểm thử

`npm test` gồm 10 bài:
- **Chạy thật với SQLite + ổ đĩa** (thư mục tạm): tên tiếng Việt, gửi 3 ảnh, tải lại và đọc đúng nguyên byte ảnh; từ chối chuyền 13, quá 5 ảnh, tệp giả ảnh, tên rỗng hoặc quá 100 ký tự, thiếu header, bot điền ô bẫy, ảnh quá 10 MB; gửi lặp không tạo trùng; lỗi upload ảnh giữa chừng thì dọn ảnh; lỗi ghi CSDL thì dọn ảnh mồ côi; mất kết nối sau khi đã ghi thì vẫn báo thành công; lọc ngày quanh 23:59:59.999 và 00:00 giờ VN; phân trang không trùng, không sót; giới hạn tần suất; giới hạn dung lượng ngày.
- **Mô phỏng**: kho S3/R2 (kiểm tra chữ ký AWS v4 và đường dẫn, không gọi R2 thật).
- **Chưa kiểm thử với PostgreSQL/Neon và R2 thật.** Sau khi triển khai cách C, hãy gửi thử 1 báo cáo có 2 ảnh, mở bằng trình duyệt khác, lọc đúng chuyền/ngày, rồi kiểm tra bảng `blao_reports` trên Neon và 2 tệp trong bucket R2.

## 6. Lưu ý

- Ai có link đều gửi được và xem được ảnh, họ tên, giờ gửi. Tên là tự khai, không phải tài khoản.
- Dữ liệu cũ trên Supabase **không** được tự chuyển sang. Nếu cần chuyển, hãy làm riêng.
- Không đưa `.env` lên Git và không gửi tệp này cho người khác.
