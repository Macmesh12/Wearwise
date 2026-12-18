-- Seed the first approved Awin affiliate catalog structure.

insert into public.affiliate_networks (name, slug, website_url, status)
values ('Awin', 'awin', 'https://www.awin.com', 'active')
on conflict (slug) do update
set name = excluded.name,
    website_url = excluded.website_url,
    status = excluded.status,
    updated_at = now();

insert into public.affiliate_programmes (
  network_id, advertiser_name, slug, external_programme_id,
  description, supported_countries, status
)
select n.id,
       'Double Oak Essentials',
       'double-oak-essentials',
       '110166',
       'US fulfilment affiliate programme shipping directly to supported international destinations.',
       array['US', 'CA', 'GB', 'GH'],
       'pending'
from public.affiliate_networks n
where n.slug = 'awin'
on conflict (network_id, slug) do update
set advertiser_name = excluded.advertiser_name,
    external_programme_id = excluded.external_programme_id,
    description = excluded.description,
    supported_countries = excluded.supported_countries,
    updated_at = now();

insert into public.affiliate_programmes (
  network_id, advertiser_name, slug, external_programme_id,
  description, supported_countries, status
)
select n.id,
       'ZAPAKA VINTAGE, Inc.',
       'zapaka-vintage',
       '91139',
       'Zapaka fashion and accessories affiliate feed.',
       array['US'],
       'pending'
from public.affiliate_networks n
where n.slug = 'awin'
on conflict (network_id, slug) do update
set advertiser_name = excluded.advertiser_name,
    external_programme_id = excluded.external_programme_id,
    description = excluded.description,
    supported_countries = excluded.supported_countries,
    updated_at = now();

alter table public.affiliate_feed_configs
  drop constraint if exists affiliate_feed_configs_feed_format_check;
alter table public.affiliate_feed_configs
  add constraint affiliate_feed_configs_feed_format_check
  check (feed_format in ('csv', 'tsv', 'gzip'));

insert into public.affiliate_feed_configs (
  programme_id, feed_url, feed_format, field_mapping, is_active, updated_at
)
select p.id,
       'https://ui.awin.com/productdata-darwin-download/publisher/3188596/989d5befad0998c78f577d6298d983ae/1/feed/F5348.csv.gz',
       'gzip',
       '{"advertiser_product_id":"id","name":"title","description":"description","brand":"brand","category":"google_product_category","image_urls":"image_link","retailer_name":"advertiser_name","retailer_url":"link","tracking_url":"aw_deep_link","country_code":"","price":"price","currency_code":"","is_available":"availability","last_verified_at":""}'::jsonb,
       true,
       now()
from public.affiliate_programmes p
where p.slug = 'zapaka-vintage'
on conflict (programme_id) do update
set feed_url = excluded.feed_url,
    feed_format = excluded.feed_format,
    field_mapping = excluded.field_mapping,
    is_active = true,
    updated_at = now();
