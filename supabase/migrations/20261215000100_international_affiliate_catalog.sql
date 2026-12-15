-- Separate international affiliate listings from WearWise-owned shop items.
-- Owned item checkout, order data and existing RLS policies remain unchanged.

alter table public.store_items add column if not exists seo_slug text;
create or replace function public.set_store_item_seo_slug()
returns trigger language plpgsql set search_path = public as $$
declare base_slug text;
begin
  if coalesce(new.seo_slug,'') = '' then
    base_slug := trim(both '-' from regexp_replace(lower(trim(new.name)), '[^a-z0-9]+', '-', 'g'));
    if base_slug = '' then base_slug := 'wearwise-item'; end if;
    new.seo_slug := base_slug || '-' || substr(replace(new.id::text,'-',''),1,8);
  end if;
  return new;
end;
$$;
revoke all on function public.set_store_item_seo_slug() from public, anon, authenticated;
drop trigger if exists set_store_item_seo_slug_trigger on public.store_items;
create trigger set_store_item_seo_slug_trigger before insert or update of name,seo_slug on public.store_items
  for each row execute function public.set_store_item_seo_slug();
update public.store_items set seo_slug = null where seo_slug is null;
create unique index if not exists store_items_seo_slug_unique on public.store_items(seo_slug);

create table if not exists public.affiliate_products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 160),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text not null default '',
  brand text not null default '',
  category text not null default '',
  category_id uuid references public.categories(id) on delete set null,
  image_urls text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','active','hidden','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists affiliate_products_status_category_idx on public.affiliate_products(status, category_id);
alter table public.affiliate_products enable row level security;
drop policy if exists wearwise_public_affiliate_products on public.affiliate_products;
create policy wearwise_public_affiliate_products on public.affiliate_products for select to anon, authenticated
  using (status = 'active');
drop policy if exists wearwise_owner_manage_affiliate_products on public.affiliate_products;
create policy wearwise_owner_manage_affiliate_products on public.affiliate_products for all to authenticated
  using (auth.uid() = 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check (auth.uid() = 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
revoke all on public.affiliate_products from public, anon, authenticated;
grant select (id,name,slug,description,brand,category,category_id,image_urls,status,created_at,updated_at) on public.affiliate_products to anon;
grant select, insert, update, delete on public.affiliate_products to authenticated;

create table if not exists public.affiliate_offers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.affiliate_products(id) on delete cascade,
  country_code text not null check (country_code in ('GH','GB','US','CA')),
  retailer_name text not null check (char_length(trim(retailer_name)) between 1 and 120),
  retailer_url text not null check (retailer_url ~* '^https://'),
  tracking_url text not null check (tracking_url ~* '^https://'),
  price numeric(12,2) check (price is null or price >= 0),
  currency_code text not null check (currency_code in ('GHS','GBP','USD','CAD')),
  is_available boolean not null default true,
  affiliate_program text not null default '',
  commission_type text not null default 'unknown' check (commission_type in ('percentage','fixed','unknown')),
  commission_value numeric(10,4) check (commission_value is null or commission_value >= 0),
  commission_currency text check (commission_currency is null or commission_currency in ('GHS','GBP','USD','CAD')),
  last_verified_at timestamptz,
  status text not null default 'draft' check (status in ('draft','active','hidden','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id,country_code,retailer_name),
  check ((country_code = 'GH' and currency_code = 'GHS') or
         (country_code = 'GB' and currency_code = 'GBP') or
         (country_code = 'US' and currency_code = 'USD') or
         (country_code = 'CA' and currency_code = 'CAD'))
);
create index if not exists affiliate_offers_market_status_idx on public.affiliate_offers(country_code,status,is_available);
alter table public.affiliate_offers enable row level security;
drop policy if exists wearwise_public_verified_affiliate_offers on public.affiliate_offers;
create policy wearwise_public_verified_affiliate_offers on public.affiliate_offers for select to anon, authenticated
  using (status = 'active' and is_available and last_verified_at >= now() - interval '90 days'
    and exists (select 1 from public.affiliate_products p where p.id = product_id and p.status = 'active'));
drop policy if exists wearwise_owner_manage_affiliate_offers on public.affiliate_offers;
create policy wearwise_owner_manage_affiliate_offers on public.affiliate_offers for all to authenticated
  using (auth.uid() = 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check (auth.uid() = 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
revoke all on public.affiliate_offers from public, anon, authenticated;
grant select (id,product_id,country_code,retailer_name,price,currency_code,is_available,last_verified_at,status) on public.affiliate_offers to anon;
grant select, insert, update, delete on public.affiliate_offers to authenticated;

create table if not exists public.affiliate_clicks (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.affiliate_offers(id) on delete cascade,
  country_code text not null check (country_code in ('GH','GB','US','CA')),
  source_path text not null default '/',
  clicked_at timestamptz not null default now()
);
create index if not exists affiliate_clicks_offer_date_idx on public.affiliate_clicks(offer_id,clicked_at desc);
create index if not exists affiliate_clicks_country_date_idx on public.affiliate_clicks(country_code,clicked_at desc);
alter table public.affiliate_clicks enable row level security;
drop policy if exists wearwise_owner_read_affiliate_clicks on public.affiliate_clicks;
create policy wearwise_owner_read_affiliate_clicks on public.affiliate_clicks for select to authenticated
  using (auth.uid() = 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
revoke all on public.affiliate_clicks from public, anon, authenticated;
grant select on public.affiliate_clicks to authenticated;
grant insert on public.affiliate_clicks to service_role;

create table if not exists public.affiliate_network_reports (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.affiliate_offers(id) on delete cascade,
  report_date date not null,
  source text not null default 'manual',
  reported_clicks integer not null default 0 check (reported_clicks >= 0),
  conversions integer not null default 0 check (conversions >= 0),
  commission_amount numeric(12,2) not null default 0 check (commission_amount >= 0),
  commission_currency text not null check (commission_currency in ('GHS','GBP','USD','CAD')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (offer_id,report_date,source)
);
create index if not exists affiliate_network_reports_date_idx on public.affiliate_network_reports(report_date desc);
alter table public.affiliate_network_reports enable row level security;
drop policy if exists wearwise_owner_manage_affiliate_reports on public.affiliate_network_reports;
create policy wearwise_owner_manage_affiliate_reports on public.affiliate_network_reports for all to authenticated
  using (auth.uid() = 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check (auth.uid() = 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
revoke all on public.affiliate_network_reports from public, anon, authenticated;
grant select, insert, update, delete on public.affiliate_network_reports to authenticated;
