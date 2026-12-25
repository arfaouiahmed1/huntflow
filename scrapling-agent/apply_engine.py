"""Playwright application-form selection, <label>-first mapping, and POST-verified submit."""

from __future__ import annotations

import re
import threading
import time
from typing import Any, Callable, Optional

FIELD_RULES = [
    # (pattern, key, kind)
    (r"full\s*name|first\s*name|last\s*name|applicant\s*name", "name", "text"),
    (r"email", "email", "text"),
    (r"phone|mobile", "phone", "text"),
    (r"linkedin", "linkedin", "text"),
    (r"portfolio|website|github|url", "portfolio", "text"),
    (r"cover\s*letter|why\s*(you|this)|message|motivation", "cover", "textarea"),
    (r"resume|cv|attachment|upload", "resume", "file"),
    (r"location|city|address", "location", "text"),
    (r"skill|stack|tech", "skills", "text"),
    (r"summary|bio|about", "summary", "textarea"),
    (r"current\s*(company|employer)|company", "current_company", "text"),
]

_IDEMPOTENCY_TTL_SECONDS = 3600.0
_submitted_lock = threading.Lock()
_submitted_cache: dict[tuple[str, str], float] = {}

_SCHEMA_JS = """(els) => els.map((el) => {
    const id = el.getAttribute("id") || "";
    let labelText = "";
    if (id) {
        const linked = el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (linked) labelText = linked.textContent || "";
    }
    if (!labelText) {
        const parentLabel = el.closest("label");
        if (parentLabel) labelText = parentLabel.textContent || "";
    }
    const ariaLabel = el.getAttribute("aria-label") || "";
    let ariaLabelledBy = "";
    const labelledByIds = (el.getAttribute("aria-labelledby") || "").trim().split(/\\s+/).filter(Boolean);
    if (labelledByIds.length) {
        ariaLabelledBy = labelledByIds
            .map((lid) => {
                const node = el.ownerDocument.getElementById(lid);
                return node ? (node.textContent || "") : "";
            })
            .join(" ");
    }
    return {
        tag: el.tagName.toLowerCase(),
        type: (el.getAttribute("type") || el.tagName.toLowerCase()).toLowerCase(),
        name: (el.getAttribute("name") || "").toLowerCase(),
        id: id.toLowerCase(),
        placeholder: (el.getAttribute("placeholder") || "").toLowerCase(),
        labelText: labelText.trim().toLowerCase(),
        ariaLabel: ariaLabel.trim().toLowerCase(),
        ariaLabelledBy: ariaLabelledBy.trim().toLowerCase(),
        disabled: Boolean(el.disabled),
    };
})"""


def _default_ts() -> str:
    return time.strftime("%H:%M:%S")


def _prune_submitted_cache(now: float) -> None:
    expired = [key for key, ts in _submitted_cache.items() if now - ts >= _IDEMPOTENCY_TTL_SECONDS]
    for key in expired:
        del _submitted_cache[key]


def _idempotency_key(url: str, profile: dict[str, Any]) -> tuple[str, str]:
    return (url.strip().lower(), str(profile.get("email") or "").strip().lower())


def reset_submission_cache() -> None:
    """Clear the in-memory idempotency cache (used by tests)."""
    with _submitted_lock:
        _submitted_cache.clear()


def _profile_value(profile: dict, key: str) -> Optional[str]:
    if key == "name":
        return profile.get("name")
    if key == "email":
        return profile.get("email")
    if key == "phone":
        return profile.get("phone")
    if key == "location":
        return profile.get("location")
    if key == "summary":
        return profile.get("summary")
    if key == "skills":
        skills = profile.get("skills") or []
        return ", ".join(skills[:10]) if skills else None
    if key == "portfolio":
        return profile.get("portfolio") or profile.get("github")
    if key == "linkedin":
        return profile.get("linkedin") or None
    if key == "cover":
        docs = profile.get("documents") or {}
        return docs.get("pitch") or docs.get("coverLetter") or None
    if key == "current_company":
        exp = profile.get("experience") or []
        return exp[0].get("company") if exp else None
    return None


def classify_apply_error(exc: BaseException) -> str:
    """Map exceptions onto the typed apply failure taxonomy."""
    msg = str(exc).lower()
    name = type(exc).__name__.lower()
    if "duplicate" in msg:
        return "duplicate_submission"
    if "no <form>" in msg or "form_not_found" in msg:
        return "form_not_found"
    if "blocked" in msg or "public url" in msg or "private" in msg or "loopback" in msg:
        return "ssrf_blocked"
    if isinstance(exc, TimeoutError) or "timeout" in name or "timed out" in msg:
        return "timeout"
    if isinstance(exc, (ImportError, ModuleNotFoundError)):
        return "browser_unavailable"
    return "submit_unverified"


def _accessible_label(meta: dict[str, Any]) -> str:
    parts = [
        meta.get("labelText") or "",
        meta.get("ariaLabel") or "",
        meta.get("ariaLabelledBy") or "",
        meta.get("placeholder") or "",
        meta.get("name") or "",
        meta.get("id") or "",
    ]
    return " ".join(p for p in parts if p).replace("_", " ").replace("-", " ").strip().lower()


def _score_form_meta(form_role: str, fields: list[dict[str, Any]], has_submit: bool) -> int:
    if form_role.lower() == "search":
        return -20
    visible = [f for f in fields if f.get("type") not in ("hidden",)]
    if len(visible) == 1:
        only = visible[0]
        if only.get("type") == "search" or only.get("name") in ("q", "s", "search", "query"):
            return -15
    score = 0
    for f in visible:
        ftype = str(f.get("type") or "").lower()
        label = _accessible_label(f)
        if ftype == "file":
            score += 5
        elif ftype == "email" or "email" in label:
            score += 4
        elif f.get("tag") == "textarea" or ftype == "textarea":
            score += 3
        elif re.search(r"name|phone|mobile|linkedin|resume|cover", label):
            score += 2
        elif ftype not in ("submit", "button", "reset"):
            score += 1
    if has_submit:
        score += 2
    return score


def select_application_form(page):
    """Inspect top-level page and child iframes to select the most likely application form."""
    targets = [page]
    frames = getattr(page, "frames", None)
    if isinstance(frames, (list, tuple)):
        main_frame = getattr(page, "main_frame", None)
        for frame in frames:
            if frame is not page and frame is not main_frame:
                targets.append(frame)

    best_score = -10_000
    best_pair: Optional[tuple[Any, Any]] = None

    for target in targets:
        try:
            forms = target.locator("form")
            count = forms.count()
        except Exception:  # noqa: BLE001
            continue
        for idx in range(count):
            form = forms.nth(idx)
            try:
                role = str(form.get_attribute("role") or "") if hasattr(form, "get_attribute") else ""
            except Exception:  # noqa: BLE001
                role = ""
            try:
                fields = form.locator("input, textarea, select").evaluate_all(_SCHEMA_JS)
            except Exception:  # noqa: BLE001
                fields = []
            try:
                has_submit = (
                    form.locator(
                        "button[type='submit'], input[type='submit'], button:has-text('Submit'), button:has-text('Apply')"
                    ).count()
                    > 0
                )
            except Exception:  # noqa: BLE001
                has_submit = False
            score = _score_form_meta(role, fields, has_submit)
            if score > best_score:
                best_score = score
                best_pair = (target, form)

    if best_pair is None:
        raise RuntimeError("No <form> element found on the page.")
    return best_pair


def detect_and_fill(
    page,
    profile: dict,
    documents: dict,
    logs: list,
    submit: bool,
    run_id: str = "",
    *,
    ts_fn: Callable[[], str] = _default_ts,
    record_fn: Optional[Callable[..., None]] = None,
    shot_fn: Optional[Callable[..., Any]] = None,
) -> tuple[str, list[str]]:
    """Find the application form, fill mapped fields, and POST-verify submission."""
    merged_profile = dict(profile or {})
    if documents and not merged_profile.get("documents"):
        merged_profile["documents"] = documents

    def _rec(message: str, kind: str = "info", data: Optional[dict[str, Any]] = None) -> None:
        if record_fn is not None:
            record_fn(run_id, message, kind, data)

    def _shot(label: str) -> None:
        if shot_fn is not None:
            shot_fn(run_id, page, label)

    page_url = str(getattr(page, "url", "") or "")
    key = _idempotency_key(page_url, merged_profile)
    if submit and page_url:
        now = time.time()
        with _submitted_lock:
            _prune_submitted_cache(now)
            if key in _submitted_cache:
                msg = "Duplicate submission blocked by idempotency window (already submitted recently)."
                logs.append({"timestamp": ts_fn(), "message": msg, "type": "warning", "code": "duplicate_submission"})
                _rec(msg, "warning")
                return ("manual_required", [])

    logs.append({"timestamp": ts_fn(), "message": "Inspecting form DOM schema...", "type": "info"})
    _rec("Inspecting form DOM schema...", "info")
    try:
        _target, form = select_application_form(page)
    except RuntimeError:
        _rec("No <form> element found on the page", "error")
        raise
    _shot("form detected")

    schema = form.locator("input, textarea, select").evaluate_all(_SCHEMA_JS)
    msg = f"Detected {len(schema)} form fields"
    logs.append({"timestamp": ts_fn(), "message": msg, "type": "info"})
    _rec(msg, "info")

    mapped = 0
    filled_fields: list[str] = []
    for i, el_meta in enumerate(schema):
        el_type = str(el_meta.get("type") or "").lower()
        el_name = str(el_meta.get("name") or "")
        el_id = str(el_meta.get("id") or "")
        label = _accessible_label(el_meta)

        if el_type in ("hidden", "submit", "button", "checkbox", "radio", "reset"):
            continue
        if el_type == "file":
            msg = "Resume upload field requires manual attach"
            logs.append({"timestamp": ts_fn(), "message": msg, "type": "warning"})
            _rec(msg, "warning")
            continue

        rule_key = None
        for pattern, rkey, _kind in FIELD_RULES:
            if re.search(pattern, label):
                rule_key = rkey
                break

        value = _profile_value(merged_profile, rule_key) if rule_key else None
        if value is None:
            continue

        locator = form.locator("input, textarea, select").nth(i)
        try:
            if el_type == "select" or el_meta.get("tag") == "select":
                options = locator.locator("option").all_text_contents()
                match = next(
                    (
                        o
                        for o in options
                        if any(kw in o.lower() for kw in value.lower().split()[:2] or [value.lower()])
                    ),
                    None,
                )
                if match:
                    locator.select_option(label=match)
                    target = el_name or el_id or el_type
                    _rec(f"Selected an option for {target}", "info", {"action": "select", "target": target})
                continue
            locator.fill(value, timeout=4000)
            mapped += 1
            filled_fields.append(el_name or el_id or el_type)
            target = el_name or el_id or el_type
            _rec(f"Filled {target} ({rule_key or 'auto'})", "info", {"action": "fill", "target": target})
        except Exception as e:  # noqa: BLE001
            msg = f"Could not fill '{el_name or el_id or el_type}' - {e}"
            logs.append({"timestamp": ts_fn(), "message": msg, "type": "warning"})
            _rec(msg, "warning")

    msg = f"Injected {mapped} fields from profile + documents"
    logs.append({"timestamp": ts_fn(), "message": msg, "type": "info"})
    _rec(msg, "info")
    _shot("fields injected")

    if not submit:
        msg = "Prefill mode - human review and submit required"
        logs.append({"timestamp": ts_fn(), "message": msg, "type": "warning"})
        _rec(msg, "warning")
        return ("manual_required", filled_fields)

    submit_btn = form.locator(
        "button[type='submit'], input[type='submit'], button:has-text('Submit'), button:has-text('Apply')"
    ).first
    if submit_btn.count() == 0:
        msg = "Submit button not found - human review required"
        logs.append({"timestamp": ts_fn(), "message": msg, "type": "warning", "code": "submit_unverified"})
        _rec(msg, "warning")
        return ("manual_required", filled_fields)

    write_response_ok = False

    def _on_response(response) -> None:
        nonlocal write_response_ok
        try:
            method = str(response.request.method or "").upper()
            status = int(response.status)
            if method in ("POST", "PUT", "PATCH") and 200 <= status < 400:
                write_response_ok = True
        except Exception:  # noqa: BLE001
            pass

    on_fn = getattr(page, "on", None)
    remove_listener_fn = getattr(page, "remove_listener", None)
    if callable(on_fn):
        on_fn("response", _on_response)

    before_url = str(getattr(page, "url", "") or "")
    try:
        msg = "Clicking the submit control..."
        logs.append({"timestamp": ts_fn(), "message": msg, "type": "info"})
        _rec(msg, "warning", {"action": "click", "target": "submit"})
        submit_btn.click()
        if hasattr(page, "wait_for_timeout"):
            page.wait_for_timeout(3500)
        _shot("after submit click")
    finally:
        if callable(remove_listener_fn):
            try:
                remove_listener_fn("response", _on_response)
            except Exception:  # noqa: BLE001
                pass

    form_gone = False
    try:
        form_gone = form.count() == 0
    except Exception:  # noqa: BLE001
        form_gone = False
    url_changed = str(getattr(page, "url", "") or "") != before_url
    confirmation_seen = False
    try:
        confirmation = page.locator(
            "text=/thank you|application (was )?(received|submitted)|successfully submitted|submission confirmed/i"
        ).first
        confirmation_seen = confirmation.count() > 0
    except Exception:  # noqa: BLE001
        confirmation_seen = False

    # Require a verified 2xx/3xx POST/PUT/PATCH response PLUS visible transition evidence.
    confirmed = write_response_ok and (form_gone or url_changed or confirmation_seen)
    if not confirmed:
        msg = "Submit clicked, but no POST-verified confirmation was detected - verify manually"
        logs.append({"timestamp": ts_fn(), "message": msg, "type": "warning", "code": "submit_unverified"})
        _rec(msg, "warning", {"action": "verify", "target": "submission"})
        return ("manual_required", filled_fields)

    if page_url:
        with _submitted_lock:
            _prune_submitted_cache(time.time())
            _submitted_cache[key] = time.time()

    msg = "Submission verified by HTTP write response and page transition"
    logs.append({"timestamp": ts_fn(), "message": msg, "type": "success"})
    _rec(msg, "success", {"action": "verify", "target": "submission"})
    return ("applied", filled_fields)
