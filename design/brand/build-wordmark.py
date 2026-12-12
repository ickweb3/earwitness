"""Generate Meet Recorder's hand-lettered vector marks. Uses only Python's standard library."""
from pathlib import Path

OUT = Path(__file__).parent
ICON = (OUT.parent / "icon" / "icon.svg").read_text().split(">", 1)[1].split("</svg>")[0]
# Centre lines on a 20-unit cap height, with optical advances.
letters = {
    "M": (24, "M0 20V0L9.5 13 19 0V20"),
    "e": (18, "M0 13H13C13 3 0 3 0 13C0 20 7 22 12 18"),
    "t": (13, "M4 1V16Q4 21 10 20M0 6H9"),
    "R": (20, "M0 20V0H8C17 0 17 12 8 12H0M8 12L15 20"),
    "c": (17, "M12 8C8 3 0 6 0 13S8 23 12 18"),
    "o": (19, "M0 13A7 7 0 1 0 14 13A7 7 0 1 0 0 13"),
    "r": (13, "M0 6V20M0 13Q1 6 8 6"),
    "d": (19, "M14 -1V20M14 13A7 7 0 1 0 0 13A7 7 0 1 0 14 13"),
}

for theme, ink, accent in [("light", "#172923", "#006457"), ("dark", "#f2f8f4", "#78e2c4")]:
    for kind in ("lockup", "wordmark"):
        x = 44 if kind == "lockup" else 3
        paths = []
        if kind == "lockup":
            paths.append(f'<g transform="scale(2)">{ICON}</g>')
        for word, color in [("Meet", accent), ("Recorder", ink)]:
            for char in word:
                advance, path = letters[char]
                paths.append(f'<path transform="translate({x} 6)" stroke="{color}" d="{path}"/>')
                x += advance
            x += 7
        svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {x - 9} 32" role="img" aria-label="Meet Recorder">
<title>Meet Recorder</title>
<g fill="none" stroke-width="3.7" stroke-linecap="round" stroke-linejoin="round">
{chr(10).join(paths)}
</g>
</svg>
'''
        (OUT / f"{kind}-{theme}.svg").write_text(svg)
