-- ADR 0024, stage 1: global guest accounts, mandatory at booking, and the guest's own view of their bookings.
--
-- A guest account is a Supabase Auth user with one row in `guest_accounts`. It has no membership and no role, and it
-- never reaches the owner panel or the platform panel. Each organization still sees only its own `guests` rows.

-- ------------------------------------------------------------ reserved subdomain for the guest host
-- Same list as src/config/brand.ts plus 'cuenta' (the guest panel lives at cuenta.<domain>).
alter table public.property_sites drop constraint property_sites_subdomain_check;
alter table public.property_sites add constraint property_sites_subdomain_check
  check (subdomain ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'
         and subdomain not in ('app', 'admin', 'www', 'api', 'mail', 'smtp', 'ftp', 'status', 'docs', 'help', 'support',
                               'blog', 'static', 'assets', 'cdn', 'auth', 'login', 'staging', 'dev', 'platform', 'cuenta'));

-- ------------------------------------------------------------ guest_accounts
create table public.guest_accounts (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  first_name text not null check (length(btrim(first_name)) between 1 and 60),
  last_name  text not null check (length(btrim(last_name)) between 1 and 60),
  phone      text not null check (length(btrim(phone)) between 3 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.guest_accounts enable row level security;
revoke all on public.guest_accounts from anon, authenticated;
-- A guest reads and edits only their own row. Rows are created by create_guest_account(), never inserted directly.
grant select on public.guest_accounts to authenticated;
grant update (first_name, last_name, phone) on public.guest_accounts to authenticated;
create policy guest_accounts_select on public.guest_accounts for select to authenticated
  using (user_id = (select auth.uid()));
create policy guest_accounts_update on public.guest_accounts for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create trigger guest_accounts_set_updated_at before update on public.guest_accounts
  for each row execute function private.set_updated_at();

-- ------------------------------------------------------------ link from the per-organization guest row
alter table public.guests add column guest_account_id uuid references public.guest_accounts (user_id) on delete set null;
create index guests_account_idx on public.guests (guest_account_id) where guest_account_id is not null;

-- ------------------------------------------------------------ create the account row after the email is verified
-- The data comes from the person's own sign-up metadata. Idempotent. Refuses panel users and the platform owner:
-- an owner account never doubles as a guest account (rules 12 and 13).
create or replace function public.create_guest_account()
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  u auth.users;
  meta jsonb;
  v_first text;
  v_last text;
  v_phone text;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  select * into u from auth.users where id = uid;
  if not found or u.email_confirmed_at is null then
    raise exception 'email_not_verified' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.guest_accounts where user_id = uid) then
    return;
  end if;
  if exists (select 1 from public.platform_owner where user_id = uid)
     or exists (select 1 from public.memberships where user_id = uid) then
    raise exception 'panel_user_cannot_be_guest' using errcode = 'P0001';
  end if;
  meta := coalesce(u.raw_user_meta_data, '{}'::jsonb);
  v_first := btrim(coalesce(meta ->> 'first_name', ''));
  v_last := btrim(coalesce(meta ->> 'last_name', ''));
  v_phone := btrim(coalesce(meta ->> 'phone', ''));
  if length(v_first) not between 1 and 60 or length(v_last) not between 1 and 60 or length(v_phone) not between 3 and 40 then
    raise exception 'invalid_guest' using errcode = 'P0001';
  end if;
  insert into public.guest_accounts (user_id, first_name, last_name, phone) values (uid, v_first, v_last, v_phone);
end $$;

-- ------------------------------------------------------------ booking requires a verified guest account
-- The guest's name, phone and email come from the account, never from the request. It reuses the public booking
-- function (same validation, same hold) and links the new `guests` row to the account.
create or replace function public.account_create_booking(
  p_subdomain text, p_unit_type_id uuid, p_check_in date, p_check_out date, p_guests integer, p_method text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  acc public.guest_accounts;
  mail text;
  result jsonb;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  select * into acc from public.guest_accounts where user_id = uid;
  if not found then
    raise exception 'guest_account_required' using errcode = 'P0001';
  end if;
  select lower(u.email) into mail from auth.users u where u.id = uid and u.email_confirmed_at is not null;
  if mail is null then
    raise exception 'email_not_verified' using errcode = 'P0001';
  end if;

  result := public.site_create_booking(p_subdomain, p_unit_type_id, p_check_in, p_check_out, p_guests,
                                       btrim(acc.first_name) || ' ' || btrim(acc.last_name), acc.phone, mail, p_method);

  update public.guests set guest_account_id = uid
   where id = (select b.guest_id from public.bookings b where b.id = (result ->> 'booking_id')::uuid);
  return result;
end $$;

-- ------------------------------------------------------------ the guest's own bookings
-- Reads across organizations, but only the rows linked to the caller's account. Nobody else can call it for them.
create or replace function public.my_guest_bookings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.row order by x.check_in desc, x.created_at desc), '[]'::jsonb)
    from (
      select b.check_in, b.created_at,
             jsonb_build_object(
               'id', b.id, 'code', b.code,
               'status', case when b.status = 'pending_payment' and b.hold_expires_at <= now() then 'expired' else b.status end,
               'check_in', b.check_in, 'check_out', b.check_out, 'guests', b.guests_count,
               'total_minor', b.total_minor, 'paid_minor', private.booking_paid(b.id), 'currency', b.currency,
               'property_name', p.name, 'unit_type_name', t.name) as row
        from public.bookings b
        join public.guests g on g.organization_id = b.organization_id and g.id = b.guest_id
        join public.properties p on p.id = b.property_id
        join public.unit_types t on t.id = b.unit_type_id
       where g.guest_account_id = (select auth.uid())
    ) x
$$;

create or replace function public.my_guest_booking(p_booking_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'id', b.id, 'code', b.code,
           'status', case when b.status = 'pending_payment' and b.hold_expires_at <= now() then 'expired' else b.status end,
           'check_in', b.check_in, 'check_out', b.check_out, 'guests', b.guests_count,
           'total_minor', b.total_minor, 'paid_minor', private.booking_paid(b.id), 'currency', b.currency,
           'property_name', p.name, 'unit_type_name', t.name,
           'pay_method', b.pay_method, 'timezone', p.timezone,
           'hold_expires_at', case when b.status = 'pending_payment' and b.hold_expires_at > now() then b.hold_expires_at end,
           'subdomain', s.subdomain,
           'address', nullif(btrim(coalesce(s.content -> 'contact' ->> 'address', '')), ''),
           'whatsapp', nullif(btrim(coalesce(s.content -> 'contact' ->> 'whatsapp', '')), ''),
           'nights', (select coalesce(jsonb_agg(jsonb_build_object('night', n.night, 'price_minor', n.price_minor)
                                                order by n.night), '[]'::jsonb)
                        from public.booking_nights n where n.booking_id = b.id))
    from public.bookings b
    join public.guests g on g.organization_id = b.organization_id and g.id = b.guest_id
    join public.properties p on p.id = b.property_id
    join public.unit_types t on t.id = b.unit_type_id
    left join public.property_sites s on s.property_id = b.property_id
   where b.id = p_booking_id and g.guest_account_id = (select auth.uid())
$$;

-- ------------------------------------------------------------ grants
-- Booking now needs an account: the anonymous function can no longer be called from outside. The account function
-- calls it with the owner's rights.
revoke all on function public.site_create_booking(text, uuid, date, date, integer, text, text, text, text) from public, anon, authenticated;

revoke all on function public.create_guest_account() from public, anon;
revoke all on function public.account_create_booking(text, uuid, date, date, integer, text) from public, anon;
revoke all on function public.my_guest_bookings() from public, anon;
revoke all on function public.my_guest_booking(uuid) from public, anon;
grant execute on function public.create_guest_account() to authenticated;
grant execute on function public.account_create_booking(text, uuid, date, date, integer, text) to authenticated;
grant execute on function public.my_guest_bookings() to authenticated;
grant execute on function public.my_guest_booking(uuid) to authenticated;
