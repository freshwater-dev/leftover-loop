"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

function milesBetween(aLat: number, aLng: number, bLat: number, bLng: number) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const aa = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
}

async function getCurrentUserAndProfile() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("user_id", user.id)
    .single();

  if (error || !profile) {
    throw new Error("Profile not found. Did you run the Supabase schema setup?");
  }

  return { supabase, user, profile };
}

export async function updateLocation(formData: FormData) {
  const { supabase, profile } = await getCurrentUserAndProfile();
  const lat = Number(formData.get("lat"));
  const lng = Number(formData.get("lng"));

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (!profile.neighborhood_verified || !profile.neighborhood_id) return;

  await supabase.rpc("update_member_location", {
    p_user_lat: lat,
    p_user_lng: lng,
  });
  revalidatePath("/dashboard");
}

export async function createListing(formData: FormData) {
  const { supabase, user, profile } = await getCurrentUserAndProfile();

  if (profile.suspended || !profile.neighborhood_verified || !profile.neighborhood_id) return;

  const title = String(formData.get("title") || "").trim();
  const notes = String(formData.get("notes") || "").trim();
  const servings = Number(formData.get("servings"));
  const pickupAddress = String(formData.get("pickup_address") || "").trim();
  const lat = Number(formData.get("lat"));
  const lng = Number(formData.get("lng"));

  if (!title || !pickupAddress || !Number.isInteger(servings) || servings < 1) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

  const { data: neighborhood } = await supabase
    .from("neighborhoods")
    .select("center_lat, center_lng, radius_miles")
    .eq("id", profile.neighborhood_id)
    .single();

  if (!neighborhood) return;

  const listingDistance = milesBetween(lat, lng, neighborhood.center_lat, neighborhood.center_lng);
  if (listingDistance > neighborhood.radius_miles) return;

  const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

  const { data: listing, error } = await supabase
    .from("listings")
    .insert({
      owner_id: user.id,
      title,
      notes,
      servings,
      lat,
      lng,
      neighborhood_id: profile.neighborhood_id,
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (error || !listing) return;

  await supabase.from("listing_pickups").insert({
    listing_id: listing.id,
    address: pickupAddress,
  });

  revalidatePath("/dashboard");
}

export async function requestClaim(formData: FormData) {
  const { supabase } = await getCurrentUserAndProfile();
  const listingId = String(formData.get("listing_id") || "");
  if (!listingId) return;
  await supabase.rpc("request_claim", { p_listing_id: listingId });
  revalidatePath("/dashboard");
}

export async function acceptClaim(formData: FormData) {
  const { supabase } = await getCurrentUserAndProfile();
  const listingId = String(formData.get("listing_id") || "");
  if (!listingId) return;
  await supabase.rpc("accept_claim", { p_listing_id: listingId });
  revalidatePath("/dashboard");
}

export async function rejectClaim(formData: FormData) {
  const { supabase } = await getCurrentUserAndProfile();
  const listingId = String(formData.get("listing_id") || "");
  if (!listingId) return;
  await supabase.rpc("reject_claim", { p_listing_id: listingId });
  revalidatePath("/dashboard");
}

export async function completeClaim(formData: FormData) {
  const { supabase } = await getCurrentUserAndProfile();
  const listingId = String(formData.get("listing_id") || "");
  if (!listingId) return;
  await supabase.rpc("complete_claim", { p_listing_id: listingId });
  revalidatePath("/dashboard");
}

export async function reportListing(formData: FormData) {
  const { supabase, user } = await getCurrentUserAndProfile();
  const listingId = String(formData.get("listing_id") || "");
  const reason = String(formData.get("reason") || "Safety concern").trim();
  if (!listingId) return;

  await supabase.from("reports").insert({
    listing_id: listingId,
    reporter_id: user.id,
    reason,
  });

  revalidatePath("/dashboard");
}

export async function removeListing(formData: FormData) {
  const { supabase, user, profile } = await getCurrentUserAndProfile();
  const listingId = String(formData.get("listing_id") || "");
  if (!listingId) return;

  if (profile.is_admin) {
    await supabase.from("listings").update({ status: "removed" }).eq("id", listingId);
  } else {
    await supabase
      .from("listings")
      .update({ status: "removed" })
      .eq("id", listingId)
      .eq("owner_id", user.id);
  }

  revalidatePath("/dashboard");
}

export async function resolveReport(formData: FormData) {
  const { supabase, profile } = await getCurrentUserAndProfile();
  if (!profile.is_admin) return;

  const reportId = String(formData.get("report_id") || "");
  if (!reportId) return;

  await supabase.from("reports").update({ status: "closed" }).eq("id", reportId);
  revalidatePath("/dashboard");
}

export async function toggleSuspendUser(formData: FormData) {
  const { supabase, profile } = await getCurrentUserAndProfile();
  if (!profile.is_admin) return;

  const userId = String(formData.get("user_id") || "");
  const suspended = String(formData.get("suspended") || "") === "true";
  if (!userId) return;

  await supabase.from("profiles").update({ suspended: !suspended }).eq("user_id", userId);
  revalidatePath("/dashboard");
}
