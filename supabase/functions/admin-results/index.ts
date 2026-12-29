import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const BUCKET = "whatsapp-result-media";
const CHANNEL_URL = "https://whatsapp.com/channel/0029VbEASZd0lwgx5AtyFH3f";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const adminDb = () => createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function authenticate(req: Request) {
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) throw new Error("Configuration serveur incomplète.");
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Connexion requise.");
  const authClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) throw new Error("Session invalide. Reconnectez-vous.");
  const admin = adminDb();
  const { data: grant, error: grantError } = await admin.from("admin_users").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (grantError) throw new Error("Vérification du rôle administrateur impossible.");
  if (!grant) throw new Error("Accès réservé à l’administrateur.");
  return { user: data.user, admin };
}

function numbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map(Number);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  try {
    const { user, admin } = await authenticate(req);
    const contentType = req.headers.get("content-type") || "";
    let body: Record<string, unknown> = {};
    let form: FormData | null = null;
    if (contentType.includes("multipart/form-data")) {
      form = await req.formData();
      body = Object.fromEntries([...form.entries()].filter(([key, value]) => typeof value === "string"));
    } else {
      body = await req.json().catch(() => ({}));
    }
    const action = String(body.action || "");

    if (action === "status") {
      const [{ data: games, error: gamesError }, { data: schedules, error: schedulesError }, { data: inbox, error: inboxError }] = await Promise.all([
        admin.from("lottery_games").select("id,slug,name,min_number,max_number,numbers_per_draw,is_active").eq("is_active", true).order("name"),
        admin.from("draw_schedules").select("id,game_id,weekday,draw_label,draw_time,numbers_per_draw,is_active").eq("is_active", true).order("weekday").order("draw_time"),
        admin.from("whatsapp_result_inbox").select("id,source_channel_url,source_channel_name,external_message_id,received_at,payload_type,media_storage_path,media_mime_type,extraction_status,extracted_draws,validation_errors,error_message,reviewed_at,imported_result_ids").order("created_at", { ascending: false }).limit(40),
      ]);
      if (gamesError || schedulesError || inboxError) throw new Error("Chargement du tableau admin impossible.");
      const inboxWithImages = await Promise.all((inbox || []).map(async (row: any) => {
        if (!row.media_storage_path) return { ...row, image_url: null };
        const { data: signed } = await admin.storage.from(BUCKET).createSignedUrl(row.media_storage_path, 1800);
        return { ...row, image_url: signed?.signedUrl || null };
      }));
      return json({ ok: true, games: games || [], schedules: schedules || [], inbox: inboxWithImages });
    }

    if (action === "upload") {
      if (!form) return json({ error: "Envoyez une image via le formulaire." }, 400);
      const file = form.get("image");
      const gameId = String(form.get("game_id") || "");
      const drawDate = String(form.get("draw_date") || "");
      const scheduleId = String(form.get("draw_schedule_id") || "");
      if (!(file instanceof File)) return json({ error: "Sélectionnez une image." }, 400);
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return json({ error: "Format accepté : JPG, PNG ou WEBP." }, 400);
      if (file.size < 1 || file.size > 500 * 1024) return json({ error: "L’image doit peser au maximum 500 Ko pour l’analyse IA." }, 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(drawDate)) return json({ error: "Date de tirage invalide." }, 400);
      const [{ data: game }, { data: schedule }] = await Promise.all([
        admin.from("lottery_games").select("id,slug,min_number,max_number").eq("id", gameId).single(),
        admin.from("draw_schedules").select("id,game_id,weekday,draw_label").eq("id", scheduleId).single(),
      ]);
      if (!game || !schedule || schedule.game_id !== gameId) return json({ error: "Jeu ou tirage invalide." }, 400);
      const weekday = new Date(drawDate + "T12:00:00Z").getUTCDay() || 7;
      if (Number(schedule.weekday) !== weekday) return json({ error: "Le tirage choisi ne correspond pas au jour sélectionné." }, 400);
      const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
      const objectPath = "admin/" + user.id + "/" + drawDate + "/" + crypto.randomUUID() + "." + ext;
      const upload = await admin.storage.from(BUCKET).upload(objectPath, file, { contentType: file.type, upsert: false });
      if (upload.error) throw new Error("Impossible de conserver l’image dans le stockage privé.");
      const { data: row, error } = await admin.from("whatsapp_result_inbox").insert({
        source_channel_url: CHANNEL_URL,
        source_channel_name: "Image importée par l’administrateur",
        external_message_id: "admin-upload-" + crypto.randomUUID(),
        payload_type: "image",
        media_storage_path: objectPath,
        media_mime_type: file.type,
        extraction_status: "queued",
        raw_payload: { origin: "admin_dashboard", uploaded_by: user.id, target_game_id: gameId, target_schedule_id: scheduleId, target_draw_date: drawDate },
      }).select("id,extraction_status").single();
      if (error) {
        await admin.storage.from(BUCKET).remove([objectPath]);
        throw new Error("L’image a été reçue mais son enregistrement a échoué.");
      }
      return json({ ok: true, inbox: row, message: "Image reçue. L’analyse IA est placée dans la file de traitement." });
    }

    if (action === "publish") {
      const inboxId = String(body.inbox_id || "");
      const gameId = String(body.game_id || "");
      const scheduleId = String(body.draw_schedule_id || "");
      const drawDate = String(body.draw_date || "");
      const resultNumbers = numbers(body.numbers);
      const bonusNumbers = numbers(body.bonus_numbers);
      const drawNumber = body.draw_number === "" || body.draw_number == null ? null : Number(body.draw_number);
      if (!inboxId || !gameId || !scheduleId || !/^\d{4}-\d{2}-\d{2}$/.test(drawDate)) return json({ error: "Informations du tirage incomplètes." }, 400);
      const [{ data: game }, { data: schedule }, { data: inbox }] = await Promise.all([
        admin.from("lottery_games").select("id,slug,name,min_number,max_number,numbers_per_draw").eq("id", gameId).single(),
        admin.from("draw_schedules").select("id,game_id,weekday,draw_label,numbers_per_draw").eq("id", scheduleId).single(),
        admin.from("whatsapp_result_inbox").select("id,source_channel_url,media_storage_path,extracted_draws").eq("id", inboxId).single(),
      ]);
      if (!game || !schedule || !inbox || schedule.game_id !== gameId) return json({ error: "Jeu, tirage ou image introuvable." }, 400);
      const weekday = new Date(drawDate + "T12:00:00Z").getUTCDay() || 7;
      if (Number(schedule.weekday) !== weekday) return json({ error: "Le jour ne correspond pas au tirage choisi." }, 400);
      const min = Number(game.min_number ?? 1), max = Number(game.max_number ?? 90);
      const expected = Number(schedule.numbers_per_draw ?? game.numbers_per_draw ?? resultNumbers.length);
      if (!resultNumbers.length || resultNumbers.length !== expected || resultNumbers.some(n => !Number.isInteger(n) || n < min || n > max) || new Set(resultNumbers).size !== resultNumbers.length) {
        return json({ error: "Les numéros sont invalides : vérifiez la quantité, les doublons et la plage autorisée (" + min + " à " + max + ")." }, 400);
      }
      if (bonusNumbers.some(n => !Number.isInteger(n) || n < min || n > max) || new Set(bonusNumbers).size !== bonusNumbers.length) return json({ error: "Les numéros bonus sont invalides." }, 400);
      if (drawNumber !== null && (!Number.isInteger(drawNumber) || drawNumber < 1)) return json({ error: "Numéro de tirage invalide." }, 400);
      const now = new Date();
      const resultPayload = {
        game_id: gameId, draw_schedule_id: scheduleId, draw_date: drawDate,
        numbers: resultNumbers, bonus_numbers: bonusNumbers, draw_number: drawNumber,
        source_url: inbox.source_channel_url || CHANNEL_URL,
        verification_status: "verified", verified_at: now.toISOString(),
        public_visible_until: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString(),
        imported_at: now.toISOString(),
        raw_source: { type: "admin_image_upload", inbox_id: inboxId, image_path: inbox.media_storage_path, approved_by: user.id, approved_at: now.toISOString() },
      };
      const { data: existing } = await admin.from("official_draw_results").select("id").eq("game_id", gameId).eq("draw_schedule_id", scheduleId).eq("draw_date", drawDate).maybeSingle();
      let resultId: string;
      if (existing?.id) {
        const { error } = await admin.from("official_draw_results").update(resultPayload).eq("id", existing.id);
        if (error) throw new Error("Mise à jour du résultat impossible.");
        resultId = existing.id;
      } else {
        const { data: inserted, error } = await admin.from("official_draw_results").insert(resultPayload).select("id").single();
        if (error || !inserted) throw new Error("Publication du résultat impossible.");
        resultId = inserted.id;
      }
      const { error: reviewError } = await admin.from("whatsapp_result_inbox").update({
        extraction_status: "imported", imported_result_ids: [resultId], reviewed_by: user.id, reviewed_at: now.toISOString(),
      }).eq("id", inboxId);
      if (reviewError) throw new Error("Résultat publié, mais la fiche de validation n’a pas pu être mise à jour.");
      return json({ ok: true, result_id: resultId, public_visible_until: resultPayload.public_visible_until, message: "Résultat vérifié et publié pour trois jours." });
    }

    if (action === "reject") {
      const inboxId = String(body.inbox_id || "");
      if (!inboxId) return json({ error: "Référence de l’image manquante." }, 400);
      const { error } = await admin.from("whatsapp_result_inbox").update({ extraction_status: "rejected", reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq("id", inboxId);
      if (error) throw new Error("Impossible de rejeter cette image.");
      return json({ ok: true });
    }

    return json({ error: "Action inconnue." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur serveur.";
    const status = message.includes("Accès réservé") ? 403 : message.includes("Session") || message.includes("Connexion") ? 401 : 500;
    return json({ error: message }, status);
  }
});
