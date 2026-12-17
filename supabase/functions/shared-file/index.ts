// Fieldtrace: files (logo, accreditation mark, report photos) for a document shared with a client by link.
// GET ?t=<link token>&p=<storage path>. Served only if the link is live and the issued copy refers to that file.
// Deploy with JWT verification off: the client has no account; the link token is the permission.
import { createClient } from "npm:@supabase/supabase-js@2";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, OPTIONS" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "GET") return new Response("GET only", { status: 405, headers: cors });
  const q = new URL(req.url).searchParams, token = q.get("t") ?? "", path = q.get("p") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const pub = createClient(url, anon, { auth: { persistSession: false } });
  const { data: ok } = await pub.rpc("shared_document_file_ok", { p_token: token, p_path: path });
  if (ok !== true) return new Response("Not found", { status: 404, headers: cors });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data, error } = await admin.storage.from("company-files").download(path);
  if (error || !data) return new Response("Not found", { status: 404, headers: cors });
  return new Response(data, { headers: { ...cors, "Content-Type": data.type || "application/octet-stream", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
});
