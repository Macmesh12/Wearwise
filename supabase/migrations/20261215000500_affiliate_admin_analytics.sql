-- Accurate, admin-only rollups across all affiliate click and transaction rows.
create or replace function public.get_affiliate_analytics_summary()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is distinct from 'c219bece-37e4-4357-a61d-0cb75674ed4c'::uuid then
    raise exception 'Not authorised.' using errcode='42501';
  end if;

  return jsonb_build_object(
    'programme_count', (select count(*) from public.affiliate_programmes),
    'active_programme_count', (select count(*) from public.affiliate_programmes where status='active'),
    'product_count', (select count(*) from public.affiliate_products),
    'published_product_count', (select count(*) from public.affiliate_products where status='active'),
    'pending_product_count', (select count(*) from public.affiliate_products where status='pending_review'),
    'click_count', (select count(*) from public.affiliate_clicks),
    'conversion_count', (select count(*) from public.affiliate_transactions where status in ('pending','approved','paid')),
    'commission_by_currency', coalesce((
      select jsonb_agg(jsonb_build_object('currency',totals.commission_currency,'amount',totals.total))
      from (select commission_currency,sum(commission_amount) total from public.affiliate_transactions
        where status in ('pending','approved','paid') group by commission_currency) totals
    ),'[]'::jsonb),
    'clicks_by_country', coalesce((
      select jsonb_agg(jsonb_build_object('country',country_code,'clicks',clicks) order by clicks desc)
      from (select country_code,count(*) clicks from public.affiliate_clicks group by country_code) totals
    ),'[]'::jsonb),
    'clicks_by_programme', coalesce((
      select jsonb_agg(jsonb_build_object('programme_id',p.id,'programme',p.advertiser_name,'network',n.name,'clicks',totals.clicks) order by totals.clicks desc)
      from (select pr.id programme_id,count(*) clicks from public.affiliate_clicks c
        join public.affiliate_offers o on o.id=c.offer_id
        join public.affiliate_programmes pr on pr.id=o.programme_id group by pr.id) totals
      join public.affiliate_programmes p on p.id=totals.programme_id
      join public.affiliate_networks n on n.id=p.network_id
    ),'[]'::jsonb),
    'clicks_by_network', coalesce((
      select jsonb_agg(jsonb_build_object('network_id',n.id,'network',n.name,'clicks',totals.clicks) order by totals.clicks desc)
      from (select p.network_id,count(*) clicks from public.affiliate_clicks c
        join public.affiliate_offers o on o.id=c.offer_id
        join public.affiliate_programmes p on p.id=o.programme_id group by p.network_id) totals
      join public.affiliate_networks n on n.id=totals.network_id
    ),'[]'::jsonb),
    'transactions_by_programme', coalesce((
      select jsonb_agg(jsonb_build_object('programme_id',p.id,'programme',p.advertiser_name,
        'network',n.name,'currency',totals.commission_currency,'conversions',totals.conversions,
        'commission',totals.commission) order by totals.commission desc)
      from (select programme_id,commission_currency,count(*) filter (where status in ('pending','approved','paid')) conversions,
        sum(commission_amount) filter (where status in ('pending','approved','paid')) commission
        from public.affiliate_transactions group by programme_id,commission_currency) totals
      join public.affiliate_programmes p on p.id=totals.programme_id
      join public.affiliate_networks n on n.id=p.network_id
    ),'[]'::jsonb),
    'clicks_by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day',activity_day,'clicks',clicks) order by activity_day)
      from (select clicked_at::date activity_day,count(*) clicks from public.affiliate_clicks
        where clicked_at>=current_date-29 group by clicked_at::date) totals
    ),'[]'::jsonb),
    'top_products', coalesce((
      select jsonb_agg(jsonb_build_object('product_id',p.id,'name',p.name,'programme',pr.advertiser_name,'clicks',totals.clicks) order by totals.clicks desc)
      from (select o.product_id,count(*) clicks from public.affiliate_clicks c
        join public.affiliate_offers o on o.id=c.offer_id group by o.product_id order by count(*) desc limit 10) totals
      join public.affiliate_products p on p.id=totals.product_id
      join public.affiliate_programmes pr on pr.id=p.programme_id
    ),'[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_affiliate_analytics_summary() from public,anon;
grant execute on function public.get_affiliate_analytics_summary() to authenticated;
