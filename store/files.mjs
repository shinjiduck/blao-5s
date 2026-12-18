import {mkdir, writeFile, rename, rm, stat} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {join} from 'node:path'
import {Readable} from 'node:stream'

// Khóa ảnh luôn được server kiểm tra bằng regex này trước khi chạm tới ổ đĩa hay S3.
export const PHOTO_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-4]\.(jpeg|png|webp)$/

// Lưu ảnh trên ổ đĩa của máy chủ. Thư mục phải nằm trên ổ cố định (persistent disk/volume).
export async function diskFiles(dir) {
  await mkdir(dir, {recursive: true})
  const path = key => {
    if (!PHOTO_KEY.test(key)) throw Error('Khóa ảnh không hợp lệ')
    return join(dir, key)
  }
  return {
    kind: 'disk',
    async check() { await stat(dir) },
    async put(key, bytes) {
      const tmp = path(key) + '.part'
      await writeFile(tmp, bytes)
      await rename(tmp, path(key))
    },
    async get(key) {
      try { await stat(path(key)) } catch { return null }
      return createReadStream(path(key))
    },
    async remove(keys) { await Promise.all(keys.map(k => rm(path(k), {force: true}))) },
  }
}

// Lưu ảnh trên kho tương thích S3 (Cloudflare R2, Backblaze B2, AWS S3, MinIO...). Bucket phải để riêng tư.
export async function s3Files({endpoint, bucket, accessKeyId, secretAccessKey, region = 'auto'}) {
  if (!endpoint?.startsWith('https://') || !bucket || !accessKeyId || !secretAccessKey)
    throw Error('Cần S3_ENDPOINT (https://...), S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY')
  const {AwsClient} = await import('aws4fetch')
  const aws = new AwsClient({accessKeyId, secretAccessKey, service: 's3', region})
  const base = endpoint.replace(/\/+$/, '') + '/' + encodeURIComponent(bucket)
  const url = key => {
    if (!PHOTO_KEY.test(key)) throw Error('Khóa ảnh không hợp lệ')
    return base + '/' + key
  }
  const call = async (u, init, okStatuses = []) => {
    const res = await aws.fetch(u, init)
    if (!res.ok && !okStatuses.includes(res.status)) throw Error('S3 HTTP ' + res.status)
    return res
  }
  return {
    kind: 's3',
    async check() { await call(base + '?list-type=2&max-keys=1') },
    async put(key, bytes, type) {
      await call(url(key), {method: 'PUT', body: bytes, headers: {'Content-Type': type}})
    },
    async get(key) {
      const res = await call(url(key), {}, [404])
      return res.status === 404 ? null : Readable.fromWeb(res.body)
    },
    async remove(keys) { await Promise.all(keys.map(k => call(url(k), {method: 'DELETE'}, [404]))) },
  }
}
