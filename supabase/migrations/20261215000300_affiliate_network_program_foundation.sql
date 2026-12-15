-- Add explicit affiliate networks/programmes and verified country eligibility.
-- Existing WearWise-owned product/order tables and affiliate click history stay intact.

create table if not exists public.affiliate_networks (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  website_url text not null default '',
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.affiliate_programmes (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.affiliate_networks(id) on delete restrict,
  advertiser_name text not null check (char_length(trim(advertiser_name)) between 1 and 160),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  external_programme_id text not null default '',
  description text not null default '',
  supported_countries text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','active','inactive','rejected')),
  last_successful_import_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (network_id, slug)
);
create unique index if not exists affiliate_programmes_network_external_id_unique
  on public.affiliate_programmes(network_id,external_programme_id)
  where external_programme_id<>'';
create index if not exists affiliate_programmes_network_status_idx
  on public.affiliate_programmes(network_id,status);

alter table public.affiliate_products
  add column if not exists programme_id uuid references public.affiliate_programmes(id) on delete restrict,
  add column if not exists advertiser_product_id text,
  add column if not exists original_product_url text not null default '',
  add column if not exists last_feed_updated_at timestamptz;

alter table public.affiliate_products drop constraint if exists affiliate_products_status_check;
alter table public.affiliate_products add constraint affiliate_products_status_check
  check (status in ('draft','pending_review','active','rejected','unavailable','hidden','archived'));

alter table public.affiliate_offers
  add column if not exists programme_id uuid references public.affiliate_programmes(id) on delete restrict;

-- Preserve existing free-text programme labels by creating a legacy network and
-- one programme per existing label before assigning the existing catalogue.
insert into public.affiliate_networks(name,slug,status)
values ('Legacy / manual', 'legacy-manual', 'active')
on conflict (slug) do nothing;

insert into public.affiliate_programmes(network_id,advertiser_name,slug,status)
select n.id, labels.programme_name, labels.programme_slug, 'active'
from public.affiliate_networks n
cross join (
  select distinct trim(affiliate_program) as programme_name,
    trim(both '-' from regexp_replace(lower(trim(affiliate_program)), '[^a-z0-9]+', '-', 'g')) as programme_slug
  from public.affiliate_offers
  where nullif(trim(affiliate_program),'') is not null
) labels
where n.slug = 'legacy-manual' and labels.programme_slug <> ''
on conflict (network_id,slug) do nothing;

insert into public.affiliate_programmes(network_id,advertiser_name,slug,status)
select n.id, 'Unassigned legacy programme', 'unassigned-legacy', 'active'
from public.affiliate_networks n
where n.slug = 'legacy-manual'
  and not exists (select 1 from public.affiliate_programmes p where p.network_id=n.id and p.slug='unassigned-legacy');

update public.affiliate_offers o
set programme_id = p.id
from public.affiliate_programmes p
join public.affiliate_networks n on n.id=p.network_id
where o.programme_id is null
  and n.slug='legacy-manual'
  and lower(trim(o.affiliate_program))=lower(trim(p.advertiser_name));

update public.affiliate_offers o
set programme_id=p.id
from public.affiliate_programmes p
join public.affiliate_networks n on n.id=p.network_id
where o.programme_id is null and n.slug='legacy-manual' and p.slug='unassigned-legacy';

update public.affiliate_programmes p
set supported_countries = country_list.countries
from (
  select programme_id, array_agg(distinct country_code order by country_code) countries
  from public.affiliate_offers group by programme_id
) country_list
where p.id=country_list.programme_id and cardinality(p.supported_countries)=0;

update public.affiliate_products product
set programme_id = (
  select offer.programme_id
  from public.affiliate_offers offer
  where offer.product_id=product.id
  order by offer.created_at, offer.id
  limit 1
)
where product.programme_id is null
  and exists (select 1 from public.affiliate_offers offer where offer.product_id=product.id);

update public.affiliate_products product
set programme_id=p.id
from public.affiliate_programmes p
join public.affiliate_networks n on n.id=p.network_id
where product.programme_id is null and n.slug='legacy-manual' and p.slug='unassigned-legacy';

-- If a legacy listing was shared across advertiser programmes, give each
-- programme its own catalogue row and keep each country offer with its owner.
insert into public.affiliate_products(
  programme_id,advertiser_product_id,original_product_url,last_feed_updated_at,
  name,slug,description,brand,category,category_id,image_urls,status,created_at,updated_at
)
select distinct target.programme_id,null,source.original_product_url,source.last_feed_updated_at,
  source.name,
  left(source.slug,120)||'-'||substr(replace(source.id::text,'-',''),1,8)||'-'||substr(replace(target.programme_id::text,'-',''),1,8),
  source.description,source.brand,source.category,source.category_id,source.image_urls,source.status,source.created_at,now()
from public.affiliate_offers target
join public.affiliate_products source on source.id=target.product_id
where source.programme_id<>target.programme_id
on conflict (slug) do nothing;

update public.affiliate_offers offer
set product_id=clone.id
from public.affiliate_products source
join public.affiliate_products clone
  on clone.programme_id is not null
  and clone.slug=left(source.slug,120)||'-'||substr(replace(source.id::text,'-',''),1,8)||'-'||substr(replace(clone.programme_id::text,'-',''),1,8)
where offer.product_id=source.id
  and source.programme_id<>offer.programme_id
  and clone.programme_id=offer.programme_id;

alter table public.affiliate_products alter column programme_id set not null;
alter table public.affiliate_offers alter column programme_id set not null;

create unique index if not exists affiliate_products_programme_advertiser_id_unique
  on public.affiliate_products(programme_id,advertiser_product_id)
  where advertiser_product_id is not null and advertiser_product_id <> '';
create index if not exists affiliate_products_programme_status_idx
  on public.affiliate_products(programme_id,status);
create index if not exists affiliate_offers_programme_market_idx
  on public.affiliate_offers(programme_id,country_code,status);

create table if not exists public.affiliate_product_countries (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.affiliate_products(id) on delete cascade,
  country_code text not null check (country_code in ('GH','GB','US','CA')),
  eligibility text not null default 'unverified' check (eligibility in ('verified','unverified','excluded')),
  evidence_source text not null default 'manual',
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id,country_code)
);
create index if not exists affiliate_product_countries_market_idx
  on public.affiliate_product_countries(country_code,eligibility,product_id);

insert into public.affiliate_product_countries(product_id,country_code,eligibility,evidence_source,verified_at)
select distinct o.product_id,o.country_code,
  case when o.status='active' and o.is_available and o.last_verified_at >= now()-interval '90 days'
    then 'verified' else 'unverified' end,
  'legacy affiliate offer',
  case when o.status='active' and o.is_available and o.last_verified_at >= now()-interval '90 days'
    then o.last_verified_at else null end
from public.affiliate_offers o
on conflict (product_id,country_code) do nothing;

alter table public.affiliate_networks enable row level security;
alter table public.affiliate_programmes enable row level security;
alter table public.affiliate_product_countries enable row level security;

drop policy if exists wearwise_owner_manage_affiliate_networks on public.affiliate_networks;
create policy wearwise_owner_manage_affiliate_networks on public.affiliate_networks for all to authenticated
  using (auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check (auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
drop policy if exists wearwise_owner_manage_affiliate_programmes on public.affiliate_programmes;
create policy wearwise_owner_manage_affiliate_programmes on public.affiliate_programmes for all to authenticated
  using (auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check (auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);
drop policy if exists wearwise_public_verified_affiliate_countries on public.affiliate_product_countries;
create policy wearwise_public_verified_affiliate_countries on public.affiliate_product_countries for select to anon,authenticated
  using (eligibility='verified');
drop policy if exists wearwise_owner_manage_affiliate_countries on public.affiliate_product_countries;
create policy wearwise_owner_manage_affiliate_countries on public.affiliate_product_countries for all to authenticated
  using (auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid)
  with check (auth.uid()='c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid);

revoke all on public.affiliate_networks,public.affiliate_programmes,public.affiliate_product_countries from public,anon,authenticated;
grant select,insert,update,delete on public.affiliate_networks,public.affiliate_programmes to authenticated;
grant select,insert,update,delete on public.affiliate_product_countries to authenticated;
grant select (id,product_id,country_code,eligibility,evidence_source,verified_at,created_at,updated_at)
  on public.affiliate_product_countries to anon;

-- A public offer now requires an explicitly verified product-country record.
drop policy if exists wearwise_public_verified_affiliate_offers on public.affiliate_offers;
create policy wearwise_public_verified_affiliate_offers on public.affiliate_offers for select to anon,authenticated
  using (status='active' and is_available and last_verified_at>=now()-interval '90 days'
    and exists (select 1 from public.affiliate_products p where p.id=product_id and p.status='active')
    and exists (select 1 from public.affiliate_product_countries c
      where c.product_id=affiliate_offers.product_id
        and c.country_code=affiliate_offers.country_code and c.eligibility='verified'));
