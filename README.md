# Leftover Loop (Next.js + Supabase)

This is a real auth + database version of the leftover sharing MVP.

## Stack
- Next.js (App Router)
- Supabase Auth
- Supabase Postgres (tables, RLS, RPC functions)

## Features implemented
- Email/password signup and sign-in.
- Auto profile creation on signup.
- Geofenced onboarding flow (`/onboarding`) with neighborhood verification.
- Neighborhood-scoped matching (users can only interact within verified neighborhood).
- Proximity feed based on your saved lat/lng and radius miles.
- Serving-based credits (1 serving = 1 credit).
- Claim lifecycle: `open -> requested -> claimed -> completed`.
- Pickup address visible only after owner accepts.
- 3-day max expiry (`expires_at`).
- Reporting + admin moderation controls.
- Admin user suspension controls.
- Geofence-safe location updates (must remain inside verified neighborhood radius).

## Setup
1. Create a Supabase project.
2. In Supabase SQL Editor, run `/Users/mikelaz/Desktop/leftovers/supabase/schema.sql`.
3. In Supabase Auth settings, ensure email/password auth is enabled.
4. Create `.env.local` from `.env.example`:

```bash
cp .env.example .env.local
```

Set:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

5. Install and run:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Geofence onboarding behavior
- New users must verify into one of the seeded neighborhoods before dashboard access.
- Seeded neighborhoods are inserted in SQL (`Mission District`, `SoMa`, `Sunset`, `Downtown Oakland`) and can be edited in `public.neighborhoods`.
- Membership verification checks the entered coordinates against the neighborhood radius.

## Mark first admin
After creating an account, run this SQL (replace email):

```sql
update public.profiles
set is_admin = true
where user_id = (
  select id from auth.users where email = 'you@domain.com'
);
```

## Notes
- Existing prototype files (`index.html`, `styles.css`, `app.js`) are kept for reference but are not used by the Next app.
- Credit transfers are executed in Postgres RPC (`complete_claim`) for consistency.
- If you previously ran an older schema, use a fresh Supabase project (or reset DB) before applying this schema, because neighborhood/geofence tables and profile fields changed.
