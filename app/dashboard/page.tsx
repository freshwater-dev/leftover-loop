import { redirect } from "next/navigation";
import { signOut } from "@/app/auth/actions";
import {
  acceptClaim,
  completeClaim,
  createListing,
  rejectClaim,
  removeListing,
  reportListing,
  requestClaim,
  resolveReport,
  toggleSuspendUser,
  updateLocation,
} from "@/app/dashboard/actions";
import { createClient } from "@/lib/supabase/server";

function statusLabel(status: string) {
  switch (status) {
    case "open":
      return "Open";
    case "requested":
      return "Requested";
    case "claimed":
      return "Claimed";
    case "completed":
      return "Completed";
    case "expired":
      return "Expired";
    case "removed":
      return "Removed";
    default:
      return status;
  }
}

type DashboardProps = {
  searchParams?: {
    radius?: string | string[];
  };
};

export default async function DashboardPage({ searchParams }: DashboardProps) {
  const rawRadius = Array.isArray(searchParams?.radius) ? searchParams?.radius[0] : searchParams?.radius;
  const radiusValue = Number(rawRadius || "2");
  const radius = [0.5, 1, 2, 5].includes(radiusValue) ? radiusValue : 2;

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  const { data: profile } = await supabase.from("profiles").select("*").eq("user_id", user.id).single();
  if (!profile) {
    redirect("/");
  }
  if (!profile.onboarding_completed || !profile.neighborhood_verified || !profile.neighborhood_id) {
    redirect("/onboarding");
  }

  const baseLat = typeof profile.lat === "number" ? profile.lat : 37.7749;
  const baseLng = typeof profile.lng === "number" ? profile.lng : -122.4194;

  await supabase.rpc("expire_stale_listings");

  const { data: nearbyListings } = await supabase.rpc("list_nearby_listings", {
    p_radius_miles: radius,
    p_user_lat: baseLat,
    p_user_lng: baseLng,
  });

  const { data: myListings } = await supabase.rpc("list_my_listings");

  const { data: myClaims } = await supabase.rpc("list_my_claims");

  const { data: reports } = profile.is_admin
    ? await supabase.rpc("list_admin_reports")
    : { data: [] as any[] };

  const { data: allUsers } = profile.is_admin
    ? await supabase.from("profiles").select("*").order("created_at", { ascending: false })
    : { data: [] as any[] };

  const { data: moderatedListings } = profile.is_admin
    ? await supabase.rpc("list_admin_active_listings")
    : { data: [] as any[] };

  return (
    <main className="container stack">
      <header className="panel topbar">
        <div className="stack" style={{ gap: "0.2rem" }}>
          <h1>Leftover Loop</h1>
          <p className="subtle">
            {profile.display_name} • {profile.neighborhood} • {profile.credits} credits
          </p>
          <p className="good">Neighborhood verified</p>
        </div>
        <form action={signOut}>
          <button type="submit" className="secondary">
            Sign Out
          </button>
        </form>
      </header>

      <section className="grid-2">
        <article className="panel stack">
          <h2>Post Leftovers</h2>
          <form action={createListing}>
            <input name="title" required placeholder="Food name" />
            <textarea name="notes" maxLength={250} placeholder="Allergens, pickup time, etc." />
            <input name="servings" type="number" min={1} max={20} required placeholder="Servings" />
            <input
              name="pickup_address"
              required
              placeholder="Pickup address (shared only after acceptance)"
            />
            <div className="grid-2">
              <input name="lat" type="number" defaultValue={baseLat} step="0.000001" required />
              <input name="lng" type="number" defaultValue={baseLng} step="0.000001" required />
            </div>
            <button type="submit">Share Food</button>
          </form>
        </article>

        <article className="panel stack">
          <h2>Location & Radius</h2>
          <form action={updateLocation}>
            <div className="grid-2">
              <input name="lat" type="number" defaultValue={baseLat} step="0.000001" required />
              <input name="lng" type="number" defaultValue={baseLng} step="0.000001" required />
            </div>
            <button type="submit" className="secondary">
              Update Base Location
            </button>
          </form>
          <form method="get" className="inline">
            <label htmlFor="radius">Nearby feed radius</label>
            <select id="radius" name="radius" defaultValue={String(radius)}>
              <option value="0.5">0.5 miles</option>
              <option value="1">1 mile</option>
              <option value="2">2 miles</option>
              <option value="5">5 miles</option>
            </select>
            <button type="submit" className="secondary">
              Apply
            </button>
          </form>
        </article>
      </section>

      <section className="panel stack">
        <div className="inline">
          <h2>Nearby Food</h2>
          <span className="badge">Proximity-based</span>
        </div>
        <ul className="list">
          {(nearbyListings || []).map((listing: any) => (
            <li key={listing.id} className="stack" style={{ gap: "0.45rem" }}>
              <strong>{listing.title}</strong>
              <p className="subtle">
                {listing.owner_display_name} • {listing.distance_miles.toFixed(2)} miles • {listing.servings} servings
              </p>
              <p>{listing.notes || "No notes"}</p>
              <p className="subtle">Status: {statusLabel(listing.status)}</p>

              {listing.status === "open" ? (
                <div className="inline">
                  <form action={requestClaim}>
                    <input type="hidden" name="listing_id" value={listing.id} />
                    <button type="submit" className="secondary">
                      Request Claim
                    </button>
                  </form>
                  <form action={reportListing}>
                    <input type="hidden" name="listing_id" value={listing.id} />
                    <input type="hidden" name="reason" value="Safety concern" />
                    <button type="submit" className="warn">
                      Report
                    </button>
                  </form>
                </div>
              ) : null}

              {listing.status === "claimed" && listing.claimant_id === user.id ? (
                <div className="stack" style={{ gap: "0.45rem" }}>
                  <p className="good">Accepted. Pickup: {listing.pickup_address}</p>
                  <form action={completeClaim}>
                    <input type="hidden" name="listing_id" value={listing.id} />
                    <button type="submit">Mark Picked Up</button>
                  </form>
                </div>
              ) : null}

              {listing.status === "requested" && listing.claimant_id === user.id ? (
                <p className="warn">Pending owner approval.</p>
              ) : null}
            </li>
          ))}
          {nearbyListings && nearbyListings.length === 0 ? <li>No listings in this radius.</li> : null}
        </ul>
      </section>

      <section className="grid-2">
        <article className="panel stack">
          <h2>My Listings</h2>
          <ul className="list">
            {(myListings || []).map((listing: any) => (
              <li key={listing.id} className="stack" style={{ gap: "0.45rem" }}>
                <strong>{listing.title}</strong>
                <p className="subtle">
                  {listing.servings} servings • {statusLabel(listing.status)}
                </p>
                {listing.claimant_display_name ? (
                  <p className="subtle">Claimant: {listing.claimant_display_name}</p>
                ) : null}

                {listing.status === "requested" ? (
                  <div className="inline">
                    <form action={acceptClaim}>
                      <input type="hidden" name="listing_id" value={listing.id} />
                      <button type="submit">Accept</button>
                    </form>
                    <form action={rejectClaim}>
                      <input type="hidden" name="listing_id" value={listing.id} />
                      <button type="submit" className="secondary">
                        Reject
                      </button>
                    </form>
                  </div>
                ) : null}

                {listing.status === "open" ? (
                  <form action={removeListing}>
                    <input type="hidden" name="listing_id" value={listing.id} />
                    <button type="submit" className="warn">
                      Remove
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </article>

        <article className="panel stack">
          <h2>My Claims</h2>
          <ul className="list">
            {(myClaims || []).map((listing: any) => (
              <li key={listing.id}>
                <strong>{listing.title}</strong>
                <p className="subtle">From: {listing.owner_display_name}</p>
                <p className="subtle">{statusLabel(listing.status)}</p>
                {listing.status === "claimed" || listing.status === "completed" ? (
                  <p className="good">Pickup: {listing.pickup_address}</p>
                ) : null}
              </li>
            ))}
            {myClaims && myClaims.length === 0 ? <li>No claims yet.</li> : null}
          </ul>
        </article>
      </section>

      {profile.is_admin ? (
        <section className="panel stack">
          <h2>Admin Dashboard</h2>
          <div className="grid-3">
            <article className="stack">
              <h3>Reports</h3>
              <ul className="list">
                {(reports || []).map((report: any) => (
                  <li key={report.id}>
                    <p>
                      <strong>{report.reason}</strong>
                    </p>
                    <p className="subtle">
                      Listing: {report.listing_title} • Reporter: {report.reporter_display_name}
                    </p>
                    <form action={resolveReport}>
                      <input type="hidden" name="report_id" value={report.id} />
                      <button type="submit" className="secondary">
                        Resolve
                      </button>
                    </form>
                  </li>
                ))}
                {reports && reports.length === 0 ? <li>No open reports.</li> : null}
              </ul>
            </article>

            <article className="stack">
              <h3>Users</h3>
              <ul className="list">
                {(allUsers || []).map((u: any) => (
                  <li key={u.user_id}>
                    <p>
                      <strong>{u.display_name}</strong>
                    </p>
                    <p className="subtle">
                      {u.neighborhood} • {u.credits} credits
                    </p>
                    <form action={toggleSuspendUser}>
                      <input type="hidden" name="user_id" value={u.user_id} />
                      <input type="hidden" name="suspended" value={String(u.suspended)} />
                      <button type="submit" className={u.suspended ? "secondary" : "warn"}>
                        {u.suspended ? "Unsuspend" : "Suspend"}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </article>

            <article className="stack">
              <h3>Moderation</h3>
              <ul className="list">
                {(moderatedListings || []).map((listing: any) => (
                  <li key={listing.id}>
                    <p>
                      <strong>{listing.title}</strong>
                    </p>
                    <p className="subtle">{statusLabel(listing.status)}</p>
                    <form action={removeListing}>
                      <input type="hidden" name="listing_id" value={listing.id} />
                      <button type="submit" className="warn">
                        Remove Listing
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </article>
          </div>
        </section>
      ) : null}
    </main>
  );
}
