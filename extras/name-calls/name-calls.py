#!/usr/bin/env python3
"""Name Meet recordings after their Google Calendar event.

For every ~/Downloads/MeetRec/*-meet-<code>[-audio].webm it looks for a calendar
event with the same Meet link (X-GOOGLE-CONFERENCE) whose time overlaps the
recording, then renames the file to YYYY-MM-DD-HHmm-<Event-Title>[-audio].webm
and writes <same name>.json with the title, organizer and attendees
(merged into the sidecar the extension saved: `<name>.json`, or `<name>.names.json`
from the first version, which list who was on the page and the caption turns).
Recordings with no matching event (ad-hoc calls) keep their name.
The Meet code is written under both spellings (`meet_code`, `meetingCode`): after the
rename it is no longer in the file name.

Calendars: every GCAL_ICS_* variable in the environment is a secret iCal URL
(Google Calendar -> Settings -> "Secret address in iCal format").
  GCAL_ICS_WORK=https://... python name-calls.py [--dry-run]
Needs ffprobe (ffmpeg) on the PATH and `pip install -r requirements.txt`.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import icalendar
import recurring_ical_events

FOLDER = Path(os.environ.get("MEETREC_DIR", Path.home() / "Downloads" / "MeetRec"))
NAME_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})-(\d{4})-(?:.+?-)?meet-([a-z]{3}-[a-z]{4}-[a-z]{3})(-audio)?\.webm$")
DRY = "--dry-run" in sys.argv


def load_calendars():
    cals = []
    for key, url in sorted(os.environ.items()):
        if not key.startswith("GCAL_ICS_") or not url.startswith("https://"):
            continue
        with urllib.request.urlopen(url, timeout=30) as r:
            cals.append((key, icalendar.Calendar.from_ical(r.read())))
    return cals


def _ffprobe():
    # launchd and Task Scheduler give a minimal PATH
    for cand in ("/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe"):
        if os.path.exists(cand):
            return cand
    return shutil.which("ffprobe") or "ffprobe"


def duration_s(path):
    out = subprocess.run([_ffprobe(), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True).stdout.strip()
    try:
        return float(out)
    except ValueError:
        return 0.0


def slug(title):
    s = re.sub(r"[^\w\s-]", "", title, flags=re.UNICODE).strip()
    s = re.sub(r"[\s_]+", "-", s)
    return "-".join(w[:1].upper() + w[1:] for w in s.split("-") if w)[:80] or "Call"


def emails(v):
    if v is None:
        return []
    items = v if isinstance(v, list) else [v]
    return [str(i).replace("mailto:", "").replace("MAILTO:", "") for i in items]


def find_event(cals, code, start, end):
    best, best_overlap = None, 0.0
    for _key, cal in cals:
        for ev in recurring_ical_events.of(cal).between(start - timedelta(hours=12), end + timedelta(hours=12)):
            link = str(ev.get("X-GOOGLE-CONFERENCE", "")) + " " + str(ev.get("DESCRIPTION", "")) + " " + str(ev.get("LOCATION", ""))
            if code not in link:
                continue
            es, ee = ev.get("DTSTART").dt, ev.get("DTEND").dt
            if not isinstance(es, datetime):
                continue
            es, ee = es.astimezone(), ee.astimezone()
            # a call often starts early or runs late: allow 30 min either side
            overlap = (min(end, ee + timedelta(minutes=30)) - max(start, es - timedelta(minutes=30))).total_seconds()
            if overlap > best_overlap:
                best, best_overlap = ev, overlap
    return best


def main():
    cals = load_calendars()
    if not cals:
        sys.exit("no GCAL_ICS_* calendars in the environment")
    for f in sorted(FOLDER.glob("*.webm")):
        m = NAME_RE.match(f.name)
        if not m:
            continue
        day, hhmm, code, audio = m.group(1), m.group(2), m.group(3), m.group(4) or ""
        start = datetime.strptime(f"{day} {hhmm}", "%Y-%m-%d %H%M").astimezone()
        end = start + timedelta(seconds=duration_s(f))
        ev = find_event(cals, code, start, end)
        if not ev:
            print(f"no event   {f.name}")
            continue
        title = str(ev.get("SUMMARY", "")).strip() or "Call"
        new = f.with_name(f"{day}-{hhmm}-{slug(title)}{audio}.webm")
        meta = {
            "title": title,
            "meet_code": code,
            "meetingCode": code,
            "event_start": ev.get("DTSTART").dt.isoformat(),
            "event_end": ev.get("DTEND").dt.isoformat(),
            "organizer": (emails(ev.get("ORGANIZER")) or [None])[0],
            "attendees": emails(ev.get("ATTENDEE")),
            "recording": new.name,
        }
        print(f"{f.name}  ->  {new.name}")
        if DRY:
            continue
        if new.exists():
            new = new.with_name(new.stem + f"-{code}" + new.suffix)
        # Sidecars of this recording: `<stem>.names.json` (first extension version) and
        # `<stem>.json`. Both are read and both are removed, so none is left orphaned under
        # the old name.
        old_metas = [p for p in (f.with_name(f.stem + ".names.json"), f.with_suffix(".json")) if p.exists()]
        page = {}
        for p in old_metas:
            try:
                page.update(json.loads(p.read_text(encoding="utf-8")))
            except ValueError:
                pass
        f.rename(new)
        # keep what the extension saw on the page (participants, turns, startedAt, health), add the calendar
        attendees = meta.pop("attendees")
        merged = {**page, **meta, "page_title": page.get("title"), "calendar_attendees": attendees}
        merged.pop("attendees", None)
        merged["file"] = new.name
        new_meta = new.with_suffix(".json")
        new_meta.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
        for p in old_metas:
            if p != new_meta:
                p.unlink()


if __name__ == "__main__":
    main()
