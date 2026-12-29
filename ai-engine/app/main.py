from __future__ import annotations

import hmac
import io
import json
import os
import re
import subprocess
from collections import Counter, defaultdict
from datetime import date, datetime
from statistics import mean
from typing import Any

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

API_KEY = os.getenv("AI_ENGINE_API_KEY", "")
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MIN_HISTORY = 10
DECAY = 0.94

app = FastAPI(
    title="HOMME TALENTUEUX — moteur IA",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
)


def require_api_key(provided: str) -> None:
    if not API_KEY:
        raise HTTPException(status_code=503, detail="AI_ENGINE_API_KEY is not configured.")
    if not hmac.compare_digest(provided or "", API_KEY):
        raise HTTPException(status_code=401, detail="Invalid AI engine key.")


def normalize_text(value: str) -> str:
    import unicodedata
    value = unicodedata.normalize("NFD", value)
    value = "".join(ch for ch in value if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", "", value.lower())


def numeric_tokens(value: str, min_number: int, max_number: int) -> list[int]:
    tokens = [int(x) for x in re.findall(r"(?<!\d)\d{1,2}(?!\d)", value)]
    return [n for n in tokens if min_number <= n <= max_number]


def parse_draw_candidates(
    text: str,
    expected_draws: list[dict[str, Any]],
    min_number: int,
    max_number: int,
) -> list[dict[str, Any]]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    normalized_lines = [normalize_text(line) for line in lines]
    positions: list[tuple[int, dict[str, Any]]] = []

    for draw in expected_draws:
        label = str(draw.get("label") or "").strip()
        aliases = [label, *(draw.get("aliases") or [])]
        normalized_aliases = [normalize_text(str(a)) for a in aliases if str(a).strip()]
        if not normalized_aliases:
            continue
        for index, line in enumerate(normalized_lines):
            if any(alias and alias in line for alias in normalized_aliases):
                positions.append((index, draw))
                break

    positions.sort(key=lambda item: item[0])
    found: list[dict[str, Any]] = []
    for position, (line_index, draw) in enumerate(positions):
        next_index = positions[position + 1][0] if position + 1 < len(positions) else len(lines)
        segment = "\n".join(lines[line_index:next_index])
        # Ignore calendar dates and draw identifiers before collecting result balls.
        segment = re.sub(r"\b\d{1,2}[/. -]\d{1,2}[/. -]\d{2,4}\b", " ", segment)
        expected_count = int(draw.get("numbers_per_draw") or 0)
        lo = int(draw.get("min_number") or min_number)
        hi = int(draw.get("max_number") or max_number)
        label = str(draw.get("label") or "")
        tokens = numeric_tokens(segment, lo, hi)
        # The label may itself contain digits (for example "5/90"); remove those
        # only from the first line before looking for the result sequence.
        first_line = lines[line_index]
        for alias in [label, *(draw.get("aliases") or [])]:
            if alias:
                first_line = re.sub(re.escape(str(alias)), " ", first_line, flags=re.IGNORECASE)
        remainder = "\n".join([first_line, *lines[line_index + 1:next_index]])
        remainder = re.sub(r"\b\d{1,2}[/. -]\d{1,2}[/. -]\d{2,4}\b", " ", remainder)
        tokens = numeric_tokens(remainder, lo, hi)
        unique: list[int] = []
        for number in tokens:
            if number not in unique:
                unique.append(number)
        exact = expected_count > 0 and len(unique) == expected_count
        found.append({
            "draw_label": label,
            "numbers": sorted(unique) if exact else [],
            "candidate_numbers": unique,
            "expected_count": expected_count,
            "exact_count_match": exact,
            "needs_review": True,
            "quality": "exact-count-candidate" if exact else "ambiguous-number-count",
            "source_excerpt": segment[:500],
        })
    return found


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    try:
        result = subprocess.run(
            ["tesseract", "--version"],
            capture_output=True, text=True, timeout=5, check=True,
        )
        version = result.stdout.splitlines()[0] if result.stdout else "available"
    except Exception:
        version = "unavailable"
    return {"ok": True, "service": "homme-talentueux-ai-engine", "ocr": version}


@app.post("/v1/extract")
async def extract_result(
    image: UploadFile | None = File(default=None),
    text: str = Form(default=""),
    expected_draws: str = Form(default="[]"),
    min_number: int = Form(default=1),
    max_number: int = Form(default=90),
    x_ai_engine_key: str = Header(default="", alias="X-AI-Engine-Key"),
) -> dict[str, Any]:
    require_api_key(x_ai_engine_key)
    if min_number < 0 or max_number <= min_number or max_number > 999:
        raise HTTPException(status_code=400, detail="Invalid number range.")
    try:
        draws = json.loads(expected_draws)
        if not isinstance(draws, list):
            raise ValueError("expected_draws must be a JSON array")
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid expected_draws JSON.") from exc

    ocr_text = ""
    if image is not None:
        data = await image.read()
        if not data or len(data) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="Image must be between 1 byte and 8 MB.")
        try:
            with Image.open(io.BytesIO(data)) as opened:
                opened.verify()
            with Image.open(io.BytesIO(data)) as opened:
                prepared = ImageOps.exif_transpose(opened).convert("RGB")
                prepared.thumbnail((3600, 3600))
                output = io.BytesIO()
                prepared.save(output, format="PNG")
        except Exception as exc:
            raise HTTPException(status_code=415, detail="Unsupported or invalid image.") from exc

        try:
            result = subprocess.run(
                ["tesseract", "stdin", "stdout", "-l", "fra+eng", "--psm", "6"],
                input=output.getvalue(),
                capture_output=True,
                timeout=25,
                check=True,
            )
            ocr_text = result.stdout.decode("utf-8", errors="replace")
        except subprocess.TimeoutExpired as exc:
            raise HTTPException(status_code=504, detail="OCR processing timed out.") from exc
        except subprocess.CalledProcessError as exc:
            raise HTTPException(status_code=502, detail="OCR engine could not read the image.") from exc

    combined_text = "\n".join(part for part in [text.strip(), ocr_text.strip()] if part)
    if not combined_text:
        raise HTTPException(status_code=422, detail="No readable text or image was supplied.")

    candidates = parse_draw_candidates(combined_text, draws, min_number, max_number)
    date_candidates = re.findall(
        r"\b(?:\d{1,2}[/. -]\d{1,2}[/. -]\d{4}|\d{4}-\d{2}-\d{2})\b",
        combined_text,
    )
    return {
        "ok": True,
        "engine_version": "ht-ocr-parser-0.1",
        "ocr_text": ocr_text,
        "combined_text": combined_text,
        "date_candidates": date_candidates,
        "draw_candidates": candidates,
        "requires_human_review": True,
        "note": "OCR candidates are not official results until validated against the source and draw schedule.",
    }


class HistoryDraw(BaseModel):
    draw_date: date
    draw_label: str = ""
    numbers: list[int]


class AnalysisRequest(BaseModel):
    min_number: int = Field(ge=0, le=999)
    max_number: int = Field(gt=0, le=999)
    numbers_per_draw: int = Field(gt=0, le=999)
    selection_count: int = Field(gt=0, le=999)
    target_draw_label: str = ""
    history: list[HistoryDraw]


def rank_history(
    history: list[HistoryDraw],
    min_number: int,
    max_number: int,
    target_draw_label: str,
    selection_count: int,
) -> tuple[list[dict[str, Any]], list[HistoryDraw], str]:
    valid = [
        row for row in history
        if len(row.numbers) == len(set(row.numbers))
        and all(min_number <= n <= max_number for n in row.numbers)
    ]
    valid.sort(key=lambda row: row.draw_date)
    target = normalize_text(target_draw_label)
    exact = [row for row in valid if target and normalize_text(row.draw_label) == target]
    if len(exact) >= MIN_HISTORY:
        sample, scope = exact[-200:], "same-draw"
    else:
        sample, scope = valid[-200:], "same-number-format-fallback"
    if len(sample) < MIN_HISTORY:
        raise HTTPException(
            status_code=422,
            detail=f"Historique vérifié insuffisant : {len(sample)} tirage(s), minimum {MIN_HISTORY}.",
        )

    weighted = defaultdict(float)
    frequency = Counter()
    last_seen: dict[int, int] = {}
    total_weight = 0.0
    for recency_rank, row in enumerate(reversed(sample)):
        weight = DECAY ** recency_rank
        total_weight += weight
        for number in row.numbers:
            weighted[number] += weight
            frequency[number] += 1
            last_seen.setdefault(number, recency_rank)

    total_draws = len(sample)
    draw_size = len(sample[-1].numbers)
    range_size = max_number - min_number + 1
    expected_frequency = total_draws * draw_size / range_size
    max_weight = max(weighted.values()) if weighted else 1.0
    ranked = []
    for number in range(min_number, max_number + 1):
        score = weighted[number] / max_weight
        ranked.append({
            "number": number,
            "score": round(score, 6),
            "frequency": int(frequency[number]),
            "weighted_frequency": round(weighted[number], 6),
            "observed_vs_expected": round(frequency[number] / expected_frequency, 4) if expected_frequency else None,
            "draws_since_last_seen": last_seen.get(number, total_draws),
        })
    ranked.sort(key=lambda row: (-row["score"], -row["frequency"], row["number"]))
    return ranked, sample, scope


@app.post("/v1/analyze")
def analyze_history(
    payload: AnalysisRequest,
    x_ai_engine_key: str = Header(default="", alias="X-AI-Engine-Key"),
) -> dict[str, Any]:
    require_api_key(x_ai_engine_key)
    if payload.max_number <= payload.min_number:
        raise HTTPException(status_code=400, detail="Invalid number range.")
    range_size = payload.max_number - payload.min_number + 1
    if payload.selection_count > range_size:
        raise HTTPException(status_code=400, detail="Selection count exceeds the number range.")
    if any(len(row.numbers) != payload.numbers_per_draw for row in payload.history):
        # Keep only rows matching the official format; never fabricate missing numbers.
        history = [row for row in payload.history if len(row.numbers) == payload.numbers_per_draw]
    else:
        history = payload.history

    ranked, sample, scope = rank_history(
        history, payload.min_number, payload.max_number,
        payload.target_draw_label, payload.selection_count,
    )
    chosen = [row["number"] for row in ranked[:payload.selection_count]]
    random_baseline = payload.selection_count * payload.numbers_per_draw / range_size

    # Walk-forward backtest: each historical target is ranked only with older draws.
    ordered = sorted(sample, key=lambda row: row.draw_date)
    hit_counts: list[int] = []
    tested = 0
    if len(ordered) >= MIN_HISTORY + 10:
        first_target = MIN_HISTORY
        for target_idx in range(first_target, len(ordered)):
            training = ordered[:target_idx]
            try:
                prior_ranked, _, _ = rank_history(
                    training, payload.min_number, payload.max_number,
                    payload.target_draw_label, payload.selection_count,
                )
            except HTTPException:
                continue
            picks = {row["number"] for row in prior_ranked[:payload.selection_count]}
            hit_counts.append(len(picks.intersection(set(ordered[target_idx].numbers))))
            tested += 1

    backtest = None
    if hit_counts:
        avg_hits = mean(hit_counts)
        backtest = {
            "tested_draws": tested,
            "average_hits": round(avg_hits, 4),
            "random_baseline_average_hits": round(random_baseline, 4),
            "difference_vs_random_baseline": round(avg_hits - random_baseline, 4),
            "beats_random_baseline_by_mean": avg_hits > random_baseline,
            "warning": "Exploratory backtest only; not proof of future predictive performance.",
        }

    return {
        "ok": True,
        "engine_version": "ht-history-decay-1",
        "method": "frequency-weighted-by-recency",
        "sample_count": len(sample),
        "sample_scope": scope,
        "latest_history_date": max(row.draw_date for row in sample).isoformat(),
        "target_draw_label": payload.target_draw_label,
        "suggested_numbers": chosen,
        "ranking": ranked,
        "backtest": backtest,
        "random_baseline_expected_hits": round(random_baseline, 4),
        "note": "Les tirages sont aléatoires. Cette analyse décrit les résultats passés et ne garantit ni ne prédit un gain.",
    }
