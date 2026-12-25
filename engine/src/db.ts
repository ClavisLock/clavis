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
create index if not exists uploads_hash on uploads(hash);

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

-- lists that people share between their own devices: closed boxes nobody here can open, one per list
create table if not exists sync_lists (
  id text primary key,
  seq integer not null,
  box text not null,
  signature text not null,
  saved_at integer not null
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

-- one line per code pair and transaction, so nothing is ever run twice
create table if not exists runs (
  program text not null,
  from_hash text not null,
  to_hash text not null,
  signature text not null,
  body text not null,
  made_at integer not null,
  primary key (program, from_hash, to_hash, signature)
);
create index if not exists runs_made on runs(made_at);
create index if not exists runs_signature on runs(signature);

-- a transaction with every account it needs, as they were right after it
create table if not exists captures (
  signature text primary key,
  slot integer not null,
  time integer not null,
  body blob not null,
  made_at integer not null
);
create table if not exists capture_codes (
  signature text not null,
  program text not null,
  hash text not null,
  primary key (signature, program)
);
create index if not exists capture_codes_program on capture_codes(program);
create index if not exists capture_codes_hash on capture_codes(hash);

-- people who signed in with a wallet that holds the token. Everything here goes when they press remove.
create table if not exists members (
  wallet text primary key,
  held text not null default '0',
  decimals integer not null default 0,
  accounts text not null default '[]',
  slot integer not null default 0,
  level integer not null default 0,
  lower_at integer,
  checked_at integer not null default 0,
  tried_at integer not null default 0,
  created_at integer not null,
  since integer,
  seen_at integer not null,
  card text unique,
  name text,
  name_key text unique,
  vote text,
  voted_at integer,
  focus text,
  focus_at integer,
  report_at integer,
  tests_seen integer not null default 0
);
create table if not exists removed (
  who text primary key,
  at integer not null
);
create table if not exists watched (
  member text not null,
  wallet text not null,
  label text,
  added_at integer not null,
  primary key (member, wallet)
);
create index if not exists watched_wallet on watched(wallet);
create table if not exists picks (
  member text not null,
  program text not null,
  added_at integer not null,
  primary key (member, program)
);
create index if not exists picks_program on picks(program);

-- wallets somebody watches: only what is public on chain
create table if not exists tracked (
  wallet text primary key,
  last text,
  read_at integer,
  next_at integer not null default 0,
  waiting integer not null default 0,
  failed text
);
create table if not exists tracked_apps (
  wallet text not null,
  program text not null,
  times integer not null default 0,
  first_at integer not null,
  last_at integer not null,
  primary key (wallet, program)
);
create index if not exists tracked_apps_program on tracked_apps(program);
create table if not exists swaps (
  wallet text not null,
  signature text not null,
  slot integer not null,
  time integer not null,
  program text not null,
  swap integer not null,
  state text not null default 'waiting',
  body text,
  primary key (wallet, signature)
);

create table if not exists rounds (
  at integer primary key,
  body text not null
);
create table if not exists reports (
  id integer primary key autoincrement,
  member text not null,
  kind text not null,
  program text,
  from_at integer not null,
  to_at integer not null,
  body text not null,
  made_at integer not null
);
create index if not exists reports_member on reports(member, made_at desc);
create table if not exists early (
  upload text primary key,
  program text not null,
  from_hash text not null,
  to_hash text not null,
  signatures text not null default '[]',
  made_at integer not null,
  done integer not null default 0
);
create index if not exists early_program on early(program, made_at desc);
create table if not exists deep (
  id integer primary key autoincrement,
  program text not null,
  from_hash text not null,
  to_hash text not null,
  kind text not null,
  event integer,
  signatures text not null,
  planned integer not null,
  made_at integer not null,
  done_at integer,
  unique(program, from_hash, to_hash, kind, made_at)
);
create index if not exists deep_program on deep(program, made_at desc);

-- old versions kept as the difference to a newer one
create table if not exists packed (
  hash text primary key,
  base text not null,
  at integer not null
);
create index if not exists packed_base on packed(base);

-- the rules of team wallets, read again and again, and every time they changed
create table if not exists rules (
  authority text primary key,
  body text not null,
  people text not null,
  checked_at integer not null
);
create table if not exists rule_changes (
  id integer primary key autoincrement,
  authority text not null,
  time integer not null,
  before text not null,
  after text not null,
  people integer not null default 0
);

-- settings of apps: the kinds of account that hold them, those accounts, and every change that was seen
create table if not exists settings_types (
  program text primary key,
  body text not null,
  read_at integer not null,
  slot integer not null
);
create table if not exists settings_accounts (
  address text primary key,
  program text not null,
  type text not null,
  data blob not null,
  slot integer not null,
  first_seen integer not null,
  read_at integer not null,
  gone integer not null default 0
);
create index if not exists settings_accounts_program on settings_accounts(program);
create table if not exists settings_changes (
  event integer primary key,
  body text not null
);
create table if not exists settings_moves (
  program text not null,
  field text not null,
  time integer not null
);
create index if not exists settings_moves_field on settings_moves(program, field);
create table if not exists settings_moving (
  program text not null,
  field text not null,
  primary key (program, field)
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
  const column = (table: string, name: string, type: string) => {
    if (!db.prepare('select 1 from pragma_table_info(?) where name = ?').get(table, name)) db.exec(`alter table ${table} add column ${name} ${type}`)
  }
  // 1: the key that holds the app now signed for it. 0: it was handed over, which anybody can do.
  column('events', 'proven', 'integer')
  column('subscriptions', 'member', 'text')
  column('codes', 'back_at', 'integer')
  db.exec('create index if not exists subscriptions_member on subscriptions(member)')
  return db
}

export const now = () => Math.floor(Date.now() / 1000)

export function getMeta(db: Db, k: string): string | null {
  return (db.prepare('select v from meta where k = ?').get(k) as { v: string } | undefined)?.v ?? null
}
export function setMeta(db: Db, k: string, v: string | number) {
  db.prepare('insert into meta (k, v) values (?, ?) on conflict (k) do update set v = excluded.v').run(k, String(v))
}
