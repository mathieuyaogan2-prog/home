import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-retry-count",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

function hasEmailShape(value: string): boolean {
  const parts = value.split("@");
  return parts.length === 2
    && parts[0].length > 0
    && parts[1].includes(".")
    && !value.includes(" ");
}

function normalizeTogoPhone(value: unknown): string {
  let digits = String(value ?? "").trim().replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!digits.startsWith("228")) digits = "228" + digits;
  return "+" + digits;
}

async function fetchTogoNetworks(baseUrl: string, apiKey: string) {
  const [countriesResponse, networksResponse] = await Promise.all([
    fetch(baseUrl + "/countries/", { signal: AbortSignal.timeout(12000) }),
    fetch(baseUrl + "/networks/?page_size=100", {
      headers: { "Authorization": "Bearer " + apiKey },
      signal: AbortSignal.timeout(12000),
    }),
  ]);
  if (!countriesResponse.ok || !networksResponse.ok) {
    throw new Error("Impossible de récupérer les opérateurs actifs chez SasPay.");
  }
  const countriesPayload = await countriesResponse.json();
  const networksPayload = await networksResponse.json();
  const countries = Array.isArray(countriesPayload)
    ? countriesPayload
    : (countriesPayload?.data ?? countriesPayload?.results ?? []);
  const networks = Array.isArray(networksPayload)
    ? networksPayload
    : (networksPayload?.results ?? networksPayload?.data?.results ?? networksPayload?.data ?? []);
  const togo = countries.find((country: any) => String(country.iso_code || "").toUpperCase() === "TG");
  if (!togo?.id || !Array.isArray(networks)) throw new Error("Le catalogue SasPay ne renvoie pas le Togo.");
  return networks
    .filter((network: any) => {
      const countryId = typeof network.country === "object" ? network.country?.id : network.country;
      return String(countryId) === String(togo.id)
        && network.is_active === true
        && ["moov_tg", "togocel"].includes(String(network.code || ""));
    })
    .map((network: any) => ({ code: String(network.code), name: String(network.name || network.code) }));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "POST required" }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply({ error: "Authentification requise." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  const apiKey = Deno.env.get("SASPAY_API_KEY");
  if (!supabaseUrl || !secretKeysRaw) return reply({ error: "Configuration Supabase serveur manquante." }, 500);
  if (!apiKey) return reply({ error: "Le paiement SasPay n'est pas encore configuré. Ajoutez la clé API secrète dans les secrets Supabase." }, 503);

  const secretKeys = JSON.parse(secretKeysRaw);
  const admin = createClient(supabaseUrl, secretKeys.default, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  const user = userData?.user;
  if (userError || !user) return reply({ error: "Session utilisateur invalide." }, 401);

  const { data: savedProfile } = await admin.from("profiles")
    .select("contact_email").eq("id", user.id).maybeSingle();
  const baseUrl = apiKey.startsWith("sk_test_")
    ? "https://sandbox-api.saspay.me/api/v1"
    : "https://api.saspay.me/api/v1";

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ error: "Corps JSON invalide." }, 400); }

  if (body.action === "networks") {
    try {
      const networks = await fetchTogoNetworks(baseUrl, apiKey);
      return reply({ ok: true, country: "TG", currency: "XOF", networks });
    } catch (error) {
      console.error("[saspay-subscriptions] networks", error instanceof Error ? error.message : String(error));
      return reply({ error: error instanceof Error ? error.message : "Impossible de charger les opérateurs." }, 502);
    }
  }

  if (body.action === "create") {
    const customerEmail = String(body.customer_email || user.email || savedProfile?.contact_email || "").trim().toLowerCase();
    if (!hasEmailShape(customerEmail)) {
      console.warn("[saspay-subscriptions] payment blocked", JSON.stringify({
        reason: "saspay_customer_email_required",
        hasAuthEmail: Boolean(user.email),
        hasProfileEmail: Boolean(savedProfile?.contact_email),
      }));
      return reply({
        ok: false,
        error: "Entrez une adresse e-mail valide dans le formulaire de paiement pour continuer avec SasPay.",
        code: "customer_email_required",
      });
    }

    const planId = String(body.plan_id || "");
    const firstName = String(body.first_name || "").trim();
    const lastName = String(body.last_name || "").trim();
    const country = String(body.country || "TG").toUpperCase();
    const network = String(body.network || "");
    const phone = normalizeTogoPhone(body.customer_phone);

    if (!firstName || !lastName) {
      console.warn("[saspay-subscriptions] form validation", JSON.stringify({
        reason: "name_missing", hasFirstName: Boolean(firstName), hasLastName: Boolean(lastName),
      }));
      return reply({ ok: false, error: "Renseignez votre prénom et votre nom.", code: "name_missing" });
    }
    if (country !== "TG") {
      console.warn("[saspay-subscriptions] form validation", JSON.stringify({ reason: "country_invalid", country }));
      return reply({ ok: false, error: "Le pays sélectionné n'est pas encore disponible pour ce paiement.", code: "country_invalid" });
    }
    if (!/^\+228\d{8}$/.test(phone)) {
      console.warn("[saspay-subscriptions] form validation", JSON.stringify({
        reason: "phone_invalid", phoneLength: phone.length, hasTogoPrefix: phone.startsWith("+228"),
      }));
      return reply({ ok: false, error: "Entrez un numéro togolais valide de 8 chiffres, avec ou sans l'indicatif +228.", code: "phone_invalid" });
    }

    let activeNetworks: Array<{code:string;name:string}>;
    try {
      activeNetworks = await fetchTogoNetworks(baseUrl, apiKey);
    } catch (error) {
      return reply({ error: error instanceof Error ? error.message : "Vérification des opérateurs impossible." }, 502);
    }
    if (!activeNetworks.some(item => item.code === network)) {
      console.warn("[saspay-subscriptions] form validation", JSON.stringify({
        reason: "network_inactive", network, activeNetworkCodes: activeNetworks.map(item => item.code),
      }));
      return reply({ ok: false, error: "Cet opérateur n'est pas actif chez SasPay pour le Togo. Actualisez la liste et réessayez.", code: "network_inactive" });
    }

    const { data: plan, error: planError } = await admin.from("subscription_plans")
      .select("id,name,duration_days,price_xof,is_active").eq("id", planId).eq("is_active", true).single();
    if (planError || !plan || !["month-1", "month-4"].includes(plan.id)) {
      console.warn("[saspay-subscriptions] form validation", JSON.stringify({
        reason: "plan_invalid", planId, databaseError: planError?.message || null, planFound: Boolean(plan),
      }));
      return reply({ ok: false, error: "Formule d'abonnement invalide.", code: "plan_invalid" });
    }

    const customerName = firstName + " " + lastName;
    const { data: sub, error: subError } = await admin.from("user_subscriptions")
      .insert({ user_id: user.id, plan_id: plan.id, status: "pending", provider: "saspay" })
      .select("id").single();
    if (subError || !sub) return reply({ error: "Impossible de préparer l'abonnement." }, 500);

    const { data: payment, error: paymentError } = await admin.from("subscription_payments")
      .insert({
        subscription_id: sub.id, user_id: user.id, amount_xof: plan.price_xof,
        currency: "XOF", provider: "saspay", status: "pending",
        customer_name: customerName, customer_email: customerEmail, customer_phone: phone,
        provider_payload: { payment_mode: "softpay_requested", network },
      }).select("id").single();
    if (paymentError || !payment) {
      await admin.from("user_subscriptions").delete().eq("id", sub.id);
      return reply({ error: "Impossible de créer la demande de paiement." }, 500);
    }

    let softpayResponse: Response;
    try {
      softpayResponse = await fetch(baseUrl + "/payments/softpay/", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + apiKey,
          "Content-Type": "application/json",
          "Idempotency-Key": payment.id,
        },
        body: JSON.stringify({
          amount: Number(plan.price_xof).toFixed(2),
          currency: "XOF",
          country: "TG",
          network,
          description: "HOMME TALENTUEUX — Abonnement " + plan.name,
          customer: {
            email: customerEmail,
            first_name: firstName,
            last_name: lastName,
            phone,
          },
          metadata: {
            app: "homme-talentueux",
            user_id: user.id,
            subscription_id: sub.id,
            payment_id: payment.id,
            plan_id: plan.id,
          },
        }),
        signal: AbortSignal.timeout(25000),
      });
    } catch (error) {
      console.error("[saspay-subscriptions] softpay network error", error instanceof Error ? error.message : String(error));
      return reply({
        error: "La connexion à SasPay a dépassé le délai. Vérifiez que vous n'avez pas reçu de demande sur votre téléphone avant de recommencer.",
        payment_id: payment.id,
      }, 504);
    }

    const providerPayload = await softpayResponse.json().catch(() => ({}));
    const data = providerPayload?.data || providerPayload;
    if (!softpayResponse.ok || providerPayload?.success === false || !data?.id) {
      await admin.from("subscription_payments")
        .update({ status: "failed", provider_payload: { payment_mode: "softpay", error: providerPayload?.error || providerPayload } })
        .eq("id", payment.id);
      await admin.from("user_subscriptions").update({ status: "failed" }).eq("id", sub.id);
      const providerError = providerPayload?.error;
      const errorMessage = typeof providerError === "string"
        ? providerError
        : providerError?.message || providerPayload?.message || "SasPay n'a pas accepté la demande de paiement.";
      return reply({ error: errorMessage, provider_code: providerError?.code || null }, 502);
    }

    const checkoutUrl = String(data.checkout_url || "");
    const instructions = String(data.instructions || data.message || "");
    const providerStatus = String(data.status || "PENDING").toUpperCase();
    const { error: updatePaymentError } = await admin.from("subscription_payments").update({
      provider_reference: String(data.id),
      checkout_url: checkoutUrl || null,
      provider_payload: {
        payment_mode: "softpay",
        id: String(data.id),
        status: providerStatus,
        network,
        instructions,
        checkout_required: Boolean(checkoutUrl),
      },
    }).eq("id", payment.id);
    if (updatePaymentError) {
      return reply({ error: "La demande SasPay a été créée, mais son enregistrement interne doit être vérifié. Ne relancez pas le paiement tout de suite.", payment_id: payment.id }, 503);
    }
    await admin.from("user_subscriptions").update({ provider_reference: String(data.id) }).eq("id", sub.id);

    return reply({
      ok: true,
      payment_mode: checkoutUrl ? "hosted" : "push",
      checkout_url: checkoutUrl || null,
      instructions,
      provider_status: providerStatus,
      payment_id: payment.id,
      subscription_id: sub.id,
      network,
      message: checkoutUrl
        ? "Cet opérateur demande une page de paiement sécurisée SasPay."
        : "Demande envoyée à l'opérateur. Validez-la sur votre téléphone.",
    });
  }

  if (body.action === "verify") {
    const paymentId = String(body.payment_id || "");
    const { data: payment, error: paymentError } = await admin.from("subscription_payments")
      .select("id,user_id,subscription_id,amount_xof,provider_reference,status,checkout_url,provider_payload")
      .eq("id", paymentId).eq("user_id", user.id).eq("provider", "saspay").single();
    if (paymentError || !payment || !payment.provider_reference) return reply({ error: "Paiement introuvable." }, 404);
    if (payment.status === "successful") return reply({ ok: true, status: "SUCCESS", already_active: true });

    const paymentMode = String(payment.provider_payload?.payment_mode || (payment.checkout_url ? "hosted" : "softpay"));
    let session: any = null;
    let verified: any = null;
    let transactionId = "";

    if (paymentMode === "softpay") {
      const verifyResponse = await fetch(baseUrl + "/payments/" + encodeURIComponent(payment.provider_reference) + "/verify/", {
        headers: { "Authorization": "Bearer " + apiKey },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      if (!verifyResponse) return reply({ error: "Connexion à SasPay impossible pour vérifier le paiement." }, 502);
      const verifyPayload = await verifyResponse.json().catch(() => ({}));
      if (!verifyResponse.ok) {
        return reply({ error: verifyPayload?.error?.message || verifyPayload?.message || "SasPay n'a pas pu vérifier ce paiement." }, 502);
      }
      verified = verifyPayload?.data || verifyPayload;
      transactionId = payment.provider_reference;
    } else {
      const sessionResponse = await fetch(baseUrl + "/checkout-sessions/" + encodeURIComponent(payment.provider_reference) + "/", {
        headers: { "Authorization": "Bearer " + apiKey },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      if (!sessionResponse) return reply({ error: "Connexion à SasPay impossible pour vérifier la session." }, 502);
      const sessionPayload = await sessionResponse.json().catch(() => ({}));
      session = sessionPayload?.data || sessionPayload;
      if (!sessionResponse.ok) return reply({ error: "Impossible de vérifier la session auprès de SasPay." }, 502);

      const sessionCurrency = String(session?.currency || "").toUpperCase();
      if (sessionCurrency !== "XOF" || session?.amount == null || Number(session.amount).toFixed(2) !== Number(payment.amount_xof).toFixed(2)) {
        return reply({ error: "Le montant ou la devise de la session ne correspond pas à l'abonnement." }, 409);
      }
      const transaction = session?.transaction;
      transactionId = typeof transaction === "string" ? transaction : String(transaction?.id || "");
      const sessionStatus = String(session?.status || "PENDING").toUpperCase();
      if (!transactionId) {
        if (["EXPIRED", "CANCELLED", "FAILED"].includes(sessionStatus)) {
          await admin.from("subscription_payments").update({ status: "failed", provider_payload: { ...payment.provider_payload, status: sessionStatus } }).eq("id", payment.id);
          await admin.from("user_subscriptions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", payment.subscription_id);
          return reply({ ok: true, status: sessionStatus, message: "La session est terminée sans paiement confirmé." });
        }
        return reply({ ok: true, status: sessionStatus, message: "Le paiement n'est pas encore confirmé." });
      }

      const verifyResponse = await fetch(baseUrl + "/payments/" + encodeURIComponent(transactionId) + "/verify/", {
        headers: { "Authorization": "Bearer " + apiKey },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      if (!verifyResponse) return reply({ error: "Connexion à SasPay impossible pour vérifier la transaction." }, 502);
      const verifyPayload = await verifyResponse.json().catch(() => ({}));
      if (!verifyResponse.ok) return reply({ error: "Impossible de vérifier la transaction auprès de SasPay." }, 502);
      verified = verifyPayload?.data || verifyPayload;
    }

    const verifiedStatus = String(verified?.status || "PENDING").toUpperCase();
    if (verifiedStatus !== "SUCCESS") {
      if (["FAILED", "CANCELLED", "EXPIRED"].includes(verifiedStatus)) {
        await admin.from("subscription_payments").update({
          status: "failed",
          provider_payload: { payment_mode: paymentMode || "checkout", provider_status: verifiedStatus },
        }).eq("id", payment.id);
        await admin.from("user_subscriptions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", payment.subscription_id);
      }
      return reply({ ok: true, status: verifiedStatus, message: "SasPay n'a pas encore confirmé le paiement comme SUCCESS." });
    }

    const verifiedCurrency = String(verified?.currency || session?.currency || "").toUpperCase();
    const verifiedAmount = verified?.requested_amount ?? verified?.amount ?? verified?.net_amount ?? session?.amount;
    if (verifiedCurrency !== "XOF") return reply({ error: "La devise confirmée par SasPay ne correspond pas à XOF." }, 409);
    if (verifiedAmount == null || Number(verifiedAmount).toFixed(2) !== Number(payment.amount_xof).toFixed(2)) {
      return reply({ error: "Le montant confirmé par SasPay ne correspond pas à l'abonnement." }, 409);
    }

    const { data: sub, error: subError } = await admin.from("user_subscriptions")
      .select("id,plan_id").eq("id", payment.subscription_id).eq("user_id", user.id).single();
    if (subError || !sub) return reply({ error: "Abonnement lié introuvable." }, 500);
    const { data: plan, error: planError } = await admin.from("subscription_plans")
      .select("duration_days").eq("id", sub.plan_id).single();
    if (planError || !plan) return reply({ error: "Formule d'abonnement introuvable." }, 500);

    const start = new Date();
    const end = new Date(start.getTime() + Number(plan.duration_days) * 86400000);
    const { error: markPaymentError } = await admin.from("subscription_payments").update({
      status: "successful",
      confirmed_at: start.toISOString(),
      provider_payload: {
        ...(payment.provider_payload || {}),
        payment_mode: paymentMode || "checkout",
        transaction_id: transactionId || payment.provider_reference,
        verified_status: "SUCCESS",
        currency: "XOF",
      },
    }).eq("id", payment.id).in("status", ["pending", "failed"]);
    if (markPaymentError) return reply({ error: "Impossible d'enregistrer la confirmation du paiement." }, 503);
    const { error: activateError } = await admin.from("user_subscriptions").update({
      status: "active", starts_at: start.toISOString(), ends_at: end.toISOString(), updated_at: start.toISOString(),
    }).eq("id", sub.id).in("status", ["pending", "failed"]);
    if (activateError) return reply({ error: "Paiement confirmé, mais activation de l'abonnement à réconcilier." }, 503);
    return reply({ ok: true, status: "SUCCESS", ends_at: end.toISOString() });
  }

  return reply({ error: "Action inconnue." }, 400);
});