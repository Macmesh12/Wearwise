-- Short-lived proposals for the authenticated WearWise AI admin assistant.
-- Only the authenticated, owner-checked Edge Function may read or consume
-- these proposals. No browser role receives access to the action queue.

create table if not exists public.wearwise_ai_pending_actions (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null references auth.users(id) on delete cascade,
  action_type text not null check (action_type in (
    'create_product','update_product','update_variant','delete_product',
    'create_category','update_category','delete_category',
    'create_discount','update_discount',
    'update_order_status','update_design_request_status'
  )),
  action_payload jsonb not null,
  status text not null default 'pending' check (status in (
    'pending','executing','completed','cancelled','failed','expired'
  )),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  result jsonb
);

create index if not exists wearwise_ai_pending_actions_expiry_idx
  on public.wearwise_ai_pending_actions(status, expires_at);

alter table public.wearwise_ai_pending_actions enable row level security;
revoke all on public.wearwise_ai_pending_actions from public, anon, authenticated;
grant select, insert, update on public.wearwise_ai_pending_actions to service_role;
