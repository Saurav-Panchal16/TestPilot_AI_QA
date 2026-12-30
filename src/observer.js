/**
 * Turns the live page into a compact text snapshot the LLM can reason about.
 * Every visible interactive element gets a numeric id (data-qa-id) the model refers to,
 * plus a stable selector we record so the run can be exported as a plain Playwright test.
 */
export async function snapshotPage(page, { maxElements = 150, maxText = 3000, retries = 3 } = {}) {
  // A click or Enter can start a navigation that only lands after waitForSettle() has
  // returned; page.evaluate() then dies with "Execution context was destroyed". That is a
  // race in the harness, not a product bug, so retry against the new document instead of
  // letting it discard the whole test run.
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await snapshotOnce(page, { maxElements, maxText });
    } catch (err) {
      lastErr = err;
      if (!isNavigationRace(err)) throw err;
      await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(250 * attempt);
    }
  }
  throw lastErr;
}

/** Transient Playwright errors raised when the document swaps mid-evaluate. */
export function isNavigationRace(err) {
  return /Execution context was destroyed|navigating and changing the content|frame was detached|Cannot find context/i
    .test(String(err?.message ?? ''));
}

async function snapshotOnce(page, { maxElements, maxText }) {
  const data = await page.evaluate(({ maxElements, maxText }) => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
    };
    const clean = (s, n = 80) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);
    const cssEscape = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : v);

    const stableSelector = (el) => {
      const dt = el.getAttribute('data-test') || el.getAttribute('data-testid');
      if (dt) return `[${el.hasAttribute('data-test') ? 'data-test' : 'data-testid'}="${dt}"]`;
      if (el.id && document.querySelectorAll(`#${cssEscape(el.id)}`).length === 1) return `#${cssEscape(el.id)}`;
      const name = el.getAttribute('name');
      if (name && document.querySelectorAll(`[name="${name}"]`).length === 1) return `[name="${name}"]`;
      const text = clean(el.innerText, 40);
      if (text) return `${el.tagName.toLowerCase()}:has-text("${text.replace(/"/g, '\\"')}")`;
      return null;
    };

    document.querySelectorAll('[data-qa-id]').forEach((e) => e.removeAttribute('data-qa-id'));

    const query = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[onclick],[data-test],[data-testid]';
    const elements = [];
    let n = 0;
    for (const el of document.querySelectorAll(query)) {
      if (elements.length >= maxElements) break;
      if (!visible(el)) continue;
      // Skip big data-test containers whose children are already listed.
      const tag = el.tagName.toLowerCase();
      const interactive = /^(a|button|input|select|textarea)$/.test(tag) || el.getAttribute('role') || el.hasAttribute('onclick');
      if (!interactive && el.children.length > 2) continue;

      const id = String(++n);
      el.setAttribute('data-qa-id', id);
      const type = el.getAttribute('type') || undefined;
      const isPassword = type === 'password';
      elements.push({
        id,
        tag,
        type,
        text: clean(el.innerText),
        value: el.value !== undefined && el.value !== '' ? (isPassword ? '••••' : clean(el.value, 40)) : undefined,
        placeholder: el.getAttribute('placeholder') || undefined,
        ariaLabel: el.getAttribute('aria-label') || undefined,
        name: el.getAttribute('name') || undefined,
        dataTest: el.getAttribute('data-test') || el.getAttribute('data-testid') || undefined,
        href: tag === 'a' ? el.getAttribute('href') : undefined,
        disabled: el.disabled || el.getAttribute('aria-disabled') === 'true' || undefined,
        checked: el.checked || undefined,
        options: tag === 'select' ? [...el.options].map((o) => o.text).slice(0, 15) : undefined,
        selector: stableSelector(el),
      });
    }

    return {
      url: location.href,
      title: document.title,
      text: clean(document.body?.innerText || '', maxText),
      elements,
    };
  }, { maxElements, maxText });

  return data;
}

/** One line per element, e.g.  [7] button "Add to cart" data-test=add-to-cart-sauce-labs-backpack */
export function formatSnapshot(snap) {
  const lines = snap.elements.map((e) => {
    const parts = [`[${e.id}] ${e.tag}${e.type ? `[type=${e.type}]` : ''}`];
    if (e.text) parts.push(`"${e.text}"`);
    if (e.value) parts.push(`value="${e.value}"`);
    if (e.placeholder) parts.push(`placeholder="${e.placeholder}"`);
    if (e.ariaLabel) parts.push(`aria-label="${e.ariaLabel}"`);
    if (e.dataTest) parts.push(`data-test=${e.dataTest}`);
    if (e.href) parts.push(`href=${e.href}`);
    if (e.options) parts.push(`options=${JSON.stringify(e.options)}`);
    if (e.disabled) parts.push('(disabled)');
    if (e.checked) parts.push('(checked)');
    return parts.join(' ');
  });
  return `URL: ${snap.url}\nTITLE: ${snap.title}\n\nINTERACTIVE ELEMENTS:\n${lines.join('\n') || '(none)'}\n\nVISIBLE TEXT:\n${snap.text}`;
}
