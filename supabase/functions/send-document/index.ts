// Fieldtrace: email a client a private link to an issued report, sent quote or issued invoice.
// POST { kind: 'report'|'quote'|'invoice', id, to: string[], cc?: string[], message?, days?, app_url } with the sender's sign-in token.
// 1. As the sender: public.create_document_link() checks they may share it and creates the link (audit trail).
// 2. If an email provider is configured (RESEND_API_KEY + FT_EMAIL_FROM), the email goes out with the sender as reply-to,
//    and public.record_document_send() records who it went to and whether it was accepted.
//    Without a provider: { status: 'not_configured', url } so the sender can copy the link.
import { createClient } from "npm:@supabase/supabase-js@2";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info, x-app-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const NOUN: Record<string, string> = { report: "Report", quote: "Quote", invoice: "Invoice" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader) return json({ error: "Sign in first." }, 401);
  let b: { kind?: string; id?: string; to?: string[]; cc?: string[]; message?: string | null; days?: number; app_url?: string };
  try { b = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  const to = (b.to ?? []).map(String).map((e) => e.trim()).filter(Boolean), cc = (b.cc ?? []).map(String).map((e) => e.trim()).filter(Boolean);
  if (!to.length || to.length + cc.length > 10 || [...to, ...cc].some((e) => !EMAIL.test(e))) return json({ error: "Check the email addresses (up to 10)." }, 400);
  let base: string;
  try { const u = new URL(String(b.app_url)); if (u.protocol !== "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") throw 0; base = u.origin; }
  catch { return json({ error: "Bad app address." }, 400); }

  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: link, error } = await asCaller.rpc("create_document_link", { p_kind: b.kind, p_id: b.id, p_days: b.days ?? 30 });
  if (error || !link) return json({ error: error?.message ?? "Not allowed." }, 403);
  const shareUrl = `${base}/d/${link.token}`;

  const key = Deno.env.get("RESEND_API_KEY"), from = Deno.env.get("FT_EMAIL_FROM");
  if (!key || !from) return json({ status: "not_configured", url: shareUrl });

  const { data: me } = await asCaller.auth.getUser();
  const sender = me.user?.email ?? undefined;
  const noun = NOUN[String(b.kind)] ?? "Document";
  const subject = `${noun} ${link.label} from ${link.company}`;
  const msg = (b.message ?? "").trim().slice(0, 2000);
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#1b1f23;max-width:560px">
${msg ? `<p>${esc(msg).replace(/\n/g, "<br>")}</p>` : `<p>${esc(link.company)} has sent you ${noun.toLowerCase()} ${esc(link.label)}.</p>`}
<p style="margin:24px 0"><a href="${shareUrl}" style="background:#0b5394;color:#fff;padding:12px 18px;border-radius:6px;text-decoration:none;font-weight:600">View ${noun.toLowerCase()} ${esc(link.label)}</a></p>
<p style="color:#666;font-size:13px">You can print it or save it as a PDF from that page. The link works until ${new Date(link.expires_at).toLocaleDateString("en-AU")}.${sender ? ` Questions? Reply to this email to reach ${esc(sender)}.` : ""}</p>
<p style="color:#999;font-size:12px">Sent with Fieldtrace on behalf of ${esc(link.company)}.</p></div>`;
  const text = `${msg || `${link.company} has sent you ${noun.toLowerCase()} ${link.label}.`}\n\nView it: ${shareUrl}\n\nThe link works until ${new Date(link.expires_at).toLocaleDateString("en-AU")}.`;

  let status = "sent", ref: string | null = null, err: string | null = null;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `${link.company} via Fieldtrace <${from}>`, to, cc: cc.length ? cc : undefined, reply_to: sender, subject, html, text }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) ref = j.id ?? null; else { status = "failed"; err = j.message ?? `HTTP ${r.status}`; }
  } catch (e) { status = "failed"; err = String(e).slice(0, 200); }

  await asCaller.rpc("record_document_send", { p_link: link.link_id, p_to: to, p_cc: cc, p_subject: subject, p_message: msg || null, p_status: status, p_ref: ref, p_error: err });
  return json({ status, url: shareUrl, error: err ?? undefined });
});
