// Fieldtrace: email a person an invite to set their password.
// POST { member_id, redirect_to, vendor? } with the manager's (or DS Technical's, vendor: true) sign-in token.
// 1. As the manager: public.mark_invited() checks they may invite this person and records it (audit trail).
// 2. As the server: Supabase Auth sends the invite email. If the person already has an account
//    in this project, no email is needed — they sign in with it and are linked automatically.
import { createClient } from "npm:@supabase/supabase-js@2";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader) return json({ error: "Sign in first." }, 401);
  let body: { member_id?: string; redirect_to?: string; vendor?: boolean };
  try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  if (!body.member_id) return json({ error: "Who to invite?" }, 400);

  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  // DS Technical inviting a new customer's admin, or a manager inviting their own people.
  const { data: email, error } = await asCaller.rpc(body.vendor ? "vendor_mark_invited" : "mark_invited", { p_member: body.member_id });
  if (error || !email) return json({ error: error?.message ?? "Not allowed." }, 403);

  let redirectTo: string | undefined;
  try { const u = new URL(String(body.redirect_to)); if (u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1") redirectTo = u.toString(); } catch { /* use the project's site URL */ }

  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { error: e2 } = await admin.auth.admin.inviteUserByEmail(String(email), { redirectTo, data: { app: "fieldtrace" } });
  if (e2) {
    if (/already|registered|exists/i.test(e2.message)) return json({ status: "exists" });
    console.error("invite failed", e2.message);
    return json({ error: "The invite email couldn't be sent. Try again shortly." }, 502);
  }
  return json({ status: "sent" });
});
