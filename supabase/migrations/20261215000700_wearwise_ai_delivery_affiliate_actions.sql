-- Allow confirmed WearWise AI review cards for delivery and affiliate admin
-- operations. Existing pending-action records and access policies stay intact.

alter table public.wearwise_ai_pending_actions
  drop constraint if exists wearwise_ai_pending_actions_action_type_check;

alter table public.wearwise_ai_pending_actions
  add constraint wearwise_ai_pending_actions_action_type_check
  check (action_type in (
    'create_product','update_product','update_variant','delete_product',
    'create_category','update_category','delete_category',
    'create_discount','update_discount',
    'update_order_status','update_design_request_status',
    'manage_delivery','manage_affiliate_record','manage_affiliate_feed'
  ));
