const MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const BUCKET = "whatsapp-result-media";
const MAX_IMAGE_BYTES = 500 * 1024;

function out(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function equal(a, b) {
  const x = new TextEncoder().encode(String(a || ""));
  const y = new TextEncoder().encode(String(b || ""));
  if (x.length !== y.length) return false;
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
function norm(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function base64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x6000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 0x6000, bytes.length)));
  }
  return btoa(binary);
}
function isoDate(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
function ints(v) {
  if (!Array.isArray(v)) return [];
  return v.map(x => {
    if (typeof x === "number") return Number.isInteger(x) ? x : NaN;
    if (typeof x === "string" && /^\d{1,3}$/.test(x.trim())) return Number(x.trim());
    return NaN;
  });
}
function modelText(r) {
  if (typeof r === "string") return r;
  if (r && typeof r.response === "string") return r.response;
  if (r && typeof r.result === "string") return r.result;
  if (r && r.choices && r.choices[0]) {
    const c = r.choices[0].message && r.choices[0].message.content;
    if (typeof c === "string") return c;
    if (Array.isArray(c)) return c.map(p => p.text || "").join("\n");
  }
  return JSON.stringify(r || {});
}
function jsonObject(s) {
  const fence = String.fromCharCode(96, 96, 96);
  const t = String(s || "").split(fence + "json").join("").split(fence).join("").trim();
  try { return JSON.parse(t); } catch (_) {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch (_) {}
  }
  throw new Error("La réponse IA n'est pas un JSON lisible.");
}
async function db(env, path, init = {}) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Secret Supabase service_role absent.");
  const headers = new Headers(init.headers || {});
  headers.set("apikey", key);
  headers.set("authorization", "Bearer " + key);
  if (init.body) headers.set("content-type", "application/json");
  const r = await fetch(env.SUPABASE_URL + path, { ...init, headers });
  if (!r.ok) throw new Error("Supabase HTTP " + r.status + ": " + (await r.text()).slice(0, 400));
  if (r.status === 204) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function schedules(env) {
  const a = "/rest/v1/draw_schedules?select=id,game_id,weekday,draw_label,numbers_per_draw,valid_from,valid_until&is_active=eq.true&limit=300";
  const b = "/rest/v1/lottery_games?select=id,slug,name,min_number,max_number,is_active&is_active=eq.true&limit=100";
  const v = await Promise.all([db(env, a), db(env, b)]);
  const games = new Map((v[1] || []).map(g => [g.id, g]));
  return (v[0] || []).filter(s => games.has(s.game_id)).map(s => ({
    id: s.id, weekday: Number(s.weekday), draw_label: s.draw_label,
    numbers_per_draw: Number(s.numbers_per_draw || 0),
    valid_from: s.valid_from, valid_until: s.valid_until, game: games.get(s.game_id)
  }));
}
function matchSchedule(list, label, date, slug) {
  if (!isoDate(date)) return null;
  const day = new Date(date + "T00:00:00Z").getUTCDay() || 7;
  const key = norm(label);
  const found = list.filter(s => {
    if (s.weekday !== day) return false;
    if (s.valid_from && date < s.valid_from) return false;
    if (s.valid_until && date > s.valid_until) return false;
    if (slug && norm(s.game.slug) !== norm(slug)) return false;
    const k = norm(s.draw_label);
    return key && (k === key || k.includes(key) || key.includes(k));
  });
  return found.length === 1 ? found[0] : null;
}
function promptFor(row, list) {
  const compact = list.map(s => ({
    game_slug: s.game.slug, game_name: s.game.name, weekday: s.weekday,
    draw_label: s.draw_label, numbers_per_draw: s.numbers_per_draw,
    valid_from: s.valid_from, valid_until: s.valid_until
  }));
  return [
    "Lis fidèlement les résultats visibles dans l'image ou le message.",
    "N'invente aucune date, boule, ni libellé. Les heures, identifiants et dates ne sont pas des boules.",
    "Extrais chaque tirage séparément. Mets aussi les nombres douteux dans candidate_numbers mais ne les mets pas dans numbers.",
    "Ne force pas un rapprochement avec les horaires de référence.",
    "Horaires de référence: " + JSON.stringify(compact),
    "Horodatage du message: " + String(row.message_published_at || "non indiqué"),
    "Texte et légende: " + [row.message_text, row.caption].filter(Boolean).join("\n"),
    "Réponds uniquement en JSON selon ce schéma:",
    '{"draw_date":"YYYY-MM-DD ou null","game_slug":"slug exact ou null","draws":[{"draw_label":"libellé","numbers":[1,2],"candidate_numbers":[1,2],"uncertain":false,"source_excerpt":"extrait"}],"uncertain_fields":[],"source_text":"texte lu"}',
    "Si date illisible: null. Si aucun résultat clair: draws vide. Ne devine jamais."
  ].join("\n");
}
function validate(data, list) {
  const errors = [];
  const date = isoDate(data.draw_date) ? data.draw_date : null;
  if (!date) errors.push("Date du tirage absente ou non reconnue.");
  const input = Array.isArray(data.draws) ? data.draws : [];
  if (!input.length) errors.push("Aucun tirage extrait avec certitude.");
  const extracted = input.map(d => {
    const label = String(d.draw_label || "").trim();
    const numbers = ints(d.numbers);
    const candidates = ints(d.candidate_numbers || d.numbers);
    const schedule = matchSchedule(list, label, date, data.game_slug || null);
    const game = schedule ? schedule.game : null;
    const min = game && Number.isInteger(game.min_number) ? game.min_number : 1;
    const max = game && Number.isInteger(game.max_number) ? game.max_number : 90;
    const expected = schedule ? schedule.numbers_per_draw : null;
    const local = [];
    if (!label) local.push("Libellé manquant.");
    if (!schedule) local.push("Aucun horaire actif unique ne correspond au jour et au libellé.");
    if (!numbers.length) local.push("Aucun nombre extrait.");
    if (numbers.some(n => !Number.isInteger(n) || n < min || n > max)) local.push("Boule hors plage.");
    if (new Set(numbers).size !== numbers.length) local.push("Boules en double.");
    if (expected !== null && numbers.length !== expected) local.push("Nombre de boules différent du format attendu (" + expected + ").");
    if (d.uncertain === true) local.push("Lecture signalée incertaine par le modèle.");
    local.forEach(e => errors.push(label + ": " + e));
    return {
      game_slug: game ? game.slug : (data.game_slug || null),
      game_name: game ? game.name : null,
      schedule_id: schedule ? schedule.id : null,
      draw_date: date, draw_label: label || null,
      numbers, candidate_numbers: candidates,
      expected_count: expected, min_number: min, max_number: max,
      exact_count_match: expected === null ? null : numbers.length === expected,
      source_excerpt: String(d.source_excerpt || "").slice(0, 250),
      candidate_valid: local.length === 0, validation_errors: local
    };
  });
  const unknown = Array.isArray(data.uncertain_fields) ? data.uncertain_fields.map(x => String(x).slice(0, 120)) : [];
  unknown.forEach(x => errors.push("Champ incertain: " + x));
  return { extracted, errors: Array.from(new Set(errors)) };
}
async function nextRow(env) {
  const path = "/rest/v1/whatsapp_result_inbox?select=id,source_channel_url,external_message_id,message_published_at,payload_type,message_text,caption,media_storage_path,media_mime_type,raw_payload&extraction_status=eq.queued&order=received_at.asc&limit=1";
  const rows = await db(env, path);
  if (!Array.isArray(rows) || !rows.length) return null;
  const row = rows[0];
  const changed = await db(env, "/rest/v1/whatsapp_result_inbox?id=eq." + encodeURIComponent(row.id) + "&extraction_status=eq.queued", {
    method: "PATCH", headers: { "Prefer": "return=representation" },
    body: JSON.stringify({ extraction_status: "extracting", error_message: null })
  });
  return Array.isArray(changed) && changed.length ? row : null;
}
async function imageDataUrl(env, row) {
  if (!row.media_storage_path) return null;
  const path = row.media_storage_path.split("/").map(encodeURIComponent).join("/");
  const r = await fetch(env.SUPABASE_URL + "/storage/v1/object/" + BUCKET + "/" + path, {
    headers: { "apikey": env.SUPABASE_SERVICE_ROLE_KEY, "authorization": "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY }
  });
  if (!r.ok) throw new Error("Téléchargement du média privé impossible (HTTP " + r.status + ").");
  const mime = (r.headers.get("content-type") || row.media_mime_type || "image/jpeg").split(";")[0];
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new Error("Format d'image non pris en charge: " + mime);
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error("Image supérieure à 500 Ko. Envoyer une image compressée.");
  return "data:" + mime + ";base64," + base64(bytes);
}
async function processRow(env, row) {
  try {
    const list = await schedules(env);
    const image = await imageDataUrl(env, row);
    if (!image && !String(row.message_text || row.caption || "").trim()) throw new Error("Aucun texte ni image lisible dans le message.");
    const options = {
      messages: [
        { role: "system", content: "Tu extrais les données visibles sans jamais deviner. Réponds en JSON uniquement." },
        { role: "user", content: promptFor(row, list) }
      ],
      max_tokens: 1200, temperature: 0
    };
    if (image) options.image = image;
    const inference = await env.AI.run(MODEL, options);
    const raw = modelText(inference);
    const parsed = jsonObject(raw);
    const checked = validate(parsed, list);
    await db(env, "/rest/v1/whatsapp_result_inbox?id=eq." + encodeURIComponent(row.id) + "&extraction_status=eq.extracting", {
      method: "PATCH", headers: { "Prefer": "return=minimal" },
      body: JSON.stringify({
        extraction_status: "needs_review", extracted_draws: checked.extracted,
        extraction_confidence: null, validation_errors: checked.errors, error_message: null,
        raw_payload: {
          ...((row.raw_payload && typeof row.raw_payload === "object") ? row.raw_payload : {}),
          worker: "homme-talentueux-results-ai", model: MODEL,
          model_output: raw.slice(0, 10000),
          model_source_text: String(parsed.source_text || "").slice(0, 1200),
          message_published_at: row.message_published_at, requires_human_review: true
        }
      })
    });
    return { id: row.id, status: "needs_review", draws: checked.extracted.length, errors: checked.errors.length };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Erreur IA inconnue.";
    try {
      await db(env, "/rest/v1/whatsapp_result_inbox?id=eq." + encodeURIComponent(row.id) + "&extraction_status=eq.extracting", {
        method: "PATCH", headers: { "Prefer": "return=minimal" },
        body: JSON.stringify({ extraction_status: "failed", error_message: message.slice(0, 700) })
      });
    } catch (_) {}
    return { id: row.id, status: "failed", error: message };
  }
}
async function runOne(env) {
  const row = await nextRow(env);
  if (!row) return { processed: 0, message: "Aucun message autorisé en attente." };
  return { processed: 1, result: await processRow(env, row) };
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return out({ ok: true, service: "homme-talentueux-results-ai", model: MODEL, cron: "5 minutes", human_review_required: true });
    }
    if (request.method !== "POST") return out({ error: "Méthode non autorisée." }, 405);
    if (!env.WORKER_SHARED_SECRET || !equal(request.headers.get("authorization"), "Bearer " + env.WORKER_SHARED_SECRET)) return out({ error: "Non autorisé." }, 401);
    if (url.pathname === "/process-now") {
      try { return out(await runOne(env)); }
      catch (e) { return out({ error: e instanceof Error ? e.message : "Erreur Worker." }, 500); }
    }
    if (url.pathname === "/admin/accept-model-license") {
      try {
        const result = await env.AI.run(MODEL, { prompt: "agree" });
        return out({ ok: true, message: "Demande initiale de licence envoyée.", result });
      } catch (e) { return out({ ok: false, error: e instanceof Error ? e.message : "Erreur licence." }, 502); }
    }
    return out({ error: "Route inconnue." }, 404);
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runOne(env).catch(e => console.error("Cron error:", e)));
  }
};
