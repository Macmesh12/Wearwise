-- Private import configuration/history and idempotent transaction reporting.

create table if not exists public.affiliate_feed_configs (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null unique references public.affiliate_programmes(id) on delete cascade,
  feed_url text not null check (feed_url ~* '^https://'),
  feed_format text not null default 'csv' check (feed_format in ('csv','tsv')),
  field_mapping jsonb not null default '{}'::jsonb check (jsonb_typeof(field_mapping)='object'),
  is_active boolean not null default true,
  last_tested_at timestamptz,
  last_successful_import_at timestamptz,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.affiliate_import_runs (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.affiliate_programmes(id) on delete restrict,
  source text not null check (source in ('csv_upload','feed_url','manual')),
  feed_name text not null default '',
  status text not null default 'pending' check (status in ('pending','running','completed','completed_with_errors','failed')),
  rows_detected integer not null default 0 check (rows_detected>=0),
  rows_imported integer not null default 0 check (rows_imported>=0),
  rows_updated integer not null default 0 check (rows_updated>=0),
  duplicates_skipped integer not null default 0 check (duplicates_skipped>=0),
  rows_failed integer not null default 0 check (rows_failed>=0),
  error_summary text not null default '',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists affiliate_import_runs_programme_date_idx
  on public.affiliate_import_runs(programme_id,created_at desc);

create table if not exists public.affiliate_import_errors (
  id uuid primary key default gen_random_uuid(),
  import_run_id uuid not null references public.affiliate_import_runs(id) on delete cascade,
  row_number integer not null check (row_number>0),
  record_data jsonb not null default '{}'::jsonb,
  error_message text not null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique(import_run_id,row_number)
);
create index if not exists affiliate_import_errors_run_idx
  on public.affiliate_import_errors(import_run_id,row_number);

create table if not exists public.affiliate_transactions (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.affiliate_programmes(id) on delete restrict,
  offer_id uuid references public.affiliate_offers(id) on delete set null,
  external_transaction_id text not null,
  country_code text check (country_code is null or country_code in ('GH','GB','US','CA')),
  transaction_date timestamptz,
  order_amount numeric(14,2) check (order_amount is null or order_amount>=0),
  order_currency text check (order_currency is null or order_currency in ('GHS','GBP','USD','CAD')),
  commission_amount numeric(14,2) not null default 0 check (commission_amount>=0),
  commission_currency text not null check (commission_currency in ('GHS','GBP','USD','CAD')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','paid','unknown')),
  source text not null default 'network_report',
  notes text not null default '',
  reported_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(programme_id,external_transaction_id)
);
create index if not exists affiliate_transactions_programme_date_idx
  on public.affiliate_transactions(programme_id,transaction_date desc);
create index if not exists affiliate_transactions_status_idx
  on public.affiliate_transactions(status,transaction_date desc);

create table if not exists public.affiliate_payouts (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.affiliate_programmes(id) on delete restrict,
  payout_reference text not null default '',
  payout_date date not null,
  amount numeric(14,2) not null check (amount>=0),
  currency_code text not null check (currency_code in ('GHS','GBP','USD','CAD')),
  source text not null default 'manual',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists affiliate_payouts_programme_date_idx
  on public.affiliate_payouts(programme_id,payout_date desc);

alter table public.affiliate_feed_configs enable row level security;
alter table public.affiliate_import_runs enable row level security;
alter table public.affiliate_import_errors enable row level security;
alter table public.affiliate_transactions enable row level security;
alter table public.affiliate_payouts enable row level security;

drop policy if exists wearwise_owner_manage_affiliate_feeds on public.affiliate_feed_configs;
create policy wearwise_owner_manage_affiliate_feeds on public.affiliate_feed_configs for all to authenticated
  using(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
drop policy if exists wearwise_owner_read_affiliate_import_runs on public.affiliate_import_runs;
create policy wearwise_owner_read_affiliate_import_runs on public.affiliate_import_runs for select to authenticated
  using(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
drop policy if exists wearwise_owner_read_affiliate_import_errors on public.affiliate_import_errors;
create policy wearwise_owner_read_affiliate_import_errors on public.affiliate_import_errors for select to authenticated
  using(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
drop policy if exists wearwise_owner_manage_affiliate_transactions on public.affiliate_transactions;
create policy wearwise_owner_manage_affiliate_transactions on public.affiliate_transactions for all to authenticated
  using(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
drop policy if exists wearwise_owner_manage_affiliate_payouts on public.affiliate_payouts;
create policy wearwise_owner_manage_affiliate_payouts on public.affiliate_payouts for all to authenticated
  using(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check(auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);

revoke all on public.affiliate_feed_configs,public.affiliate_import_runs,public.affiliate_import_errors,
  public.affiliate_transactions,public.affiliate_payouts from public,anon,authenticated;
grant select on public.affiliate_import_runs,public.affiliate_import_errors to authenticated;
grant select,insert,update,delete on public.affiliate_transactions,public.affiliate_payouts to authenticated;

-- No public, anon, or browser API role can read feed URLs or network reports.
