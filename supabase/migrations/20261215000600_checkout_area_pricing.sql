-- Customer checkout no longer selects a delivery method. Price delivery from
-- the active region/area row so the amount shown and the amount charged match.
-- The legacy delivery_method column and function remain for existing orders.
create or replace function public.create_store_purchase_with_area(
  p_items jsonb,
  p_customer_name text,
  p_customer_phone text,
  p_customer_email text,
  p_delivery_region text,
  p_delivery_area text,
  p_delivery_address text,
  p_delivery_instructions text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  area_row public.delivery_areas%rowtype;
  result jsonb;
  order_id uuid;
  chosen_fee numeric(12,2);
  subtotal_amount numeric(12,2);
begin
  if coalesce(trim(p_delivery_region), '') = '' or coalesce(trim(p_delivery_area), '') = '' then
    raise exception 'Choose an active delivery area.';
  end if;

  select * into area_row
  from public.delivery_areas
  where status = 'active'
    and lower(trim(region)) = lower(trim(p_delivery_region))
    and lower(trim(area)) = lower(trim(p_delivery_area))
  order by updated_at desc
  limit 1;

  if not found then
    raise exception 'This delivery area is no longer available. Please choose another area.';
  end if;

  chosen_fee := case when area_row.free_delivery then 0 else area_row.fee end;

  -- Reuse the established order, discount, inventory, and item-snapshot logic.
  -- The legacy argument is only an internal compatibility value; new orders
  -- store NULL for delivery_method below.
  result := public.create_store_purchase_with_area(
    p_items,
    p_customer_name,
    p_customer_phone,
    p_customer_email,
    'courier',
    p_delivery_region,
    p_delivery_area,
    p_delivery_address,
    p_delivery_instructions
  );

  order_id := nullif(result->>'order_id', '')::uuid;
  if order_id is null then
    raise exception 'Could not create the order.';
  end if;

  update public.orders
  set delivery_method = null,
      delivery_fee = chosen_fee,
      total_amount = subtotal - discount_amount + chosen_fee,
      updated_at = now()
  where id = order_id
  returning subtotal - discount_amount into subtotal_amount;

  result := jsonb_set(result, '{delivery_fee}', to_jsonb(chosen_fee), true);
  result := jsonb_set(result, '{total_amount}', to_jsonb(subtotal_amount + chosen_fee), true);
  result := jsonb_set(result, '{amount}', to_jsonb(subtotal_amount + chosen_fee), true);
  return result;
end;
$$;

revoke all on function public.create_store_purchase_with_area(
  jsonb, text, text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.create_store_purchase_with_area(
  jsonb, text, text, text, text, text, text, text
) to service_role;
