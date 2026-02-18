"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function verifyNeighborhood(formData: FormData) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  const neighborhoodId = String(formData.get("neighborhood_id") || "");
  const lat = Number(formData.get("lat"));
  const lng = Number(formData.get("lng"));

  if (!neighborhoodId || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    redirect("/onboarding?error=Provide%20valid%20location%20and%20choose%20a%20neighborhood");
  }

  const { error } = await supabase.rpc("verify_neighborhood_membership", {
    p_neighborhood_id: neighborhoodId,
    p_user_lat: lat,
    p_user_lng: lng,
  });

  if (error) {
    redirect(`/onboarding?lat=${lat}&lng=${lng}&error=${encodeURIComponent(error.message)}`);
  }

  redirect("/dashboard");
}
