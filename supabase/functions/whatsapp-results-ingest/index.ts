import { createClient } from "npm:@supabase/supabase-js@2";

const CHANNEL_URL = Deno.env.get("WHATSAPP_RESULTS_CHANNEL_URL")
  || "https://whatsapp.com/channel/0029VbBUrpbAInPjNkAFFG35";
const BUCKET = "whatsapp-result-media";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-hub-signature-256",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function equalHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) return false;
  const aa = new TextEncoder().encode(a.toLowerCase());
  const bb = new TextEncoder().encode(b.toLowerCase());
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

async function verifyMetaSignature(raw: string, header: string, appSecret: string): Promise<boolean> {
  const match = header.match(/^sha256=([0-9a-f]{64})$/i);
  if (!match) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const expected = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  return equalHex(match[1], expected);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function mediaDetails(message: any) {
  for (const type of ["image", "document", "video", "audio"] as const) {
    if (message?.[type]?.id) return { type, data: message[type] };
  }
  return { type: message?.type || "unknown", data: null };
}

async function saveMetaMedia(admin: any, mediaId: string, messageId: string, mimeType: string | null) {
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const graphVersion = Deno.env.get("WHATSAPP_GRAPH_API_VERSION");
  if (!accessToken || !graphVersion) {
    return { path: null, mimeType, sha256: null, warning: "Media download secrets are not configured." };
  }

  const metaResponse = await fetch(
    "https://graph.facebook.com/" + graphVersion + "/" + encodeURIComponent(mediaId),
    { headers: { "Authorization": "Bearer " + accessToken }, signal: AbortSignal.timeout(12000) },
  );
  const metaData = await metaResponse.json().catch(() => ({}));
  if (!metaResponse.ok || typeof metaData?.url !== "string") {
    throw new Error("Meta media metadata could not be retrieved.");
  }

  const mediaUrl = new URL(metaData.url);
  if (mediaUrl.protocol !== "https:" ||
      !(mediaUrl.hostname === "facebook.com" || mediaUrl.hostname.endsWith(".facebook.com") ||
        mediaUrl.hostname === "fbcdn.net" || mediaUrl.hostname.endsWith(".fbcdn.net") ||
        mediaUrl.hostname === "fbsbx.com" || mediaUrl.hostname.endsWith(".fbsbx.com"))) {
    throw new Error("Meta returned an unexpected media host.");
  }

  const mediaResponse = await fetch(mediaUrl, {
    headers: { "Authorization": "Bearer " + accessToken },
    signal: AbortSignal.timeout(20000),
  });
  if (!mediaResponse.ok) throw new Error("Meta media download failed.");
  const bytes = new Uint8Array(await mediaResponse.arrayBuffer());
  if (bytes.byteLength < 1 || bytes.byteLength > 8 * 1024 * 1024) {
    throw new Error("Media size is outside the allowed 8 MB limit.");
  }

  const mime = String(metaData.mime_type || mimeType || "application/octet-stream").split(";")[0];
  const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" :
    mime.includes("pdf") ? "pdf" : mime.includes("mp4") ? "mp4" : "jpg";
  const safeId = (await sha256(messageId)).slice(0, 32);
  const path = new Date().toISOString().slice(0, 10) + "/" + safeId + "." + ext;
  const upload = await admin.storage.from(BUCKET).upload(path, bytes, {
    contentType: mime, upsert: true,
  });
  if (upload.error) throw new Error("Private media storage upload failed.");
  return { path, mimeType: mime, sha256: String(metaData.sha256 || "") || null, warning: null };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode") || "";
    const token = url.searchParams.get("hub.verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    const expected = Deno.env.get("WHATSAPP_VERIFY_TOKEN") || "";
    if (mode === "subscribe" && expected && token === expected) {
      return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return json({ error: "Webhook verification token mismatch or not configured." }, 403);
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const appSecret = Deno.env.get("WHATSAPP_APP_SECRET") || "";
  if (!appSecret) return json({ error: "WHATSAPP_APP_SECRET is not configured." }, 503);

  const rawBody = await req.text();
  const signature = req.headers.get("X-Hub-Signature-256") || "";
  if (!await verifyMetaSignature(rawBody, signature, appSecret)) {
    return json({ error: "Invalid Meta webhook signature." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (!supabaseUrl || !secretKeysRaw) return json({ error: "Supabase server configuration is incomplete." }, 503);

  let secretKeys: Record<string, string>;
  try { secretKeys = JSON.parse(secretKeysRaw); } catch { return json({ error: "Supabase server secret is invalid." }, 503); }
  const admin = createClient(supabaseUrl, secretKeys.default, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: any;
  try { body = JSON.parse(rawBody); } catch { return json({ error: "Invalid JSON." }, 400); }
  if (body?.object !== "whatsapp_business_account") return json({ received: true, ignored: true });

  const allowList = (Deno.env.get("WHATSAPP_ALLOWED_SENDERS") || "")
    .split(",").map(v => v.trim()).filter(Boolean);
  let stored = 0, duplicates = 0, skipped = 0, mediaWarnings = 0;

  for (const entry of Array.isArray(body.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      const value = change?.value || {};
      const messages = Array.isArray(value.messages) ? value.messages : [];
      for (const message of messages) {
        const messageId = String(message?.id || "");
        const senderId = String(message?.from || "");
        if (!messageId || !senderId) { skipped++; continue; }

        // If an allow-list is configured, only trusted forwarders may submit results.
        if (allowList.length && !allowList.includes(senderId)) { skipped++; continue; }

        const existing = await admin.from("whatsapp_result_inbox")
          .select("id").eq("source_channel_url", CHANNEL_URL)
          .eq("external_message_id", messageId).maybeSingle();
        if (existing.data?.id) { duplicates++; continue; }
        if (existing.error) {
          console.error("[whatsapp-results-ingest] duplicate check failed", existing.error.message);
          skipped++; continue;
        }

        const media = mediaDetails(message);
        const textContent = String(message?.text?.body || message?.button?.text ||
          message?.interactive?.button_reply?.title || message?.interactive?.list_reply?.title || "");
        const caption = String(media.data?.caption || "");
        const publishedAt = Number(message.timestamp);
        const senderHash = await sha256(senderId);
        let storagePath: string | null = null;
        let mediaMime: string | null = media.data?.mime_type || null;
        let mediaSha: string | null = null;
        let errorMessage: string | null = null;

        if (media.data?.id) {
          try {
            const saved = await saveMetaMedia(admin, String(media.data.id), messageId, mediaMime);
            storagePath = saved.path;
            mediaMime = saved.mimeType;
            mediaSha = saved.sha256;
            if (saved.warning) mediaWarnings++;
          } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Media processing failed.";
            mediaWarnings++;
          }
        }

        // No allow-list means the message is retained for manual review, never auto-published.
        const status = allowList.length ? "queued" : "needs_review";
        const safeMessage = { ...message };
        delete safeMessage.from;
        const { error } = await admin.from("whatsapp_result_inbox").insert({
          source_channel_url: CHANNEL_URL,
          source_channel_name: "Canal WhatsApp autorisé",
          external_message_id: messageId,
          message_published_at: Number.isFinite(publishedAt) && publishedAt > 0
            ? new Date(publishedAt * 1000).toISOString() : null,
          sender_key_hash: senderHash,
          payload_type: ["text","image","document","video","audio"].includes(media.type)
            ? (media.type === "audio" ? "unknown" : media.type) : "unknown",
          message_text: textContent || null,
          caption: caption || null,
          media_id: media.data?.id ? String(media.data.id) : null,
          media_storage_path: storagePath,
          media_mime_type: mediaMime,
          media_sha256: mediaSha,
          extraction_status: status,
          raw_payload: { message: safeMessage, field: change?.field || null },
          error_message: errorMessage,
        });
        if (error) {
          console.error("[whatsapp-results-ingest] insert failed", error.message);
          skipped++;
        } else {
          stored++;
        }
      }
    }
  }

  return json({ received: true, stored, duplicates, skipped, mediaWarnings });
});
