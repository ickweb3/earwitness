"""Generate Earwitness's hand-lettered vector marks. Uses only Python's standard library."""
from pathlib import Path

OUT = Path(__file__).parent
ICON = (OUT.parent / "icon" / "icon.svg").read_text().split(">", 1)[1].split("</svg>")[0]
# Centre lines on a 20-unit cap height, with optical advances.
letters = {
    "E": (19, "M13 0H0V20H13M0 10H10"),
    "a": (19, "M14 6V20M14 13A7 7 0 1 0 0 13A7 7 0 1 0 14 13"),
    "r": (13, "M0 6V20M0 13Q1 6 8 6"),
    "w": (23, "M0 6L4.5 20 9 9 13.5 20 18 6"),
    "i": (6, "M0 6V20M0 -0.3V0.3"),
    "t": (13, "M4 1V16Q4 21 10 20M0 6H9"),
    "n": (17, "M0 6V20M0 13Q1 6 7 6Q12 6 12 12V20"),
    "e": (18, "M0 13H13C13 3 0 3 0 13C0 20 7 22 12 18"),
    "s": (16, "M11 9C8 5 0 5.5 0 9.5S11 12.5 11 16.5 3 21 0 17"),
}

for theme, ink, accent in [("light", "#172923", "#006457"), ("dark", "#f2f8f4", "#78e2c4")]:
    for kind in ("lockup", "wordmark"):
        x = 44 if kind == "lockup" else 3
        paths = []
        if kind == "lockup":
            paths.append(f'<g transform="scale(2)">{ICON}</g>')
        for word, color in [("Ear", accent), ("witness", ink)]:
            for char in word:
                advance, path = letters[char]
                paths.append(f'<path transform="translate({x} 6)" stroke="{color}" d="{path}"/>')
                x += advance
        x += 7
        svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {x - 9} 32" role="img" aria-label="Earwitness">
<title>Earwitness</title>
<g fill="none" stroke-width="3.7" stroke-linecap="round" stroke-linejoin="round">
{chr(10).join(paths)}
</g>
</svg>
'''
        (OUT / f"{kind}-{theme}.svg").write_text(svg)
