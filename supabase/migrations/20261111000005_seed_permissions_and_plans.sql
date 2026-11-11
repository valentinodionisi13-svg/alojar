-- Reference data: permission catalog and the three initial plans.
-- Plan prices and limits are PROVISIONAL placeholders. They are data: the
-- platform owner edits them from Super Admin, never through code.

insert into public.permissions (key, description) values
  ('organization.manage',     'Edit organization settings'),
  ('users.manage',            'Invite users, change roles and property access'),
  ('roles.manage',            'Create and edit custom roles'),
  ('billing.view',            'View the SaaS subscription'),
  ('audit.view',              'View the organization audit log'),
  ('properties.view',         'View properties'),
  ('properties.manage',       'Create and edit properties'),
  ('units.manage',            'Manage units and unit types'),
  ('rates.manage',            'Manage rate plans and prices'),
  ('availability.manage',     'Manage blocks and availability'),
  ('bookings.view',           'View bookings'),
  ('bookings.create',         'Create bookings'),
  ('bookings.update',         'Modify bookings'),
  ('bookings.cancel',         'Cancel bookings'),
  ('checkin.manage',          'Register check-in and check-out'),
  ('guests.view',             'View guests'),
  ('guests.manage',           'Edit guests'),
  ('finance.view',            'View financial information'),
  ('payments.record',         'Record guest payments'),
  ('payments.refund',         'Refund guest payments'),
  ('payment_accounts.manage', 'Connect and manage payment accounts'),
  ('site.manage',             'Edit the public website'),
  ('reports.view',            'View dashboards and reports'),
  ('reports.export',          'Export reports');

insert into public.plans (code, name, description, sort_order) values
  ('starter',      'Starter',      'Small properties managing their units and bookings', 1),
  ('professional', 'Professional', 'Businesses with more units, users and admin needs',  2),
  ('business',     'Business',     'Organizations with multiple properties',             3);

insert into public.plan_features (plan_id, key, value)
select p.id, f.key, f.value
from public.plans p
join (values
  ('starter',      'max_properties',     '1'::jsonb),
  ('starter',      'max_units',          '10'::jsonb),
  ('starter',      'max_users',          '3'::jsonb),
  ('starter',      'max_custom_domains', '0'::jsonb),
  ('starter',      'storage_mb',         '1024'::jsonb),
  ('professional', 'max_properties',     '3'::jsonb),
  ('professional', 'max_units',          '40'::jsonb),
  ('professional', 'max_users',          '10'::jsonb),
  ('professional', 'max_custom_domains', '1'::jsonb),
  ('professional', 'storage_mb',         '5120'::jsonb),
  ('business',     'max_properties',     '10'::jsonb),
  ('business',     'max_units',          '150'::jsonb),
  ('business',     'max_users',          '30'::jsonb),
  ('business',     'max_custom_domains', '5'::jsonb),
  ('business',     'storage_mb',         '20480'::jsonb)
) as f (plan_code, key, value) on f.plan_code = p.code;
