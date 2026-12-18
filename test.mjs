// Kiểm thử thật với SQLite + ổ đĩa (thư mục tạm). PostgreSQL và S3 chỉ được kiểm bằng mô phỏng ở cuối tệp.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, readdir, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp, vnDay} from './server.mjs'
import {openSqlite} from './store/sqlite.mjs'
import {diskFiles, s3Files} from './store/files.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)])
const quiet = {error() {}}

async function setup(t, env = {}, wrap = x => x) {
  const dir = await mkdtemp(join(tmpdir(), 'blao5s-'))
  const db = openSqlite(join(dir, 'test.db'))
  const files = await diskFiles(join(dir, 'photos'))
  const ctl = {failPut: -1, failInsert: false, lostReply: false, puts: 0}
  const f = {...files, async put(k, b, ty) { if (ctl.puts++ === ctl.failPut) throw Error('upload hỏng'); return files.put(k, b, ty) }}
  const d = {...db, async insert(r) {
    if (ctl.failInsert) throw Error('DB hỏng')
    const row = await db.insert(r)
    if (ctl.lostReply) throw Error('mất kết nối sau khi ghi')
    return row
  }}
  const server = createApp({db: wrap(d), files: f, env, log: quiet})
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(async () => { server.close(); await db.close(); await rm(dir, {recursive: true, force: true}) })
  const url = 'http://127.0.0.1:' + server.address().port + '/api/reports'
  const photosOnDisk = async () => (await readdir(join(dir, 'photos'))).length
  return {url, db, ctl, photosOnDisk}
}

function form({line = '5', person = 'Nguyễn Thị Hồng Nhung', photos = [PNG, PNG], id, extra = {}} = {}) {
  const b = new FormData()
  if (id) b.set('id', id)
  b.set('line', line)
  b.set('person', person)
  for (const p of photos) b.append('photos', new Blob([p]), 'a.bin')
  for (const [k, v] of Object.entries(extra)) b.set(k, v)
  return b
}
const post = (url, body, headers = {'x-report': '5s'}) => fetch(url, {method: 'POST', body, headers})

test('gửi nhiều ảnh, tên tiếng Việt, tải lại và xem ảnh nguyên bản', async t => {
  const {url, photosOnDisk} = await setup(t)
  const res = await post(url, form({person: '  Trần Văn Ánh  ', photos: [PNG, JPEG, PNG]}))
  assert.equal(res.status, 201)
  const row = await res.json()
  assert.equal(row.person, 'Trần Văn Ánh')
  assert.equal(row.photos.length, 3)
  assert.ok(Math.abs(row.created - Date.now()) < 5000, 'giờ do CSDL ghi')
  assert.equal(await photosOnDisk(), 3)

  // "Tải lại trang": đọc lại từ API
  const list = await (await fetch(url)).json()
  assert.deepEqual(list, [row])
  assert.deepEqual(Buffer.from(await (await fetch(url + '?photo=' + row.photos[0])).arrayBuffer()), PNG)
  assert.deepEqual(Buffer.from(await (await fetch(url + '?photo=' + row.photos[1])).arrayBuffer()), JPEG)
  const sum = await (await fetch(url + '?summary=1')).json()
  assert.deepEqual(sum, [{line: '5', reports: 1, photos: 3}])
})

test('từ chối dữ liệu sai: chuyền 13, quá 5 ảnh, tệp giả ảnh, tên rỗng/quá dài, thiếu header', async t => {
  const {url, photosOnDisk} = await setup(t)
  const cases = [
    form({line: '13'}),
    form({line: '0'}),
    form({photos: [PNG, PNG, PNG, PNG, PNG, PNG]}),
    form({photos: []}),
    form({photos: [Buffer.from('<?php echo 1; ?> not an image at all')]}),
    form({person: '   '}),
    form({person: 'Ă'.repeat(101)}),
    form({id: 'không-phải-uuid'}),
    form({extra: {website: 'http://spam'}}),
  ]
  for (const b of cases) assert.equal((await post(url, b)).status, 400)
  assert.equal((await post(url, form(), {})).status, 403)
  assert.equal((await post(url, form({person: 'Ă'.repeat(100)}))).status, 201, '100 ký tự vẫn hợp lệ')
  assert.equal((await fetch(url + '?photo=../../etc/passwd')).status, 400)
  assert.equal((await fetch(url + '?line=13')).status, 400)
  assert.equal(await photosOnDisk(), 2)
})

test('gửi lặp cùng mã không tạo báo cáo trùng', async t => {
  const {url, photosOnDisk} = await setup(t)
  const id = crypto.randomUUID()
  const a = await post(url, form({id}))
  const b = await post(url, form({id}))
  assert.equal(a.status, 201)
  assert.equal(b.status, 200)
  assert.deepEqual(await a.json(), await b.json())
  assert.equal((await (await fetch(url)).json()).length, 1)
  assert.equal(await photosOnDisk(), 2)
})

test('lỗi upload ảnh thứ 2: không lưu bản ghi, dọn ảnh đã tải', async t => {
  const {url, ctl, photosOnDisk} = await setup(t)
  ctl.failPut = 1
  const res = await post(url, form({photos: [PNG, PNG, PNG]}))
  assert.equal(res.status, 500)
  assert.match((await res.json()).error, /gửi lại/)
  assert.equal(await photosOnDisk(), 0)
  assert.deepEqual(await (await fetch(url)).json(), [])
})

test('lỗi ghi CSDL: dọn ảnh mồ côi; mất kết nối sau khi ghi: vẫn báo thành công, giữ ảnh', async t => {
  const {url, ctl, photosOnDisk} = await setup(t)
  ctl.failInsert = true
  assert.equal((await post(url, form())).status, 500)
  assert.equal(await photosOnDisk(), 0)
  ctl.failInsert = false
  ctl.lostReply = true
  const res = await post(url, form())
  assert.equal(res.status, 201)
  assert.equal((await res.json()).photos.length, 2)
  assert.equal(await photosOnDisk(), 2)
})

test('lọc theo ngày Việt Nam quanh 00:00 và phân trang', async t => {
  const {url, db} = await setup(t)
  const ins = db.raw.prepare('insert into blao_reports(id,line,person,created,photos) values (?,?,?,?,?)')
  const p = JSON.stringify(['00000000-0000-4000-8000-000000000000-0.png'])
  const before = Date.parse('2026-12-17T16:59:59.999Z') // 23:59:59.999 ngày 17/12 giờ VN
  const after = Date.parse('2026-12-17T17:00:00.000Z')  // 00:00:00.000 ngày 18/12 giờ VN
  ins.run('11111111-1111-4111-8111-111111111111', '1', 'Trước nửa đêm', before, p)
  ins.run('22222222-2222-4222-8222-222222222222', 'Collection', 'Sau nửa đêm', after, p)
  for (let i = 0; i < 5; i++) ins.run(`33333333-3333-4333-8333-33333333333${i}`, '14', 'Cùng giờ ' + i, after + 1000, p)

  const day = async d => (await (await fetch(url + '?limit=100&date=' + d)).json()).map(r => r.person)
  assert.deepEqual(await day('2026-12-17'), ['Trước nửa đêm'])
  assert.equal((await day('2026-12-18')).length, 6)
  assert.deepEqual(await (await fetch(url + '?summary=1&date=2026-12-18')).json(),
    [{line: '14', reports: 5, photos: 5}, {line: 'Collection', reports: 1, photos: 1}].sort((a, b) => a.line < b.line ? -1 : 1))
  assert.equal((await fetch(url + '?date=2026-02-30')).status, 400)
  assert.deepEqual(vnDay('2026-12-18'), {from: after, to: after + 86400000})

  // Phân trang 3/lần: đủ 7 bản ghi, không trùng, không sót, mới nhất trước
  const seen = []
  let next = ''
  do {
    const r = await fetch(url + '?limit=3' + (next ? '&before=' + next : ''))
    seen.push(...(await r.json()))
    next = r.headers.get('x-next') || ''
  } while (next)
  assert.equal(seen.length, 7)
  assert.equal(new Set(seen.map(r => r.id)).size, 7)
  assert.equal(seen.at(-1).person, 'Trước nửa đêm')
  assert.deepEqual((await (await fetch(url + '?line=14&limit=100')).json()).length, 5)
})

test('giới hạn tần suất gửi theo IP', async t => {
  const {url} = await setup(t, {RATE_POST_PER_IP: '2'})
  assert.equal((await post(url, form())).status, 201)
  assert.equal((await post(url, form())).status, 201)
  const r = await post(url, form())
  assert.equal(r.status, 429)
  assert.ok(Number(r.headers.get('retry-after')) > 0)
})

test('giới hạn dung lượng ảnh mỗi ngày', async t => {
  const {url} = await setup(t, {DAILY_UPLOAD_MB: '0'})
  assert.equal((await post(url, form())).status, 507)
})

test('ảnh quá 10 MB bị từ chối', async t => {
  const {url} = await setup(t)
  const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)])
  assert.equal((await post(url, form({photos: [big]}))).status, 400)
})

test('[mô phỏng] kho S3/R2: ký request, ghi, đọc, xóa', async t => {
  const real = globalThis.fetch, calls = []
  globalThis.fetch = async (req, init) => {
    const r = req instanceof Request ? req : new Request(req, init)
    calls.push({method: r.method, url: r.url, auth: r.headers.get('authorization')})
    return r.method === 'GET' ? new Response(PNG) : new Response(null, {status: r.method === 'DELETE' ? 204 : 200})
  }
  t.after(() => { globalThis.fetch = real })
  const s3 = await s3Files({endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'blao-5s', accessKeyId: 'AK', secretAccessKey: 'SK'})
  const key = crypto.randomUUID() + '-0.png'
  await s3.put(key, PNG, 'image/png')
  const chunks = []
  for await (const c of await s3.get(key)) chunks.push(c)
  await s3.remove([key])
  assert.deepEqual(Buffer.concat(chunks), PNG)
  assert.deepEqual(calls.map(c => c.method), ['PUT', 'GET', 'DELETE'])
  assert.ok(calls.every(c => c.url === 'https://acc.r2.cloudflarestorage.com/blao-5s/' + key))
  assert.ok(calls.every(c => c.auth?.startsWith('AWS4-HMAC-SHA256 Credential=AK/')))
  await assert.rejects(s3.put('../x', PNG, 'image/png'))
})
