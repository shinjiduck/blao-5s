// Tạo bảng (nếu dùng PostgreSQL), kiểm tra 14 khu vực và kho ảnh. Chạy lại nhiều lần vẫn an toàn.
import {openStore} from './store/index.mjs'

const {db, files} = await openStore(process.env, {init: true})
try {
  await db.check()
  await files.check()
  console.log(`Đã sẵn sàng. CSDL: ${db.kind}, 14 khu vực. Kho ảnh: ${files.kind}.`)
} finally {
  await db.close()
}
