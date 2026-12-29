import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

function safeEqualHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) return false;
  const aa = new TextEncoder().encode(a.toLowerCase());
  const bb = new TextEncoder().encode(b.toLowerCase());
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

async function verifySignature(rawBody: string, signature: string, timestamp: string, secret: string) {
  if (!/^\d{10,}$/.test(timestamp)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signed = new TextEncoder().encode(timestamp + "." + rawBody);
  const digest = await crypto.subtle.sign("HMAC", key, signed);
  const expected = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  return safeEqualHex(signature, expected);
}

Deno.serve(async (req: Request) => {
  // SasPay dashboard endpoint checks may use GET/HEAD before sending signed events.
  // This public health response deliberately does not require payment secrets.
  if (req.method === "GET") return json({ ok: true, service: "HOMME TALENTUEUX SasPay webhook" });
  if (req.method === "HEAD") return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // SasPay can send a small connectivity probe while registering the webhook,
  // before its one-time signing secret has been copied into Supabase.
  // A probe is acknowledged only as a no-op; it can never process a payment.
  const rawBody = await req.text();
  const signature = req.headers.get("X-Webhook-Signature") || "";
  const timestamp = req.headers.get("X-Webhook-Timestamp") || "";
  const headerEvent = req.headers.get("X-Webhook-Event") || "";
  const signingSecret = Deno.env.get("SASPAY_WEBHOOK_SECRET");
  let payload: any = null;
  let parseOk = true;
  try { payload = JSON.parse(rawBody); } catch { parseOk = false; }
  const event = String(payload?.event || "");
  const data = payload?.data;
  const hasAnySignatureHeader = Boolean(signature || timestamp || headerEvent);
  const hasAllSignatureHeaders = Boolean(signature && timestamp && headerEvent);
  const knownPaymentEvent = ["transaction.success", "transaction.failed", "transaction.cancelled"].includes(event);

  // SasPay sends a signed webhook.ping while validating a newly entered URL.
  // The signing secret is only supplied after creation. A ping is strictly a
  // no-op: acknowledge it before secret validation, never touch payment data.
  if (event === "webhook.ping" && headerEvent === "webhook.ping" && !signingSecret) {
    return json({ received: true, ping: true });
  }

  console.log("[saspay-webhook] request-check", JSON.stringify({
    bodyLength: rawBody.length,
    jsonParsed: parseOk,
    event: event || null,
    headerEvent: headerEvent || null,
    hasSignature: Boolean(signature),
    hasTimestamp: Boolean(timestamp),
    hasEventHeader: Boolean(headerEvent),
    signingSecretConfigured: Boolean(signingSecret),
    apiKeyConfigured: Boolean(Deno.env.get("SASPAY_API_KEY")),
  }));

  // Accept a small unsigned non-payment probe during setup only. This branch
  // has no database or payment side effects. Once the signing secret is set,
  // unsigned requests no longer qualify.
  if (!signingSecret && !hasAnySignatureHeader && rawBody.length <= 512 && !knownPaymentEvent) {
    return json({ received: true, probe: true });
  }

  if (!parseOk) return json({ error: "Invalid JSON" }, 400);

  if (event === "webhook.test") {
    if (signingSecret) {
      if (!hasAllSignatureHeaders || headerEvent !== event ||
          !await verifySignature(rawBody, signature, timestamp, signingSecret)) {
        return json({ error: "Invalid webhook signature or timestamp" }, 401);
      }
    }
    return json({ received: true, test: true });
  }

  if (!event || event !== headerEvent || !data || typeof data !== "object") {
    return json({ error: "Webhook event mismatch or malformed payload" }, 400);
  }

  if (!signingSecret || !hasAllSignatureHeaders ||
      !await verifySignature(rawBody, signature, timestamp, signingSecret)) {
    return json({ error: "Invalid webhook signature or timestamp" }, 401);
  }

  const apiKey = Deno.env.get("SASPAY_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (!signingSecret || !apiKey || !supabaseUrl || !secretKeysRaw) {
    return json({ error: "Webhook server configuration incomplete" }, 503);
  }
  if (!await verifySignature(rawBody, signature, timestamp, signingSecret)) {
    return json({ error: "Invalid webhook signature or timestamp" }, 401);
  }
  if (!["transaction.success", "transaction.failed", "transaction.cancelled"].includes(event)) {
    return json({ received: true, ignored: true });
  }

  const transactionId = String(data.id || "");
  if (!transactionId || String(data.currency || "").toUpperCase() !== "XOF") {
    return json({ error: "Missing transaction id or unsupported currency" }, 400);
  }

  let secretKeys: Record<string, string>;
  try { secretKeys = JSON.parse(secretKeysRaw); } catch { return json({ error: "Supabase server secret configuration invalid" }, 503); }
  const admin = createClient(supabaseUrl, secretKeys.default, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const baseUrl = apiKey.startsWith("sk_test_")
    ? "https://sandbox-api.saspay.me/api/v1"
    : "https://api.saspay.me/api/v1";

  const { data: candidates, error: candidatesError } = await admin
    .from("subscription_payments")
    .select("id,user_id,subscription_id,amount_xof,provider_reference,status,checkout_url,created_at,provider_payload")
    .eq("provider", "saspay")
    .in("status", ["pending", "failed"])
    .not("provider_reference", "is", null)
    .gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString())
    .order("created_at", { ascending: false })
    .limit(50);
  if (candidatesError) return json({ error: "Unable to load pending payment records" }, 503);

  // Softpay stores SasPay's payment id directly as provider_reference.
  // Older hosted-checkout rows still use the checkout-session lookup below.
  let payment: any = (candidates || []).find((candidate: any) =>
    candidate.provider_reference === transactionId &&
    (candidate.provider_payload?.payment_mode === "softpay" || !candidate.checkout_url)
  ) || null;

  if (!payment) {
    for (const candidate of candidates || []) {
      if (candidate.provider_payload?.payment_mode === "softpay" || !candidate.checkout_url) continue;
      const response = await fetch(baseUrl + "/checkout-sessions/" + encodeURIComponent(candidate.provider_reference) + "/", {
        headers: { "Authorization": "Bearer " + apiKey },
        signal: AbortSignal.timeout(12000),
      }).catch(() => null);
      if (!response?.ok) continue;
      const sessionPayload = await response.json().catch(() => ({}));
      const session = sessionPayload?.data || sessionPayload;
      const linkedTransaction = session?.transaction;
      const linkedId = typeof linkedTransaction === "string" ? linkedTransaction : String(linkedTransaction?.id || "");
      if (linkedId === transactionId) { payment = candidate; break; }
    }
  }

  if (!payment) return json({ error: "No matching pending checkout payment found; retry delivery later" }, 503);

  // Verify SasPay's current state for both success and failure events.
  // A premature failure event must never override a provider-verified SUCCESS.
  const verifyResponse = await fetch(baseUrl + "/payments/" + encodeURIComponent(transactionId) + "/verify/", {
    headers: { "Authorization": "Bearer " + apiKey },
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!verifyResponse?.ok) return json({ error: "Payment verification unavailable; retry delivery later" }, 503);
  const verifyPayload = await verifyResponse.json().catch(() => ({}));
  const verified = verifyPayload?.data || verifyPayload;
  const verifiedStatus = String(verified?.status || "").toUpperCase();

  if (verifiedStatus !== "SUCCESS") {
    if (["FAILED", "CANCELLED", "EXPIRED"].includes(verifiedStatus)) {
      const { error: failedError } = await admin.from("subscription_payments")
        .update({
          status: "failed",
          provider_payload: {
            ...(payment.provider_payload || {}),
            last_webhook_event: event,
            transaction_id: transactionId,
            verified_status: verifiedStatus,
          },
        })
        .eq("id", payment.id)
        .in("status", ["pending", "failed"]);
      if (failedError) return json({ error: "Could not record provider-confirmed failed payment" }, 503);
      await admin.from("user_subscriptions")
        .update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", payment.subscription_id)
        .in("status", ["pending", "failed"]);
      return json({ received: true, failed: true, verified: true });
    }
    return json({ error: "Payment is not final yet; retry delivery later" }, 503);
  }

  const verifiedAmount = String(verified?.requested_amount ?? verified?.amount ?? verified?.net_amount ?? data.amount ?? "");
  const expectedAmount = Number(payment.amount_xof).toFixed(2);
  if (Number(verifiedAmount).toFixed(2) !== expectedAmount || String(verified?.currency || data.currency).toUpperCase() !== "XOF") {
    return json({ error: "Verified payment amount or currency does not match the subscription" }, 409);
  }

  const now = new Date();
  const { error: markPaymentError } = await admin
    .from("subscription_payments")
    .update({
      status: "successful",
      confirmed_at: now.toISOString(),
      provider_payload: {
        ...(payment.provider_payload || {}),
        last_webhook_event: event,
        transaction_id: transactionId,
        verified_status: "SUCCESS",
        currency: "XOF",
      },
    })
    .eq("id", payment.id)
    .in("status", ["pending", "failed"]);
  if (markPaymentError) return json({ error: "Could not record confirmed payment" }, 503);

  const { data: sub, error: subError } = await admin
    .from("user_subscriptions")
    .select("id,plan_id")
    .eq("id", payment.subscription_id)
    .eq("user_id", payment.user_id)
    .single();
  if (subError || !sub) return json({ error: "Payment recorded; subscription activation requires reconciliation" }, 503);
  const { data: plan, error: planError } = await admin
    .from("subscription_plans")
    .select("duration_days")
    .eq("id", sub.plan_id)
    .single();
  if (planError || !plan) return json({ error: "Payment recorded; subscription plan lookup failed" }, 503);

  const endsAt = new Date(now.getTime() + Number(plan.duration_days) * 86400000);
  const { error: activateError } = await admin.from("user_subscriptions")
    .update({
      status: "active",
      starts_at: now.toISOString(),
      ends_at: endsAt.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", sub.id)
    .in("status", ["pending", "failed"]);
  if (activateError) return json({ error: "Payment recorded; subscription activation failed" }, 503);
  return json({ received: true, activated: true });
});