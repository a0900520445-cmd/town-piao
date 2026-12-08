-- ============================================================================
-- 鄉鎮市長選舉即時開票系統 — Supabase 資料庫結構
-- 使用方式：Supabase Dashboard → SQL Editor → 貼上整份檔案 → Run
-- 可重複執行（皆使用 if not exists），不會清掉既有資料
-- ============================================================================

create extension if not exists pgcrypto;

-- 共用：更新資料時自動寫入 updated_at
create or replace function set_updated_at() returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- ── 選舉 ────────────────────────────────────────────────────────────────────
create table if not exists elections (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,                          -- 例：115年青嵐鎮鎮長選舉
  area            text not null,                          -- 例：青嵐鎮
  commission_name text not null default '選舉委員會',      -- 前台頁首顯示的主辦單位
  election_date   date,
  status          text not null default 'preparing'
                  check (status in ('preparing', 'counting', 'finished')),
  total_electors  integer not null default 0 check (total_electors >= 0),
  is_current      boolean not null default false,         -- 前台只顯示「目前選舉」
  is_demo         boolean not null default false,         -- 示範資料會在前台顯示提示
  finished_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- 同一時間只能有一個目前選舉
create unique index if not exists elections_one_current on elections (is_current) where is_current;

-- ── 候選人 ──────────────────────────────────────────────────────────────────
create table if not exists candidates (
  id          uuid primary key default gen_random_uuid(),
  election_id uuid not null references elections(id) on delete cascade,
  number      integer not null check (number between 1 and 99),   -- 號次
  name        text not null,
  party       text not null default '無黨籍',
  party_color text not null default '#1f5fa8' check (party_color ~ '^#[0-9a-fA-F]{6}$'),
  slogan      text,
  bio         text,
  photo_url   text,
  is_elected  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (election_id, number)
);
create index if not exists candidates_election_idx on candidates (election_id);

-- ── 投開票所 ────────────────────────────────────────────────────────────────
create table if not exists stations (
  id            uuid primary key default gen_random_uuid(),
  election_id   uuid not null references elections(id) on delete cascade,
  code          text not null,                             -- 例：0001
  name          text not null,                             -- 例：青嵐國小第1投開票所
  village       text not null,                             -- 里別
  electors      integer not null default 0 check (electors >= 0),
  status        text not null default 'pending'
                check (status in ('pending', 'counting', 'done')),
  invalid_votes integer not null default 0 check (invalid_votes >= 0),
  counted_at    timestamptz,                               -- 完成開票的時間
  updated_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (election_id, code)
);
create index if not exists stations_election_idx on stations (election_id, village);

-- ── 各投開票所的候選人得票 ──────────────────────────────────────────────────
create table if not exists station_votes (
  station_id   uuid not null references stations(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  election_id  uuid not null references elections(id) on delete cascade,  -- 冗餘欄位，方便整批查詢
  votes        integer not null default 0 check (votes >= 0),
  updated_at   timestamptz not null default now(),
  primary key (station_id, candidate_id)
);
create index if not exists station_votes_election_idx on station_votes (election_id);
create index if not exists station_votes_candidate_idx on station_votes (candidate_id);

-- ── 公告 ────────────────────────────────────────────────────────────────────
create table if not exists announcements (
  id          uuid primary key default gen_random_uuid(),
  election_id uuid references elections(id) on delete cascade,   -- null 代表所有選舉通用
  title       text not null,
  body        text,
  level       text not null default 'info' check (level in ('info', 'important')),
  pinned      boolean not null default false,
  published   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists announcements_election_idx on announcements (election_id, created_at desc);

-- ── 後台管理員 ──────────────────────────────────────────────────────────────
create table if not exists admins (
  id              uuid primary key default gen_random_uuid(),
  username        text not null unique,
  display_name    text not null,
  role            text not null default 'operator'
                  check (role in ('super', 'manager', 'operator')),
  password_hash   text not null,
  is_active       boolean not null default true,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  token_version   integer not null default 0,    -- 改密碼或停用時 +1，使舊的登入憑證失效
  last_login_at   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ── 操作紀錄 ────────────────────────────────────────────────────────────────
create table if not exists audit_logs (
  id         bigserial primary key,
  admin_id   uuid references admins(id) on delete set null,
  admin_name text,
  action     text not null,
  target     text,
  detail     jsonb,
  ip         text,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on audit_logs (created_at desc);

-- ── 開票走勢快照（趨勢圖用）─────────────────────────────────────────────────
create table if not exists snapshots (
  id             bigserial primary key,
  election_id    uuid not null references elections(id) on delete cascade,
  taken_at       timestamptz not null default now(),
  version        text not null,
  stations_done  integer not null,
  stations_total integer not null,
  valid_votes    integer not null,
  votes          jsonb not null            -- { 候選人id: 得票數 }
);
create index if not exists snapshots_election_idx on snapshots (election_id, id);

-- ── 自動開票計畫 ────────────────────────────────────────────────────────────
-- 後台設定「各候選人最終票數」與「開票時間」後，伺服器依計畫在時間內陸續加票，
-- 時間到時各候選人剛好達到設定的最終票數。plan 欄位存放每個投開票所的最終票數與時間表。
create table if not exists auto_plans (
  id            uuid primary key default gen_random_uuid(),
  election_id   uuid not null references elections(id) on delete cascade,
  status        text not null default 'running' check (status in ('running', 'finished', 'stopped')),
  started_at    timestamptz not null default now(),
  duration_sec  integer not null check (duration_sec between 10 and 14400),
  finish_action text not null default 'none' check (finish_action in ('none', 'finish', 'declare')),
  winner_id     uuid references candidates(id) on delete set null,
  targets       jsonb not null,                 -- { 候選人id: 最終票數 }
  invalid_total integer not null default 0,
  plan          jsonb not null,
  ended_at      timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- 同一個選舉同一時間只能有一個進行中的自動開票
create unique index if not exists auto_plans_one_running on auto_plans (election_id) where status = 'running';

-- ── updated_at 觸發器 ───────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['elections','candidates','stations','station_votes','announcements','admins','auto_plans']
  loop
    execute format('drop trigger if exists trg_%1$s_updated on %1$s', t);
    execute format('create trigger trg_%1$s_updated before update on %1$s for each row execute function set_updated_at()', t);
  end loop;
end $$;

-- ── 權限：啟用 RLS 且不建立任何 policy ───────────────────────────────────────
-- 本系統所有資料都經由伺服器（service_role 金鑰）存取，
-- 啟用 RLS 後，即使 anon 金鑰外洩，也無法直接讀寫任何資料表。
alter table elections      enable row level security;
alter table candidates     enable row level security;
alter table stations       enable row level security;
alter table station_votes  enable row level security;
alter table announcements  enable row level security;
alter table admins         enable row level security;
alter table audit_logs     enable row level security;
alter table snapshots      enable row level security;
alter table auto_plans     enable row level security;

-- ── 候選人照片的公開 Storage bucket（單檔上限 10 MB）───────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('candidate-photos', 'candidate-photos', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
