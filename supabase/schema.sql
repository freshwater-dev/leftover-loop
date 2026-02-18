create extension if not exists pgcrypto;

create table if not exists public.neighborhoods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text not null,
  state text not null,
  country text not null default 'US',
  center_lat double precision not null,
  center_lng double precision not null,
  radius_miles double precision not null check (radius_miles > 0 and radius_miles <= 25),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (name, city, state)
);

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  neighborhood text not null default 'Unverified',
  neighborhood_id uuid references public.neighborhoods(id) on delete set null,
  neighborhood_verified boolean not null default false,
  onboarding_completed boolean not null default false,
  lat double precision,
  lng double precision,
  credits integer not null default 0 check (credits >= 0),
  verified_email boolean not null default false,
  verified_phone boolean not null default false,
  suspended boolean not null default false,
  is_admin boolean not null default false,
  verification_method text not null default 'none',
  neighborhood_checkin_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(user_id) on delete cascade,
  claimant_id uuid references public.profiles(user_id) on delete set null,
  neighborhood_id uuid not null references public.neighborhoods(id) on delete restrict,
  title text not null,
  notes text not null default '',
  servings integer not null check (servings > 0 and servings <= 20),
  lat double precision not null,
  lng double precision not null,
  status text not null default 'open' check (status in ('open', 'requested', 'claimed', 'completed', 'expired', 'removed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists public.listing_pickups (
  listing_id uuid primary key references public.listings(id) on delete cascade,
  address text not null
);

create index if not exists listings_owner_idx on public.listings(owner_id);
create index if not exists listings_claimant_idx on public.listings(claimant_id);
create index if not exists listings_status_idx on public.listings(status);
create index if not exists listings_neighborhood_idx on public.listings(neighborhood_id);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  reporter_id uuid not null references public.profiles(user_id) on delete cascade,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now()
);

create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  delta integer not null,
  listing_id uuid references public.listings(id) on delete set null,
  note text not null,
  created_at timestamptz not null default now()
);

insert into public.neighborhoods (name, city, state, center_lat, center_lng, radius_miles)
values
  ('Mission District', 'San Francisco', 'CA', 37.7599, -122.4148, 1.7),
  ('SoMa', 'San Francisco', 'CA', 37.7786, -122.4056, 1.2),
  ('Sunset', 'San Francisco', 'CA', 37.7534, -122.4941, 2.0),
  ('Downtown', 'Oakland', 'CA', 37.8044, -122.2712, 1.8)
on conflict (name, city, state) do nothing;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (user_id, display_name, verified_email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)),
    coalesce(new.email_confirmed_at is not null, false)
  )
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

create or replace function public.is_admin(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select is_admin from public.profiles where user_id = p_user_id), false);
$$;

create or replace function public.miles_between(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
)
returns double precision
language sql
immutable
as $$
  select
    3958.8 * acos(
      least(
        1,
        cos(radians(p_lat1)) * cos(radians(p_lat2)) * cos(radians(p_lng2) - radians(p_lng1)) +
        sin(radians(p_lat1)) * sin(radians(p_lat2))
      )
    );
$$;

create or replace function public.list_neighborhood_candidates(
  p_user_lat double precision,
  p_user_lng double precision,
  p_limit integer default 8
)
returns table (
  id uuid,
  name text,
  city text,
  state text,
  radius_miles double precision,
  distance_miles double precision,
  within_boundary boolean
)
language sql
security definer
set search_path = public
as $$
  select
    n.id,
    n.name,
    n.city,
    n.state,
    n.radius_miles,
    public.miles_between(p_user_lat, p_user_lng, n.center_lat, n.center_lng) as distance_miles,
    public.miles_between(p_user_lat, p_user_lng, n.center_lat, n.center_lng) <= n.radius_miles as within_boundary
  from public.neighborhoods n
  where n.active = true
  order by within_boundary desc, distance_miles asc
  limit greatest(1, least(coalesce(p_limit, 8), 25));
$$;

create or replace function public.verify_neighborhood_membership(
  p_neighborhood_id uuid,
  p_user_lat double precision,
  p_user_lng double precision
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_neighborhood public.neighborhoods%rowtype;
  v_distance double precision;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_neighborhood
  from public.neighborhoods
  where id = p_neighborhood_id and active = true;

  if not found then
    raise exception 'Neighborhood not found';
  end if;

  v_distance := public.miles_between(p_user_lat, p_user_lng, v_neighborhood.center_lat, v_neighborhood.center_lng);

  if v_distance > v_neighborhood.radius_miles then
    raise exception 'Location is outside this neighborhood geofence';
  end if;

  update public.profiles
  set
    neighborhood = v_neighborhood.name,
    neighborhood_id = v_neighborhood.id,
    neighborhood_verified = true,
    onboarding_completed = true,
    verification_method = 'geo_checkin',
    lat = p_user_lat,
    lng = p_user_lng,
    neighborhood_checkin_at = now()
  where user_id = v_user;
end;
$$;

create or replace function public.update_member_location(
  p_user_lat double precision,
  p_user_lng double precision
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_neighborhood public.neighborhoods%rowtype;
  v_distance double precision;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_profile from public.profiles where user_id = v_user;
  if not found then
    raise exception 'Profile not found';
  end if;

  if v_profile.neighborhood_id is null or not v_profile.neighborhood_verified then
    raise exception 'Neighborhood verification required';
  end if;

  select * into v_neighborhood from public.neighborhoods where id = v_profile.neighborhood_id and active = true;
  if not found then
    raise exception 'Neighborhood not found';
  end if;

  v_distance := public.miles_between(p_user_lat, p_user_lng, v_neighborhood.center_lat, v_neighborhood.center_lng);

  if v_distance > v_neighborhood.radius_miles then
    raise exception 'Location is outside your verified neighborhood geofence';
  end if;

  update public.profiles
  set lat = p_user_lat,
      lng = p_user_lng,
      neighborhood_checkin_at = now()
  where user_id = v_user;
end;
$$;

create or replace function public.list_nearby_listings(
  p_user_lat double precision,
  p_user_lng double precision,
  p_radius_miles double precision
)
returns table (
  id uuid,
  owner_id uuid,
  claimant_id uuid,
  title text,
  notes text,
  servings integer,
  status text,
  pickup_address text,
  lat double precision,
  lng double precision,
  expires_at timestamptz,
  owner_display_name text,
  distance_miles double precision
)
language sql
security definer
set search_path = public
as $$
  with viewer as (
    select auth.uid() as uid
  ), profile as (
    select neighborhood_id from public.profiles where user_id = (select uid from viewer)
  )
  select
    l.id,
    l.owner_id,
    l.claimant_id,
    l.title,
    l.notes,
    l.servings,
    l.status,
    case
      when l.status = 'claimed' and l.claimant_id = (select uid from viewer) then lp.address
      else null
    end as pickup_address,
    l.lat,
    l.lng,
    l.expires_at,
    p.display_name as owner_display_name,
    public.miles_between(p_user_lat, p_user_lng, l.lat, l.lng) as distance_miles
  from public.listings l
  join public.profiles p on p.user_id = l.owner_id
  left join public.listing_pickups lp on lp.listing_id = l.id
  where
    l.owner_id <> (select uid from viewer)
    and l.neighborhood_id = (select neighborhood_id from profile)
    and l.expires_at > now()
    and l.status in ('open', 'claimed', 'requested')
    and (l.status <> 'requested' or l.claimant_id = (select uid from viewer))
    and public.miles_between(p_user_lat, p_user_lng, l.lat, l.lng) <= p_radius_miles
  order by l.created_at desc;
$$;

create or replace function public.list_my_listings()
returns table (
  id uuid,
  owner_id uuid,
  claimant_id uuid,
  claimant_display_name text,
  title text,
  notes text,
  servings integer,
  status text,
  pickup_address text,
  created_at timestamptz,
  expires_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    l.id,
    l.owner_id,
    l.claimant_id,
    c.display_name as claimant_display_name,
    l.title,
    l.notes,
    l.servings,
    l.status,
    lp.address as pickup_address,
    l.created_at,
    l.expires_at
  from public.listings l
  left join public.listing_pickups lp on lp.listing_id = l.id
  left join public.profiles c on c.user_id = l.claimant_id
  where l.owner_id = auth.uid()
  order by l.created_at desc;
$$;

create or replace function public.list_my_claims()
returns table (
  id uuid,
  owner_id uuid,
  claimant_id uuid,
  owner_display_name text,
  title text,
  notes text,
  servings integer,
  status text,
  pickup_address text,
  created_at timestamptz,
  expires_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    l.id,
    l.owner_id,
    l.claimant_id,
    p.display_name as owner_display_name,
    l.title,
    l.notes,
    l.servings,
    l.status,
    case
      when l.status in ('claimed', 'completed') and l.claimant_id = auth.uid() then lp.address
      else null
    end as pickup_address,
    l.created_at,
    l.expires_at
  from public.listings l
  join public.profiles p on p.user_id = l.owner_id
  left join public.listing_pickups lp on lp.listing_id = l.id
  where l.claimant_id = auth.uid()
  order by l.created_at desc;
$$;

create or replace function public.list_admin_active_listings()
returns table (
  id uuid,
  owner_id uuid,
  claimant_id uuid,
  title text,
  notes text,
  servings integer,
  status text,
  pickup_address text,
  created_at timestamptz,
  expires_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    l.id,
    l.owner_id,
    l.claimant_id,
    l.title,
    l.notes,
    l.servings,
    l.status,
    lp.address as pickup_address,
    l.created_at,
    l.expires_at
  from public.listings l
  left join public.listing_pickups lp on lp.listing_id = l.id
  where public.is_admin(auth.uid())
    and l.status in ('open', 'requested', 'claimed')
  order by l.created_at desc;
$$;

create or replace function public.list_admin_reports()
returns table (
  id uuid,
  listing_id uuid,
  listing_title text,
  reporter_id uuid,
  reporter_display_name text,
  reason text,
  status text,
  created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    r.id,
    r.listing_id,
    l.title as listing_title,
    r.reporter_id,
    p.display_name as reporter_display_name,
    r.reason,
    r.status,
    r.created_at
  from public.reports r
  join public.listings l on l.id = r.listing_id
  join public.profiles p on p.user_id = r.reporter_id
  where public.is_admin(auth.uid())
    and r.status = 'open'
  order by r.created_at desc;
$$;

create or replace function public.request_claim(p_listing_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_listing public.listings%rowtype;
  v_credits integer;
  v_suspended boolean;
  v_neighborhood_id uuid;
  v_verified boolean;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_listing from public.listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found';
  end if;

  if v_listing.owner_id = v_user then
    raise exception 'Cannot claim your own listing';
  end if;

  if v_listing.status <> 'open' or v_listing.expires_at <= now() then
    raise exception 'Listing unavailable';
  end if;

  select credits, suspended, neighborhood_id, neighborhood_verified
  into v_credits, v_suspended, v_neighborhood_id, v_verified
  from public.profiles
  where user_id = v_user;

  if v_suspended then
    raise exception 'Suspended users cannot claim listings';
  end if;

  if not v_verified or v_neighborhood_id is null then
    raise exception 'Neighborhood verification required';
  end if;

  if v_neighborhood_id <> v_listing.neighborhood_id then
    raise exception 'Listing is outside your verified neighborhood';
  end if;

  if coalesce(v_credits, 0) < v_listing.servings then
    raise exception 'Not enough credits';
  end if;

  update public.listings
  set status = 'requested', claimant_id = v_user
  where id = p_listing_id;
end;
$$;

create or replace function public.expire_stale_listings()
returns void
language sql
security definer
set search_path = public
as $$
  update public.listings
  set status = 'expired', claimant_id = null
  where status in ('open', 'requested')
    and expires_at <= now();
$$;

create or replace function public.accept_claim(p_listing_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_listing public.listings%rowtype;
begin
  select * into v_listing from public.listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found';
  end if;

  if v_listing.owner_id <> v_user then
    raise exception 'Only owner can accept claim';
  end if;

  if v_listing.status <> 'requested' or v_listing.claimant_id is null then
    raise exception 'No pending claim';
  end if;

  update public.listings set status = 'claimed' where id = p_listing_id;
end;
$$;

create or replace function public.reject_claim(p_listing_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_listing public.listings%rowtype;
begin
  select * into v_listing from public.listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found';
  end if;

  if v_listing.owner_id <> v_user then
    raise exception 'Only owner can reject claim';
  end if;

  if v_listing.status <> 'requested' then
    raise exception 'Listing is not requested';
  end if;

  update public.listings set status = 'open', claimant_id = null where id = p_listing_id;
end;
$$;

create or replace function public.complete_claim(p_listing_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_listing public.listings%rowtype;
  v_claimant_credits integer;
begin
  select * into v_listing from public.listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found';
  end if;

  if v_listing.status <> 'claimed' then
    raise exception 'Listing is not claimed';
  end if;

  if v_listing.claimant_id <> v_user then
    raise exception 'Only claimant can complete pickup';
  end if;

  select credits into v_claimant_credits from public.profiles where user_id = v_listing.claimant_id for update;
  if coalesce(v_claimant_credits, 0) < v_listing.servings then
    raise exception 'Not enough credits to complete';
  end if;

  update public.profiles
  set credits = credits - v_listing.servings
  where user_id = v_listing.claimant_id;

  update public.profiles
  set credits = credits + v_listing.servings
  where user_id = v_listing.owner_id;

  update public.listings
  set status = 'completed'
  where id = p_listing_id;

  insert into public.credit_ledger (user_id, delta, listing_id, note)
  values
    (v_listing.claimant_id, -v_listing.servings, v_listing.id, 'Claimed food pickup'),
    (v_listing.owner_id, v_listing.servings, v_listing.id, 'Shared leftover servings');
end;
$$;

alter table public.neighborhoods enable row level security;
alter table public.profiles enable row level security;
alter table public.listings enable row level security;
alter table public.listing_pickups enable row level security;
alter table public.reports enable row level security;
alter table public.credit_ledger enable row level security;

drop policy if exists "neighborhoods_select_authenticated" on public.neighborhoods;
drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_update_self" on public.profiles;
drop policy if exists "profiles_update_self_or_admin" on public.profiles;
drop policy if exists "listings_select_authenticated" on public.listings;
drop policy if exists "listings_insert_self" on public.listings;
drop policy if exists "listings_update_owner_or_admin" on public.listings;
drop policy if exists "listing_pickups_owner_claimant_or_admin" on public.listing_pickups;
drop policy if exists "listing_pickups_insert_owner_or_admin" on public.listing_pickups;
drop policy if exists "listing_pickups_update_owner_or_admin" on public.listing_pickups;
drop policy if exists "reports_insert_self" on public.reports;
drop policy if exists "reports_select_own_or_admin" on public.reports;
drop policy if exists "reports_update_admin" on public.reports;
drop policy if exists "ledger_select_self_or_admin" on public.credit_ledger;

create policy "neighborhoods_select_authenticated"
on public.neighborhoods
for select
using (auth.role() = 'authenticated');

create policy "profiles_select_authenticated"
on public.profiles
for select
using (auth.role() = 'authenticated');

create policy "profiles_update_self_or_admin"
on public.profiles
for update
using (auth.uid() = user_id or public.is_admin(auth.uid()))
with check (auth.uid() = user_id or public.is_admin(auth.uid()));

create policy "listings_select_authenticated"
on public.listings
for select
using (auth.role() = 'authenticated');

create policy "listings_insert_self"
on public.listings
for insert
with check (auth.uid() = owner_id);

create policy "listings_update_owner_or_admin"
on public.listings
for update
using (auth.uid() = owner_id or public.is_admin(auth.uid()))
with check (auth.uid() = owner_id or public.is_admin(auth.uid()));

create policy "listing_pickups_owner_claimant_or_admin"
on public.listing_pickups
for select
using (
  exists (
    select 1
    from public.listings l
    where l.id = listing_pickups.listing_id
      and (
        l.owner_id = auth.uid()
        or public.is_admin(auth.uid())
        or (l.status in ('claimed', 'completed') and l.claimant_id = auth.uid())
      )
  )
);

create policy "listing_pickups_insert_owner_or_admin"
on public.listing_pickups
for insert
with check (
  exists (
    select 1
    from public.listings l
    where l.id = listing_pickups.listing_id
      and (l.owner_id = auth.uid() or public.is_admin(auth.uid()))
  )
);

create policy "listing_pickups_update_owner_or_admin"
on public.listing_pickups
for update
using (
  exists (
    select 1
    from public.listings l
    where l.id = listing_pickups.listing_id
      and (l.owner_id = auth.uid() or public.is_admin(auth.uid()))
  )
)
with check (
  exists (
    select 1
    from public.listings l
    where l.id = listing_pickups.listing_id
      and (l.owner_id = auth.uid() or public.is_admin(auth.uid()))
  )
);

create policy "reports_insert_self"
on public.reports
for insert
with check (auth.uid() = reporter_id);

create policy "reports_select_own_or_admin"
on public.reports
for select
using (auth.uid() = reporter_id or public.is_admin(auth.uid()));

create policy "reports_update_admin"
on public.reports
for update
using (public.is_admin(auth.uid()))
with check (public.is_admin(auth.uid()));

create policy "ledger_select_self_or_admin"
on public.credit_ledger
for select
using (auth.uid() = user_id or public.is_admin(auth.uid()));

grant execute on function public.list_neighborhood_candidates(double precision, double precision, integer) to authenticated;
grant execute on function public.verify_neighborhood_membership(uuid, double precision, double precision) to authenticated;
grant execute on function public.update_member_location(double precision, double precision) to authenticated;
grant execute on function public.list_nearby_listings(double precision, double precision, double precision) to authenticated;
grant execute on function public.list_my_listings() to authenticated;
grant execute on function public.list_my_claims() to authenticated;
grant execute on function public.list_admin_active_listings() to authenticated;
grant execute on function public.list_admin_reports() to authenticated;
grant execute on function public.expire_stale_listings() to authenticated;
grant execute on function public.request_claim(uuid) to authenticated;
grant execute on function public.accept_claim(uuid) to authenticated;
grant execute on function public.reject_claim(uuid) to authenticated;
grant execute on function public.complete_claim(uuid) to authenticated;
