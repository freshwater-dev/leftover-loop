import { redirect } from "next/navigation";
import AuthForms from "@/app/auth-forms";
import { createClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect("/dashboard");
  }

  return (
    <main className="container stack">
      <section className="panel stack">
        <h1>Leftover Loop</h1>
        <p className="subtle">
          Proximity-based neighborhood food sharing with geofenced onboarding. Earn one credit per serving shared, spend credits to claim meals.
        </p>
      </section>
      <AuthForms />
    </main>
  );
}
