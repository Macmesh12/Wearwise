create table if not exists public.customer_marketing_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique check (endpoint ~* '^https://'),
  subscription jsonb not null check (jsonb_typeof(subscription) = 'object'),
  user_agent text not null default '',
  consent_text_version text not null,
  consented_at timestamptz not null default now(),
  is_active boolean not null default true,
  unsubscribed_at timestamptz,
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (subscription ->> 'endpoint' = endpoint)
);

create index if not exists customer_marketing_push_active_idx
  on public.customer_marketing_push_subscriptions(is_active, last_sent_at);

create table if not exists public.customer_marketing_push_runs (
  campaign_date date primary key,
  title text not null,
  body text not null,
  product_path text not null default '/shop',
  status text not null check (status in ('running', 'sent', 'skipped', 'failed')),
  recipients integer not null default 0 check (recipients >= 0),
  error_message text not null default '',
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.customer_marketing_push_subscriptions enable row level security;
alter table public.customer_marketing_push_runs enable row level security;

revoke all on public.customer_marketing_push_subscriptions from public, anon, authenticated;
revoke all on public.customer_marketing_push_runs from public, anon, authenticated;
grant select, insert, update, delete on public.customer_marketing_push_subscriptions to service_role;
grant select, insert, update on public.customer_marketing_push_runs to service_role;
