import {readFile} from 'node:fs/promises'

const ts = n => `(timestamptz 'epoch' + $${n}::bigint * interval '1 millisecond')`
const cols = `id::text as id, line, person, (extract(epoch from created_at) * 1000)::bigint as created, photos, violations`
const toRow = r => r && ({id: r.id, line: r.line, person: r.person, created: Number(r.created), photos: r.photos, violations: r.violations || []})

export async function openPostgres(url, {init = false} = {}) {
  const {default: pg} = await import('pg')
  const pool = new pg.Pool({connectionString: url, max: Number(process.env.PG_POOL_MAX || 5)})
  pool.on('error', err => console.error('Postgres:', err.message))
  if (init) await pool.query(await readFile(new URL('../schema-postgres.sql', import.meta.url), 'utf8'))

  return {
    kind: 'postgres',
    pool,
    async check() {
      const {rows} = await pool.query('select count(*)::int as n from public.blao_lines')
      if (rows[0].n !== 14) throw Error('Bảng blao_lines phải có đúng 14 khu vực, hiện có ' + rows[0].n)
      await pool.query('select id from public.blao_reports limit 1')
    },
    async get(id) {
      const {rows} = await pool.query(`select ${cols} from public.blao_reports where id = $1::uuid`, [id])
      return toRow(rows[0])
    },
    async insert({id, line, person, photos, violations = []}) {
      const {rows} = await pool.query(
        `insert into public.blao_reports(id, line, person, photos, violations) values ($1::uuid, $2, $3, $4::text[], $5::text[]) returning ${cols}`,
        [id, line, person, photos, violations])
      return toRow(rows[0])
    },
    async list({line = null, from = null, to = null, before = null, limit = 20}) {
      const {rows} = await pool.query(`select ${cols} from public.blao_reports
        where ($1::text is null or line = $1)
          and ($2::bigint is null or created_at >= ${ts(2)})
          and ($3::bigint is null or created_at < ${ts(3)})
          and ($4::bigint is null or created_at < ${ts(4)} or (created_at = ${ts(4)} and id > $5::uuid))
        order by created_at desc, id asc limit $6`,
        [line, from, to, before?.created ?? null, before?.id ?? null, limit])
      return rows.map(toRow)
    },
    async summary({from = null, to = null}) {
      const {rows} = await pool.query(`select line, count(*)::int as reports, sum(cardinality(photos))::int as photos
        from public.blao_reports
        where ($1::bigint is null or created_at >= ${ts(1)}) and ($2::bigint is null or created_at < ${ts(2)})
        group by line`, [from, to])
      return rows
    },
    async close() { await pool.end() },
  }
}
