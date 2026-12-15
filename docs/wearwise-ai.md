# WearWise AI

## Existing application fit

WearWise is a React 19/Vite app with a custom page router. The admin portal uses Supabase Auth and checks the WearWise owner UUID before loading admin screens. Admin data is stored in `store_items`, `categories`, `orders`, `order_items`, `discounts`, and related tables. Existing RLS policies restrict admin records to the owner. Shop checkout, Paystack, order codes, request workflows, and the admin screens remain in their current code paths.

## Implementation plan and trust boundary

The floating chat is rendered only after the existing admin authentication check succeeds. It sends a short user/assistant conversation to the `wearwise-ai` Edge Function. The function verifies the Supabase user and owner UUID before it calls the configured model.

The model receives only a fixed list of business tools. Reads run immediately. Write tools validate their arguments and create a 15-minute proposal in `wearwise_ai_pending_actions`. The private queue is available only to the Edge Function's service role. A confirm click claims the pending row once, checks its expiry, and runs the allow-listed operation. Payment state and refunds are outside the tool list. Order reads omit customer contact details and delivery addresses.

New shop products are drafts without images. New discounts are inactive drafts. Product size/color stock and prices are changed on the exact variant. Deletes are permanent and show their effect on historical links before confirmation.

## Setup

1. Apply `supabase/migrations/20261215000200_wearwise_ai_pending_actions.sql` to the linked Supabase project. Use the Supabase SQL Editor or the project's normal migration workflow.
2. In Supabase Edge Function secrets, set `WEARWISE_AI_MODEL` (default: `gpt-4.1-mini`) and either `WEARWISE_AI_API_KEY` or the existing server-side `OPENAI_API_KEY`. An OpenAI-compatible provider can be configured with `WEARWISE_AI_ENDPOINT`.
3. Deploy only the new function: `supabase functions deploy wearwise-ai`.
4. Redeploy the WearWise frontend to Vercel.

Keep provider keys in Supabase Edge Function secrets. Do not put them in `VITE_*` or other browser environment variables. Supabase supplies the function URL and service-role key to Edge Functions; the frontend never receives the service-role key.

## Initial tool coverage

The assistant can list products, variants, categories, orders, design requests and discounts; report sales and recorded-cost summaries; summarize inventory; and prepare product, variant, category, discount and operational order/request changes. Unsupported or ambiguous requests should receive a follow-up question. Discount activation, category/product changes, deletes and status changes require confirmation.

The current conversation lives in the admin browser session and is sent with each message to preserve context. Starting a new conversation cancels outstanding proposals where possible. Pending rows expire after 15 minutes and cannot be executed twice.
