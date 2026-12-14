import { createClient } from "npm:@supabase/supabase-js@2";

const SOURCE_URL = "https://lonato.tg/nos-jeux/resultats-des-tirages/";
const SOURCE_HOST = "lonato.tg";
const TOKEN_SHA256 = "34090e42e61c800d8d64d77e41780bf432f114623a39f8208ac7d47594b8ec14";
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, x-ht-internal-key, apikey",
  "access-control-allow-methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json; charset=utf-8" },
  });
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)));
}

function cellText(value: string): string {
  return decodeEntities(value
    .replace(/<br\s*\/?\s*>/gi, " ")
    .replace(/<\/(?:div|p|li)>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseTableId(html: string): string | null {
  const patterns = [
    /data-wpdatatable[_-]?id=["']?(\d+)/i,
    /id=["'](?:wpdatatable-container-|table_)(\d+)["']/i,
    /wpDataTable(?:Init)?\s*\(\s*["']?(\d+)/i,
    /(?:wpDataTable|wpdatatable)[_-]?(\d+)/i,
    /table_id["']?\s*[:=]\s*["']?(\d+)/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

function parseTables(html: string) {
  const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((m) => m[0]);
  for (const markup of tables) {
    const tr = [...markup.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
    if (!tr.length) continue;
    const parsed = tr.map((row) =>
      [...row.matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)].map((m) => cellText(m[1]))
    ).filter((cells) => cells.length > 1);
    const headerIndex = parsed.findIndex((cells) => {
      const joined = normalize(cells.join(" "));
      return joined.includes("nomdujeu") && joined.includes("datedutirage") &&
        joined.includes("resultats");
    });
    if (headerIndex < 0) continue;
    const headers = parsed[headerIndex];
    const rows = parsed.slice(headerIndex + 1).filter((cells) => cells.length >= headers.length - 1);
    return { headers, rows, tableCount: tables.length };
  }
  return { headers: [] as string[], rows: [] as string[][], tableCount: tables.length };
}

function readAjaxRows(payload: unknown): { rows: unknown[]; total: number | null; keys: string[] } {
  if (!payload || typeof payload !== "object") return { rows: [], total: null, keys: [] };
  const obj = payload as Record<string, unknown>;
  const candidates = [obj.data, obj.aaData, obj.rows, obj.results];
  const rows = candidates.find(Array.isArray) as unknown[] | undefined;
  const totalRaw = obj.recordsTotal ?? obj.iTotalRecords ?? obj.total;
  const total = Number.isFinite(Number(totalRaw)) ? Number(totalRaw) : null;
  return { rows: rows || [], total, keys: Object.keys(obj).slice(0, 20) };
}

async function requestWpDataTable(tableId: string, startRow: number, length: number) {
  const columns = ["wdt_ID","wdt_created_by","wdt_created_at","wdt_last_edited_by","wdt_last_edited_at","Nom du jeu","Numéro du tirage","Date du tirage","Résultats","Bonus"];
  const params = new URLSearchParams({
    draw: String(Math.floor(startRow / length) + 1),
    start: String(startRow),
    length: String(length),
    "search[value]": "",
    "search[regex]": "false",
    "order[0][column]": "7",
    "order[0][dir]": "desc",
  });
  columns.forEach((name, i) => {
    params.set(`columns[${i}][data]`, String(i));
    params.set(`columns[${i}][name]`, name);
    params.set(`columns[${i}][searchable]`, "true");
    params.set(`columns[${i}][orderable]`, "true");
    params.set(`columns[${i}][search][value]`, "");
    params.set(`columns[${i}][search][regex]`, "false");
  });

  const url = "https://lonato.tg/wp-admin/admin-ajax.php?action=get_wdtable&table_id=" + encodeURIComponent(tableId);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      "x-requested-with": "XMLHttpRequest",
      "referer": SOURCE_URL,
      "origin": "https://lonato.tg",
      "user-agent": "HommeTalentueuxResultsSync/1.0 (authorized results integration)",
    },
    body: params.toString(),
    signal: AbortSignal.timeout(25000),
  });
  const text = await response.text();
  let payload: unknown = null;
  try { payload = JSON.parse(text); } catch { /* WordPress may return HTML or an error */ }
  const parsed = readAjaxRows(payload);
  return {
    method: "POST",
    status: response.status,
    contentType: response.headers.get("content-type") || "",
    bytes: text.length,
    payload,
    rows: parsed.rows,
    total: parsed.total,
    keys: parsed.keys,
    excerpt: parsed.rows.length ? undefined : text.slice(0, 500),
  };
}

function parseFeaturedCards(bodyText: string, headers: string[]): { rows: unknown[][]; diagnostics: Record<string, unknown> } {
  const titlePattern = /(MATINAL|DIAMANT|GOLD|CASH|BOOM|BENZ|PRESTIGE|MILLION|SUPER|KADOO|KING|SAM|BINGO)\s*N[°º]\s*(\d+)\s+(\d{1,2}\/\d{1,2}\/\d{4})/gi;
  const matches = [...bodyText.matchAll(titlePattern)];
  const rows: unknown[][] = [];
  const indices = {
    rowId: headerIndex(headers, ["wdtid", "id"]),
    game: headerIndex(headers, ["nomdujeu", "nom"]),
    drawNumber: headerIndex(headers, ["numerodutirage", "tiragen"]),
    date: headerIndex(headers, ["datedutirage", "date"]),
    numbers: headerIndex(headers, ["resultats", "resultat"]),
    bonus: headerIndex(headers, ["bonus"]),
  };
  const diagnostics: Record<string, unknown> = {
    matches: matches.length,
    matchSamples: matches.slice(0, 5).map((m) => m[0]),
    headerIndices: indices,
    candidates: [],
  };
  if (indices.game < 0 || indices.drawNumber < 0 || indices.date < 0 || indices.numbers < 0) return { rows, diagnostics };

  const candidates: Record<string, unknown>[] = [];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const gameName = match[1].toUpperCase();
    const drawNumber = match[2];
    const dateText = match[3];
    const nextMatchIndex = i + 1 < matches.length ? (matches[i + 1].index ?? bodyText.length) : bodyText.length;
    const menuIndex = bodyText.indexOf("Accueil", (match.index ?? 0) + match[0].length);
    const endIndex = menuIndex >= 0 ? Math.min(nextMatchIndex, menuIndex) : nextMatchIndex;
    const contentStart = (match.index ?? 0) + match[0].length;
    const numberText = bodyText.slice(contentStart, endIndex);
    const numbers = parseNumbers(numberText);
    const expected = gameName === "MATINAL" ? 10 : 5;
    candidates.push({ gameName, drawNumber, dateText, numbers, numberText: numberText.slice(0, 180), expected });
    if (numbers.length !== expected || new Set(numbers).size !== numbers.length) continue;

    const row = Array(headers.length).fill("");
    if (indices.rowId >= 0) row[indices.rowId] = "featured:" + normalize(gameName) + ":" + drawNumber + ":" + dateText;
    row[indices.game] = gameName;
    row[indices.drawNumber] = drawNumber;
    row[indices.date] = dateText;
    row[indices.numbers] = numbers.map((n) => String(n).padStart(2, "0")).join(" ");
    if (indices.bonus >= 0) row[indices.bonus] = "";
    rows.push(row);
  }
  diagnostics.candidates = candidates;
  diagnostics.parsed = rows.length;
  return { rows, diagnostics };
}

async function loadSource(inspectOnly: boolean) {
  const response = await fetch(SOURCE_URL, {
    headers: {
      "user-agent": "HommeTalentueuxResultsSync/1.0 (authorized results integration)",
      "accept": "text/html,application/xhtml+xml",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(30000),
  });
  const finalUrl = new URL(response.url);
  if (finalUrl.hostname !== SOURCE_HOST) throw new Error("La source a redirigé vers un domaine inattendu.");
  const html = await response.text();
  if (!response.ok) throw new Error("La page LONATO a répondu HTTP " + response.status);
  if (html.length < 1000 || !/Résultats des tirages|Nom du jeu/i.test(html)) {
    throw new Error("La réponse ne ressemble pas à la page officielle des résultats.");
  }

  const table = parseTables(html);
  const tableId = parseTableId(html);
  let ajaxInfo: Record<string, unknown> | null = null;
  let rows: unknown[] = [...table.rows];
  let mode = "html";

  if (tableId) {
    const ajax = await requestWpDataTable(tableId, 0, inspectOnly ? 20 : 500);
    ajaxInfo = {
      method: ajax.method, status: ajax.status, contentType: ajax.contentType, bytes: ajax.bytes,
      total: ajax.total, rows: ajax.rows.length, keys: ajax.keys, excerpt: ajax.excerpt,
      diagnostics: ajax.diagnostics,
    };
    if (ajax.rows.length) {
      rows = ajax.rows;
      mode = "wpdatatables_ajax";
      if (!inspectOnly && ajax.total && ajax.total > rows.length) {
        const maxRows = Math.min(5000, ajax.total);
        for (let start = rows.length; start < maxRows; start += 500) {
          const next = await requestWpDataTable(tableId, start, 500);
          if (!next.rows.length) break;
          rows = rows.concat(next.rows);
          if (next.rows.length < 500) break;
        }
      }
    }
  }

  const bodyText = cellText(html.replace(/<script\b[\s\S]*?<\/script>/gi, " "));
  const latestMentions = [...bodyText.matchAll(/(?:LOTO|LOTTO)?\s*[A-ZÀ-ÖØ-Þ ]{2,25}\s*N[°º]\s*\d{1,8}/gi)]
    .slice(0, 8).map((m) => m[0].trim());
  const htmlDiagnostics = ["admin-ajax.php", "get_wdtable", "wpDataTable", "wdtNonce", "table_2"]
    .map((marker) => {
      const at = html.toLowerCase().indexOf(marker.toLowerCase());
      return {
        marker,
        found: at >= 0,
        snippet: at >= 0 ? html.slice(Math.max(0, at - 160), Math.min(html.length, at + 380)) : null,
      };
    });
  const topResultSnippets = latestMentions.map((label) => {
    const at = bodyText.indexOf(label);
    return { label, snippet: at >= 0 ? bodyText.slice(at, at + 260) : "" };
  });
  const featured = parseFeaturedCards(bodyText, table.headers);
  const featuredRows = featured.rows;
  if (featuredRows.length) {
    const seen = new Set(rows.map((row) => JSON.stringify(row)));
    for (const row of featuredRows) {
      const key = JSON.stringify(row);
      if (!seen.has(key)) rows.push(row);
      seen.add(key);
    }
    if (mode === "html") mode = "html_with_featured_cards";
  }

  return {
    httpStatus: response.status,
    finalUrl: response.url,
    htmlBytes: html.length,
    tableId,
    headers: table.headers,
    visibleHtmlRows: table.rows.length,
    rows,
    sourceMode: mode,
    ajaxInfo,
    latestMentions,
    htmlDiagnostics,
    topResultSnippets,
    featuredDiagnostics: featured.diagnostics,
    htmlExcerpt: inspectOnly ? bodyText.slice(0, 1000) : undefined,
  };
}

function valueFromRow(row: unknown, index: number, keys: string[]): string {
  if (Array.isArray(row)) return cellText(String(row[index] ?? ""));
  if (row && typeof row === "object") {
    const obj = row as Record<string, unknown>;
    const key = keys[index];
    if (key && key in obj) return cellText(String(obj[key] ?? ""));
    return cellText(String(Object.values(obj)[index] ?? ""));
  }
  return "";
}

function headerIndex(headers: string[], phrases: string[]): number {
  return headers.findIndex((h) => {
    const n = normalize(h);
    return phrases.some((p) => n.includes(p));
  });
}

function parseDrawDate(value: string): string | null {
  const m = value.match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
  if (!m) {
    const iso = value.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[0];
    return null;
  }
  const day = Number(m[1]), month = Number(m[2]), year = Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}

function parseNumbers(value: string): number[] {
  return (value.match(/\d{1,2}/g) || []).map(Number).filter((n) => n >= 1 && n <= 90);
}

function isoWeekday(date: string): number {
  const d = new Date(date + "T12:00:00Z").getUTCDay();
  return d === 0 ? 7 : d;
}

async function runSync(admin: ReturnType<typeof createClient>, source: Awaited<ReturnType<typeof loadSource>>) {
  const { data: run, error: runError } = await admin.from("lonato_sync_runs")
    .insert({ status: "running", http_status: source.httpStatus, table_id: source.tableId, source_mode: source.sourceMode,
      rows_seen: source.rows.length, diagnostics: { headers: source.headers, ajax: source.ajaxInfo, latest_mentions: source.latestMentions } })
    .select("id").single();
  if (runError || !run) throw new Error("Impossible d'ouvrir le journal de synchronisation: " + (runError?.message || "unknown"));

  try {
    const { data: game, error: gameError } = await admin.from("lottery_games")
      .select("id,slug,min_number,max_number").eq("slug", "loto-national").single();
    if (gameError || !game) throw new Error("Jeu Loto national introuvable: " + (gameError?.message || ""));

    const { data: schedules, error: scheduleError } = await admin.from("draw_schedules")
      .select("id,weekday,draw_label,numbers_per_draw,is_active").eq("game_id", game.id).eq("is_active", true);
    if (scheduleError) throw new Error("Calendrier des tirages inaccessible: " + scheduleError.message);

    const headers = source.headers;
    const indices = {
      rowId: headerIndex(headers, ["wdtid", "id"]),
      game: headerIndex(headers, ["nomdujeu", "nom"]),
      drawNumber: headerIndex(headers, ["numerodutirage", "tiragen"]),
      date: headerIndex(headers, ["datedutirage", "date"]),
      numbers: headerIndex(headers, ["resultats", "resultat"]),
      bonus: headerIndex(headers, ["bonus"]),
    };
    if (indices.game < 0 || indices.date < 0 || indices.numbers < 0) {
      throw new Error("Colonnes obligatoires non reconnues dans le tableau LONATO.");
    }

    const payload: Record<string, unknown>[] = [];
    let ignored = 0;
    for (const row of source.rows) {
      const gameLabel = valueFromRow(row, indices.game, headers);
      const dateText = valueFromRow(row, indices.date, headers);
      const drawDate = parseDrawDate(dateText);
      const mainText = valueFromRow(row, indices.numbers, headers);
      const mainNumbers = parseNumbers(mainText);
      if (!gameLabel || !drawDate || !mainNumbers.length) { ignored++; continue; }

      const today = new Date().toISOString().slice(0, 10);
      if (drawDate > today) { ignored++; continue; }

      const labelKey = normalize(gameLabel).replace(/^lott?o/, "");
      const weekday = isoWeekday(drawDate);
      const schedule = (schedules || []).find((s) =>
        Number(s.weekday) === weekday &&
        normalize(s.draw_label).replace(/^lott?o/, "") === labelKey
      );
      if (!schedule) { ignored++; continue; }

      const min = Number(game.min_number ?? 1), max = Number(game.max_number ?? 90);
      const expected = Number(schedule.numbers_per_draw || 0);
      const mainDistinct = new Set(mainNumbers);
      if (!expected || mainNumbers.length !== expected || mainDistinct.size !== mainNumbers.length ||
          mainNumbers.some((n) => n < min || n > max)) {
        ignored++;
        continue;
      }

      const bonusText = indices.bonus >= 0 ? valueFromRow(row, indices.bonus, headers) : "";
      const bonusNumbers = parseNumbers(bonusText);
      const drawNumberText = indices.drawNumber >= 0 ? valueFromRow(row, indices.drawNumber, headers) : "";
      const drawNumber = Number.parseInt(drawNumberText.replace(/[^0-9]/g, ""), 10);
      const rowId = indices.rowId >= 0 ? valueFromRow(row, indices.rowId, headers) : "";
      if (bonusNumbers.some((n) => n < min || n > max) || new Set(bonusNumbers).size !== bonusNumbers.length) {
        ignored++;
        continue;
      }

      payload.push({
        game_id: game.id,
        draw_schedule_id: schedule.id,
        draw_date: drawDate,
        draw_number: Number.isFinite(drawNumber) ? drawNumber : null,
        numbers: mainNumbers,
        bonus_numbers: bonusNumbers,
        source_url: SOURCE_URL,
        source_row_id: rowId || null,
        imported_at: new Date().toISOString(),
        verification_status: "verified",
        verified_at: new Date().toISOString(),
        raw_source: { row, headers, source_mode: source.sourceMode, table_id: source.tableId },
      });
    }

    let imported = 0;
    let updated = 0;
    const dates = payload.map((p) => String(p.draw_date)).sort();
    for (let i = 0; i < payload.length; i += 100) {
      const chunk = payload.slice(i, i + 100);
      const { data: before, error: beforeError } = await admin.from("official_draw_results")
        .select("draw_schedule_id,draw_date").eq("game_id", game.id)
        .in("draw_date", [...new Set(chunk.map((p) => String(p.draw_date)))]);
      if (beforeError) throw new Error("Lecture des résultats existants impossible: " + beforeError.message);
      const existing = new Set((before || []).map((r) => r.draw_schedule_id + "|" + r.draw_date));
      const { data: saved, error: saveError } = await admin.from("official_draw_results")
        .upsert(chunk, { onConflict: "game_id,draw_schedule_id,draw_date" })
        .select("id");
      if (saveError) throw new Error("Enregistrement des résultats impossible: " + saveError.message);
      for (const item of chunk) {
        const key = item.draw_schedule_id + "|" + item.draw_date;
        if (existing.has(key)) updated++;
        else imported++;
      }
      if (!saved) throw new Error("L'enregistrement des résultats n'a retourné aucune confirmation.");
    }

    const latestDate = dates.length ? dates[dates.length - 1] : null;
    const status = payload.length ? "succeeded" : "no_new_data";
    await admin.from("lonato_sync_runs").update({
      finished_at: new Date().toISOString(), status,
      rows_imported: imported, rows_updated: updated, rows_ignored: ignored,
      latest_draw_date: latestDate,
      diagnostics: { headers, table_id: source.tableId, source_mode: source.sourceMode,
        ajax: source.ajaxInfo, latest_mentions: source.latestMentions, parsed_rows: payload.length },
    }).eq("id", run.id);

    return { runId: run.id, status, rowsSeen: source.rows.length, rowsImported: imported,
      rowsUpdated: updated, rowsIgnored: ignored, latestDrawDate: latestDate,
      sourceMode: source.sourceMode, tableId: source.tableId };
  } catch (error) {
    await admin.from("lonato_sync_runs").update({
      finished_at: new Date().toISOString(), status: "failed",
      error_message: error instanceof Error ? error.message : String(error),
    }).eq("id", run.id);
    throw error;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const token = req.headers.get("x-ht-internal-key") || "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const actualHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!token || actualHash !== TOKEN_SHA256) return json({ error: "Unauthorized" }, 401);

  let body: { mode?: string } = {};
  try { body = await req.json(); } catch { /* default mode is inspect */ }
  const mode = body.mode || "inspect";

  try {
    const source = await loadSource(mode === "inspect");
    if (mode === "inspect") {
      return json({
        ok: true, source: SOURCE_URL, httpStatus: source.httpStatus,
        finalUrl: source.finalUrl, htmlBytes: source.htmlBytes, tableId: source.tableId,
        headers: source.headers, visibleHtmlRows: source.visibleHtmlRows,
        ajax: source.ajaxInfo, sourceMode: source.sourceMode,
        rowCount: source.rows.length, sampleRows: source.rows.slice(0, 3),
        latestMentions: source.latestMentions, htmlDiagnostics: source.htmlDiagnostics, topResultSnippets: source.topResultSnippets, featuredDiagnostics: source.featuredDiagnostics, featuredCardRows: source.rows.length - source.visibleHtmlRows, excerpt: source.htmlExcerpt,
      });
    }

    if (mode !== "sync") return json({ error: "mode must be inspect or sync" }, 400);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const secretKeysValue = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!supabaseUrl || !secretKeysValue) return json({ error: "Supabase server secrets are unavailable" }, 500);
    const secretKeys = JSON.parse(secretKeysValue);
    const admin = createClient(supabaseUrl, secretKeys.default, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await runSync(admin, source);
    return json({ ok: true, ...result });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 502);
  }
});
