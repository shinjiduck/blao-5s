import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))
const local = p => resolve(root, p)

// Chọn CSDL và kho ảnh theo biến môi trường.
//   Có DATABASE_URL  -> PostgreSQL, không có -> SQLite trong tệp data/blao-5s.db
//   Có S3_BUCKET     -> kho S3/R2,  không có -> ổ đĩa data/photos
export async function openStore(env = process.env, {init = false} = {}) {
  const dbKind = env.DB || (env.DATABASE_URL ? 'postgres' : 'sqlite')
  const fileKind = env.STORAGE || (env.S3_BUCKET ? 's3' : 'disk')

  let db
  if (dbKind === 'postgres') {
    if (!env.DATABASE_URL) throw Error('DB=postgres cần DATABASE_URL')
    db = await (await import('./postgres.mjs')).openPostgres(env.DATABASE_URL, {init})
  } else if (dbKind === 'sqlite') {
    db = (await import('./sqlite.mjs')).openSqlite(local(env.SQLITE_PATH || 'data/blao-5s.db'))
  } else throw Error('DB phải là sqlite hoặc postgres')

  const f = await import('./files.mjs')
  let files
  if (fileKind === 's3') files = await f.s3Files({
    endpoint: env.S3_ENDPOINT, bucket: env.S3_BUCKET, region: env.S3_REGION || 'auto',
    accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  })
  else if (fileKind === 'disk') files = await f.diskFiles(local(env.UPLOAD_DIR || 'data/photos'))
  else throw Error('STORAGE phải là disk hoặc s3')

  return {db, files}
}
