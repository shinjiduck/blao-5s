import {DatabaseSync} from 'node:sqlite'
import {mkdirSync} from 'node:fs'
import {dirname} from 'node:path'
import {LINES, sortOrder} from '../lines.mjs'

const codes = LINES.map(c => `'${c}'`).join(',')
const SCHEMA = `
create table if not exists blao_lines (
  code text primary key check (code in (${codes})),
  sort_order integer not null unique
);
create table if not exists blao_reports (
  id text primary key check (length(id) = 36),
  line text not null references blao_lines(code),
  person text not null check (length(trim(person)) between 1 and 100),
  created integer not null default (cast(unixepoch('subsec') * 1000 as integer)),
  photos text not null check (json_valid(photos) and json_array_length(photos) between 1 and 5),
  violations text not null default '[]' check (json_valid(violations))
);
create index if not exists blao_reports_created_idx on blao_reports(created desc, id);
create index if not exists blao_reports_line_idx on blao_reports(line, created desc);
`

const toRow = r => r && ({id: r.id, line: r.line, person: r.person, created: Number(r.created), photos: JSON.parse(r.photos), violations: JSON.parse(r.violations || '[]')})

export function openSqlite(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), {recursive: true})
  const db = new DatabaseSync(file)
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;')
  db.exec(SCHEMA)
  if (!db.prepare("select 1 from pragma_table_info('blao_reports') where name = 'violations'").get()) db.exec("alter table blao_reports add column violations text not null default '[]' check (json_valid(violations))")
  const seed = db.prepare('insert or ignore into blao_lines(code, sort_order) values (?, ?)')
  for (const c of LINES) seed.run(c, sortOrder(c))

  const one = db.prepare('select * from blao_reports where id = ?')
  const add = db.prepare('insert into blao_reports(id, line, person, photos, violations) values (?, ?, ?, ?, ?) returning *')
  const range = `($line is null or line = $line) and ($from is null or created >= $from) and ($to is null or created < $to)`
  const page = db.prepare(`select * from blao_reports where ${range}
    and ($bc is null or created < $bc or (created = $bc and id > $bi))
    order by created desc, id asc limit $limit`)
  const sum = db.prepare(`select line, count(*) as reports, sum(json_array_length(photos)) as photos
    from blao_reports where ($from is null or created >= $from) and ($to is null or created < $to) group by line`)

  return {
    kind: 'sqlite',
    raw: db,
    async check() {
      const n = db.prepare('select count(*) as n from blao_lines').get().n
      if (n !== 14) throw Error('Bảng blao_lines phải có đúng 14 khu vực, hiện có ' + n)
    },
    async get(id) { return toRow(one.get(id)) },
    async insert({id, line, person, photos, violations = []}) { return toRow(add.get(id, line, person, JSON.stringify(photos), JSON.stringify(violations))) },
    async list({line = null, from = null, to = null, before = null, limit = 20}) {
      return page.all({line, from, to, bc: before?.created ?? null, bi: before?.id ?? null, limit}).map(toRow)
    },
    async summary({from = null, to = null}) {
      return sum.all({from, to}).map(r => ({line: r.line, reports: Number(r.reports), photos: Number(r.photos)}))
    },
    async close() { db.close() },
  }
}
