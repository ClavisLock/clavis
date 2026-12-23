import Database from 'better-sqlite3'

export type Db = Database.Database

const SCHEMA = `
create table if not exists meta (k text primary key, v text not null);

create table if not exists programs (
  program text primary key,
  pda text not null unique,
  slot integer not null,
  authority text,
  closed integer not null default 0,
  first_seen integer not null,
  used integer not null default 0,
  used_at integer,
  asked_at integer,
  history_at integer,
  deployed_at integer,
  deployed_slot integer,
  name text,
  name_source text
);
create index if not exists programs_authority on programs(authority);
create index if not exists programs_slot on programs(slot);
create index if not exists programs_used on programs(used);
create index if not exists programs_name on programs(name collate nocase);

create table if not exists events (
  id integer primary key autoincrement,
  kind text not null,
  program text not null,
  slot integer not null,
  time integer not null,
  time_exact integer not null default 0,
  seen integer not null,
  live integer not null default 0,
  from_slot integer,
  from_key text,
  to_key text,
  signature text,
  upload text,
  upload_from integer,
  handed_at integer,
  level text,
  facts text,
  unique(kind, program, slot)
);
create index if not exists events_time on events(time desc, id desc);
create index if not exists events_program on events(program, time desc);

create table if not exists versions (
  program text not null,
  slot integer not null,
  hash text not null,
  size integer not null,
  source text not null,
  saved_at integer not null,
  primary key (program, slot)
);
create index if not exists versions_hash on versions(hash);

create table if not exists codes (
  hash text primary key,
  size integer not null,
  stored integer not null,
  findings text,
  failed text
);

create table if not exists comparisons (
  event integer primary key,
  from_hash text not null,
  to_hash text not null,
  body text not null,
  made_at integer not null
);

create table if not exists pairs (
  program text not null,
  from_hash text not null,
  to_hash text not null,
  body text not null,
  made_at integer not null,
  primary key (program, from_hash, to_hash)
);

create table if not exists replays (
  event integer primary key,
  body text not null,
  made_at integer not null
);

create table if not exists explanations (
  event integer primary key,
  body text not null,
  model text,
  made_at integer not null
);

create table if not exists uploads (
  address text primary key,
  authority text,
  size integer not null,
  first_seen integer not null,
  last_seen integer not null,
  handed_at integer,
  handed_from text,
  gone integer not null default 0,
  match text,
  likeness real,
  matched_at integer,
  hash text,
  used_by integer
);
create index if not exists uploads_open on uploads(gone, authority);

create table if not exists holders (
  authority text primary key,
  kind text not null,
  body text not null,
  checked_at integer not null
);

create table if not exists sources (
  program text not null,
  kind text not null,
  body text not null,
  slot integer,
  seen_at integer not null,
  primary key (program, kind)
);
create table if not exists idls (
  program text not null,
  hash text not null,
  body text not null,
  seen_slot integer not null,
  primary key (program, hash)
);

create table if not exists samples (
  program text not null,
  signature text not null,
  slot integer not null,
  tx blob not null,
  primary key (program, signature)
);
create index if not exists samples_program on samples(program, slot desc);

create table if not exists relies (
  parent text not null,
  child text not null,
  seen integer not null default 0,
  last_at integer,
  written integer not null default 0,
  primary key (parent, child)
);
create index if not exists relies_child on relies(child);

create table if not exists jobs (
  kind text not null,
  key text not null,
  priority integer not null,
  not_before integer not null default 0,
  tries integer not null default 0,
  added_at integer not null,
  primary key (kind, key)
);
create index if not exists jobs_next on jobs(kind, priority, added_at);

create table if not exists teams (
  team text not null,
  seq integer not null,
  body text not null,
  signature text not null,
  added_at integer not null,
  primary key (team, seq)
);

create table if not exists subscriptions (
  id text primary key,
  kind text not null,
  target text not null,
  secret text not null,
  programs text not null,
  kinds text not null,
  active integer not null default 0,
  challenge text,
  failures integer not null default 0,
  created_at integer not null,
  last_ok integer
);
create table if not exists watching (
  program text not null,
  subscription text not null,
  primary key (program, subscription)
);
create table if not exists deliveries (
  id text primary key,
  subscription text not null,
  event integer not null,
  stage text not null,
  body text not null,
  tries integer not null default 0,
  next_at integer not null,
  done_at integer,
  status text,
  unique(subscription, event, stage)
);
create index if not exists deliveries_next on deliveries(done_at, next_at);

create table if not exists spend (
  id integer primary key autoincrement,
  at integer not null,
  model text not null,
  event integer,
  tokens_in integer not null,
  tokens_out integer not null,
  usd real not null
);

create table if not exists keeper_actions (
  id integer primary key autoincrement,
  at integer not null,
  kind text not null,
  amount text not null,
  signature text,
  status text not null
);
`

export function openDb(path: string): Db {
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('busy_timeout = 5000')
  db.exec(SCHEMA)
  // columns that came later
  const has = new Set((db.prepare('select name from pragma_table_info(?)').all('programs') as { name: string }[]).map(r => r.name))
  for (const c of ['deployed_at', 'deployed_slot']) if (!has.has(c)) db.exec(`alter table programs add column ${c} integer`)
  return db
}

export const now = () => Math.floor(Date.now() / 1000)

export function getMeta(db: Db, k: string): string | null {
  return (db.prepare('select v from meta where k = ?').get(k) as { v: string } | undefined)?.v ?? null
}
export function setMeta(db: Db, k: string, v: string | number) {
  db.prepare('insert into meta (k, v) values (?, ?) on conflict (k) do update set v = excluded.v').run(k, String(v))
}
