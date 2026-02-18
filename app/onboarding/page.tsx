import { redirect } from "next/navigation";
import { verifyNeighborhood } from "@/app/onboarding/actions";
import { createClient } from "@/lib/supabase/server";

type OnboardingProps = {
  searchParams?: {
    lat?: string | string[];
    lng?: string | string[];
    error?: string | string[];
  };
};

function first(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function OnboardingPage({ searchParams }: OnboardingProps) {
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

  if (profile.onboarding_completed && profile.neighborhood_verified && profile.neighborhood_id) {
    redirect("/dashboard");
  }

  const rawLat = first(searchParams?.lat);
  const rawLng = first(searchParams?.lng);
  const lat = Number(rawLat || profile.lat || "");
  const lng = Number(rawLng || profile.lng || "");
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  const { data: nearby } = hasCoords
    ? await supabase.rpc("list_neighborhood_candidates", {
        p_user_lat: lat,
        p_user_lng: lng,
        p_limit: 8,
      })
    : { data: [] as any[] };

  const eligible = (nearby || []).filter((n: any) => n.within_boundary);
  const error = first(searchParams?.error);

  return (
    <main className="container stack">
      <section className="panel stack">
        <h1>Neighborhood Verification</h1>
        <p className="subtle">
          To keep exchanges local and safe, verify your account inside a supported neighborhood geofence.
        </p>
        {error ? <p className="warn">{decodeURIComponent(error)}</p> : null}
      </section>

      <section className="panel stack">
        <h2>1) Set Current Location</h2>
        <form method="get" className="grid-2">
          <input name="lat" type="number" step="0.000001" defaultValue={hasCoords ? lat : undefined} required />
          <input name="lng" type="number" step="0.000001" defaultValue={hasCoords ? lng : undefined} required />
          <button type="submit">Find Nearby Neighborhoods</button>
        </form>
      </section>

      <section className="panel stack">
        <h2>2) Verify Membership</h2>
        {!hasCoords ? <p className="subtle">Enter coordinates first to load geofenced neighborhoods.</p> : null}
        {hasCoords && eligible.length === 0 ? (
          <p className="warn">No neighborhood geofence contains this location yet.</p>
        ) : null}

        {hasCoords && eligible.length > 0 ? (
          <form action={verifyNeighborhood} className="stack">
            <input type="hidden" name="lat" value={lat} />
            <input type="hidden" name="lng" value={lng} />
            <select name="neighborhood_id" required>
              <option value="">Select neighborhood</option>
              {eligible.map((n: any) => (
                <option key={n.id} value={n.id}>
                  {n.name}, {n.city} ({n.distance_miles.toFixed(2)} mi from center)
                </option>
              ))}
            </select>
            <button type="submit">Verify and Continue</button>
          </form>
        ) : null}

        {(nearby || []).length > 0 ? (
          <ul className="list">
            {(nearby || []).map((n: any) => (
              <li key={n.id}>
                <strong>
                  {n.name}, {n.city}
                </strong>
                <p className="subtle">
                  Radius: {n.radius_miles} mi • Distance: {n.distance_miles.toFixed(2)} mi •
                  {n.within_boundary ? " inside geofence" : " outside geofence"}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </main>
  );
}
