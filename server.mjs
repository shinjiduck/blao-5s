import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {LINES} from './lines.mjs'
import {PHOTO_KEY} from './store/files.mjs'

const MiB = 1024 * 1024
const MAX_PHOTO = 10 * MiB
const MAX_BODY = 51 * MiB
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const VN = 7 * 3600 * 1000 // Asia/Ho_Chi_Minh luôn là UTC+7, không đổi giờ mùa hè

// Ngày Việt Nam "YYYY-MM-DD" -> [00:00 VN, 00:00 VN hôm sau) theo mili giây Unix
export function vnDay(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const start = Date.parse(date + 'T00:00:00Z') - VN
  if (Number.isNaN(start) || new Date(start + VN).toISOString().slice(0, 10) !== date) return null
  return {from: start, to: start + 86400000}
}

function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return ''
}

// Bộ đếm cửa sổ cố định trong bộ nhớ. Đủ cho 1 tiến trình; khởi động lại sẽ đặt lại.
function limiter(max, windowMs, now) {
  const hits = new Map()
  setInterval(() => { const t = now(); for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k) }, 60000).unref()
  return key => {
    const t = now()
    let h = hits.get(key)
    if (!h || t - h.start >= windowMs) hits.set(key, h = {start: t, count: 0})
    if (h.count >= max) return Math.ceil((h.start + windowMs - t) / 1000)
    h.count++
    return 0
  }
}

const int = (v, d) => (v === undefined || v === '' ? d : Number(v))

export function createApp({db, files, env = process.env, now = Date.now, log = console}) {
  const cfg = {
    postPerIp: int(env.RATE_POST_PER_IP, 20),          // số lần gửi / IP / 10 phút
    postGlobal: int(env.RATE_POST_GLOBAL, 600),        // số lần gửi toàn hệ thống / giờ
    getPerIp: int(env.RATE_GET_PER_IP, 1200),          // số request xem / IP / phút (gồm ảnh)
    dailyBytes: int(env.DAILY_UPLOAD_MB, 3000) * MiB,  // tổng dung lượng ảnh nhận / ngày VN
    concurrent: int(env.MAX_CONCURRENT_UPLOADS, 6),    // số lượt gửi xử lý cùng lúc (bảo vệ RAM)
    trustProxy: env.TRUST_PROXY || '',
  }
  const postIp = limiter(cfg.postPerIp, 10 * 60000, now)
  const postAll = limiter(cfg.postGlobal, 3600000, now)
  const getIp = limiter(cfg.getPerIp, 60000, now)
  let active = 0, usedDay = '', usedBytes = 0
  const dist = new URL('./dist/', import.meta.url)

  const clientIp = req => {
    if (cfg.trustProxy === 'cloudflare' && req.headers['cf-connecting-ip']) return String(req.headers['cf-connecting-ip'])
    if (cfg.trustProxy === '1' && req.headers['x-forwarded-for'])
      return String(req.headers['x-forwarded-for']).split(',').pop().trim() // IP do proxy tin cậy gắn vào cuối
    return req.socket.remoteAddress || '?'
  }

  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const send = (code, data, headers = {}) => {
      if (res.headersSent) return res.end()
      res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers})
      res.end(JSON.stringify(data))
    }
    const fail = (code, error, headers) => send(code, {error}, headers)

    try {
      const u = new URL(req.url, 'http://localhost')
      const ip = clientIp(req)

      if (u.pathname === '/api/health') return send(200, {ok: true})

      if (u.pathname !== '/api/reports') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Phương thức không hỗ trợ')
        const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1)
        if (!/^assets\/[\w-]+\.(css|js|svg|png|woff2)$/.test(file) && file !== 'index.html') return fail(404, 'Không tìm thấy')
        let bytes
        try { bytes = await readFile(new URL(file, dist)) } catch { return fail(404, 'Không tìm thấy') }
        const type = {js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', html: 'text/html; charset=utf-8'}[file.split('.').pop()]
        res.writeHead(200, {
          'Content-Type': type,
          'Cache-Control': file === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
          'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        })
        return res.end(req.method === 'HEAD' ? undefined : bytes)
      }

      if (req.method === 'GET') {
        const wait = getIp(ip)
        if (wait) return fail(429, 'Quá nhiều yêu cầu, hãy thử lại sau ít phút.', {'Retry-After': String(wait)})

        const photo = u.searchParams.get('photo')
        if (photo !== null) {
          if (!PHOTO_KEY.test(photo)) return fail(400, 'Ảnh không hợp lệ')
          const stream = await files.get(photo)
          if (!stream) return fail(404, 'Không tìm thấy ảnh')
          res.writeHead(200, {
            'Content-Type': 'image/' + photo.split('.')[1],
            'Cache-Control': 'private, max-age=31536000, immutable', // ảnh bằng chứng không bao giờ đổi
            'Content-Security-Policy': "default-src 'none'; sandbox",
          })
          stream.on('error', err => { log.error('Đọc ảnh lỗi:', err.message); res.destroy() })
          return stream.pipe(res)
        }

        const date = u.searchParams.get('date') || ''
        const range = date ? vnDay(date) : {from: null, to: null}
        if (!range) return fail(400, 'Ngày không hợp lệ')

        if (u.searchParams.has('summary')) return send(200, await db.summary(range))

        const line = u.searchParams.get('line') || null
        if (line !== null && !LINES.includes(line)) return fail(400, 'Khu vực không hợp lệ')
        const limit = Math.min(Math.max(int(u.searchParams.get('limit') ?? undefined, 20) | 0, 1), 100)
        let before = null
        const b = u.searchParams.get('before')
        if (b) {
          const m = /^(\d{1,15})_([0-9a-f-]{36})$/.exec(b)
          if (!m || !UUID.test(m[2])) return fail(400, 'Con trỏ trang không hợp lệ')
          before = {created: Number(m[1]), id: m[2]}
        }
        const rows = await db.list({line, ...range, before, limit})
        const last = rows.at(-1)
        return send(200, rows, rows.length === limit && last ? {'X-Next': last.created + '_' + last.id} : {})
      }

      if (req.method !== 'POST' || req.headers['x-report'] !== '5s') return fail(403, 'Không được phép')

      for (const check of [postIp(ip), postAll('*')]) if (check)
        return fail(429, `Đã gửi quá nhiều báo cáo. Hãy thử lại sau ${Math.ceil(check / 60)} phút.`, {'Retry-After': String(check), Connection: 'close'})
      if (Number(req.headers['content-length'] || 0) > MAX_BODY) return fail(413, 'Tổng dung lượng ảnh quá lớn.', {Connection: 'close'})
      if (active >= cfg.concurrent) return fail(503, 'Máy chủ đang bận, hãy gửi lại sau vài giây.', {'Retry-After': '5', Connection: 'close'})

      active++
      try {
        const chunks = []
        let total = 0
        for await (const chunk of req) {
          total += chunk.length
          if (total > MAX_BODY) return fail(413, 'Tổng dung lượng ảnh quá lớn.', {Connection: 'close'})
          chunks.push(chunk)
        }
        let form
        try {
          form = await new Response(Buffer.concat(chunks), {headers: {'Content-Type': req.headers['content-type'] || ''}}).formData()
        } catch { return fail(400, 'Dữ liệu gửi lên không đúng định dạng.') }

        if (form.get('website')) return fail(400, 'Không được phép') // ô bẫy ẩn: chỉ bot mới điền

        const person = String(form.get('person') || '').normalize('NFC').trim()
        const line = form.get('line')
        const photosIn = form.getAll('photos')
        let violations
        try { violations = JSON.parse(String(form.get('violations') || '[]')) } catch { return fail(400, 'Danh sách lỗi không hợp lệ.') }
        const id = String(form.get('id') || crypto.randomUUID()).toLowerCase()

        if (!UUID.test(id)) return fail(400, 'Mã báo cáo không hợp lệ.')
        if (!LINES.includes(line)) return fail(400, 'Hãy chọn một khu vực hợp lệ.')
        if (!person || [...person].length > 100 || /[\u0000-\u001f\u007f]/.test(person))
          return fail(400, 'Họ tên phải có từ 1 đến 100 ký tự.')
        if (!photosIn.length || photosIn.length > 5) return fail(400, 'Mỗi báo cáo cần từ 1 đến 5 ảnh.')
        if (!Array.isArray(violations) || violations.length !== photosIn.length || violations.some(v => typeof v !== 'string' || v.length > 120)) return fail(400, 'Mỗi ảnh cần chọn đúng một lỗi vi phạm.')

        const items = []
        for (const file of photosIn) {
          if (typeof file === 'string' || file.size < 16 || file.size > MAX_PHOTO)
            return fail(400, 'Mỗi ảnh phải nhỏ hơn 10 MB.')
          const bytes = Buffer.from(await file.arrayBuffer())
          const ext = sniff(bytes)
          if (!ext) return fail(400, 'Chỉ nhận ảnh JPG, PNG hoặc WebP.')
          items.push({bytes, ext})
        }

        // Gửi lại cùng mã (do mất mạng lúc nhận kết quả) -> trả bản đã lưu, không tạo trùng.
        const existing = await db.get(id)
        if (existing) return send(200, existing)

        const today = new Date(now() + VN).toISOString().slice(0, 10)
        if (usedDay !== today) { usedDay = today; usedBytes = 0 }
        const size = items.reduce((a, i) => a + i.bytes.length, 0)
        if (usedBytes + size > cfg.dailyBytes) return fail(507, 'Hệ thống đã nhận đủ dung lượng ảnh hôm nay. Hãy báo quản trị.')
        usedBytes += size

        // Tên ảnh = UUID của lượt tải + số thứ tự. Mỗi lượt có UUID riêng nên dọn lỗi không đụng ảnh của lượt khác.
        const batch = crypto.randomUUID()
        const saved = []
        try {
          for (const [i, {bytes, ext}] of items.entries()) {
            const key = `${batch}-${i}.${ext}`
            await files.put(key, bytes, 'image/' + ext)
            saved.push(key)
          }
          return send(201, await db.insert({id, line, person, photos: saved, violations}))
        } catch (err) {
          usedBytes -= size
          let row = null
          try { row = await db.get(id) } catch (e) { log.error('Không kiểm tra được CSDL:', e.message) }
          // CSDL đã ghi xong nhưng mất kết nối khi trả kết quả -> vẫn là thành công.
          if (row && saved.length === row.photos.length && saved.every((k, i) => row.photos[i] === k)) return send(201, row)
          try { if (saved.length) await files.remove(saved) } catch (e) { log.error('Không dọn được ảnh mồ côi', saved, e.message) }
          if (row) return send(200, row) // lượt gửi song song cùng mã đã thắng
          log.error('Lưu báo cáo lỗi:', err.message)
          return fail(500, 'Chưa lưu được báo cáo. Dữ liệu vẫn còn trên máy, hãy bấm gửi lại.')
        }
      } finally { active-- }
    } catch (err) {
      log.error(err.message)
      fail(500, 'Lỗi máy chủ. Hãy thử lại.')
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {openStore} = await import('./store/index.mjs')
  const {db, files} = await openStore()
  await db.check()
  const port = Number(process.env.PORT || 3000)
  const server = createApp({db, files})
  server.requestTimeout = 120000
  server.listen(port, () => console.log(`BLAO 5S đang chạy ở cổng ${port} · CSDL: ${db.kind} · ảnh: ${files.kind}`))
  const stop = () => server.close(async () => { await db.close(); process.exit(0) })
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}
