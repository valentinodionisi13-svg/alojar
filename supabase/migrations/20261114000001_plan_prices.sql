-- Monthly plan prices and custom-domain limits chosen by the product owner (2026-11-14).
-- Prices are minor units of ARS. Setup fees are charged outside the platform and are not stored.
-- Idempotent: the same values were already applied to the hosted project.

update public.plans set price_minor = 5000000,  updated_at = now() where code = 'starter';
update public.plans set price_minor = 7000000,  updated_at = now() where code = 'professional';
update public.plans set price_minor = 15000000, updated_at = now() where code = 'business';

update public.plan_features set value = to_jsonb(1)
 where key = 'max_custom_domains' and plan_id = (select id from public.plans where code = 'starter');
update public.plan_features set value = to_jsonb(3)
 where key = 'max_custom_domains' and plan_id = (select id from public.plans where code = 'professional');
update public.plan_features set value = to_jsonb(10)
 where key = 'max_custom_domains' and plan_id = (select id from public.plans where code = 'business');
