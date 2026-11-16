import "server-only";
import { cache } from "react";
import { createGuestClient } from "@/lib/supabase/guest";

export type GuestSession = {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
};

/**
 * The signed-in guest, resolved from the guest session cookie only. Null when nobody is signed in, when the email
 * is not verified, or when the user has no guest account row (for example a panel user's session).
 */
export const getGuest = cache(async (): Promise<GuestSession | null> => {
  const supabase = await createGuestClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email || !user.email_confirmed_at) return null;
  const { data } = await supabase.from("guest_accounts").select("first_name, last_name, phone").eq("user_id", user.id).maybeSingle();
  if (!data) return null;
  return { userId: user.id, email: user.email, firstName: data.first_name, lastName: data.last_name, phone: data.phone };
});

export type MyBooking = {
  id: string;
  code: string;
  status: "confirmed" | "pending_payment" | "checked_in" | "checked_out" | "cancelled" | "expired";
  check_in: string;
  check_out: string;
  guests: number;
  total_minor: number;
  paid_minor: number;
  currency: string;
  property_name: string;
  unit_type_name: string;
};

export type MyBookingDetail = MyBooking & {
  pay_method: "mercadopago" | "transfer" | null;
  timezone: string;
  hold_expires_at: string | null;
  subdomain: string | null;
  address: string | null;
  whatsapp: string | null;
  nights: { night: string; price_minor: number }[];
};

export async function listMyBookings(): Promise<MyBooking[]> {
  const supabase = await createGuestClient();
  const { data } = await supabase.rpc("my_guest_bookings");
  return (data as MyBooking[] | null) ?? [];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getMyBooking(id: string): Promise<MyBookingDetail | null> {
  if (!UUID.test(id)) return null;
  const supabase = await createGuestClient();
  const { data } = await supabase.rpc("my_guest_booking", { p_booking_id: id });
  return (data as MyBookingDetail | null) ?? null;
}
