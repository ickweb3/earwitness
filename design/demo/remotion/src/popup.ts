// The popup in every scene is the extension's own markup (the generated
// gallery design/popup/states.html) styled by its own stylesheet
// (design/popup/popup.css). The scenes only fill in sample values (timer,
// file name) and add the frame shadow listed at the bottom of this file.
import popupCss from "../../../popup/popup.css?raw";
import statesHtml from "../../../popup/states.html?raw";

export type Theme = "light" | "dark";

/** One popup of the gallery as an HTML string. */
export function popupHtml(id: string, theme: Theme): string {
  const section = statesHtml.match(
    new RegExp(
      `<section class="pv-row" id="${id}"[\\s\\S]*?</section>\\s*(?=<section class="pv-row"|</body>)`,
    ),
  );
  if (!section) throw new Error(`popup state not found: ${id}`);
  const popup = section[0].match(
    new RegExp(
      `<div class="mr-popup mr-frame" data-theme="${theme}">[\\s\\S]*?</footer>\\s*</div>`,
    ),
  );
  if (!popup) throw new Error(`popup theme not found: ${id}/${theme}`);
  return popup[0];
}

/** Sets the text of the element with this id (ids in the gallery carry a state suffix). */
export function setText(html: string, idPrefix: string, text: string): string {
  const out = html.replace(
    new RegExp(`(id="${idPrefix}[^"]*"[^>]*>)[^<]*`),
    `$1${text}`,
  );
  if (out === html && !html.includes(`>${text}<`))
    throw new Error(`element not found: ${idPrefix}`);
  return out;
}

// CSS animations do not render frame by frame, so they are switched off; an
// automatic recording posts nothing in the chat, so that block is not shown.
export const popupStyles = `${popupCss}
.mr-popup *, .mr-popup *::before, .mr-popup *::after { animation: none !important; transition: none !important; }
.mr-popup, .mr-popup .mr-chip { color: var(--md-on-surface); }
.mr-popup [data-notice] { display: none !important; }
.mr-frame { border-radius: 12px; overflow: hidden; box-shadow: 0 22px 60px rgb(0 0 0 / .5), 0 0 0 1px rgb(255 255 255 / .1); }
`;

/** Sets an attribute on the element with this id prefix (for input values). */
export function setAttr(
  html: string,
  idPrefix: string,
  attr: string,
  value: string,
): string {
  const tag = html.match(new RegExp(`<[^<>]*id="${idPrefix}[^"]*"[^<>]*>`));
  if (!tag) throw new Error(`element not found: ${idPrefix}`);
  const existing = new RegExp(`\\s${attr}="[^"]*"`);
  const next = existing.test(tag[0])
    ? tag[0].replace(existing, ` ${attr}="${value}"`)
    : tag[0].replace(/\s*\/?>$/, ` ${attr}="${value}">`);
  return html.replace(tag[0], next);
}
