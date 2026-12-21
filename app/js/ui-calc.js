/* VaultBook 1.83 — arithmetic in amount fields.
 *
 * Type a sum in any amount, quantity or rate field — 1250/12, 89.99*3+12.50, (100+20)*2, 200+10%, 100*8% — and
 * VaultBook puts the result in the field when you press Enter, Tab or =, leave the field, or save. While you type,
 * a small tip under the field shows the result so far. A plain amount ("1,250.00", "-50", "(125.00)") is never
 * changed here. The sum itself is worked out by U.calc (util.js; no eval). Nothing is saved differently: the form
 * receives the number exactly as if it had been typed.
 */
(function () {
  'use strict';
  const U = OB.util, UI = OB.ui;

  const SEL = 'input.money, input.qty, input[inputmode="decimal"], input[data-f="amount"], input[data-f="debit"], input[data-f="credit"], input[data-f="rate"], input[data-f="qty"]';
  const isField = (t) => !!(t && t.matches && t.matches(SEL) && (t.type === 'text' || t.type === '' || t.type === 'search' || !t.getAttribute('type')) && !t.readOnly && !t.disabled);
  // quantities keep up to 4 decimals; everything else is money (2 decimals)
  const decimalsOf = (t) => (t.matches('input.qty, input[data-f="qty"]') ? 4 : 2);

  let tip = null;
  function ensureTip() {
    if (tip && tip.isConnected) return tip;
    tip = document.createElement('div');
    tip.className = 'calc-tip'; tip.setAttribute('role', 'status'); tip.setAttribute('aria-live', 'polite'); tip.hidden = true;
    tip.dataset.testid = 'calc-tip';
    document.body.appendChild(tip);
    return tip;
  }
  function hideTip() { if (tip) tip.hidden = true; }
  function showTip(t) {
    const out = U.calcText(t.value, decimalsOf(t));
    if (!out) { hideTip(); return; }
    const el = ensureTip(), r = t.getBoundingClientRect();
    el.textContent = '= ' + (decimalsOf(t) === 2 ? U.fmt(U.toCents(out)) : out);
    el.hidden = false;
    el.style.left = Math.max(4, Math.round(r.left)) + 'px';
    el.style.top = Math.round(r.bottom + 2) + 'px';
    el.style.minWidth = Math.round(r.width) + 'px';
  }

  /** Put the result of a typed sum into the field. Returns true when the field changed. */
  function settle(t, quiet) {
    if (!isField(t)) return false;
    const raw = t.value;
    if (!/[+\-*\/%x×÷()]/i.test(raw.replace(/^\s*-|-\s*$/g, ''))) return false;   // nothing to work out
    const out = U.calcText(raw, decimalsOf(t));
    if (!out) {
      try { U.toCents(raw); return false; } catch (e) { /* a sum that cannot be worked out */ }
      if (!quiet) { t.classList.add('invalid'); t.title = 'Cannot work out ' + raw; }
      return false;
    }
    t.value = out; t.classList.remove('invalid'); if (/^Cannot work out/.test(t.title)) t.title = '';
    hideTip();
    t.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  UI.calcSettle = settle;

  /* 1.84: amounts read with thousands commas everywhere. When you leave a money box, a plain amount you typed
   * ("11500", "1234.5") is shown the way VaultBook shows every amount: "11,500.00", "1,234.50". The value does not
   * change (every reader goes through U.toCents, which ignores commas). Quantities, percentages and share boxes are
   * not money and are left alone; so is anything that is not a plain amount. */
  const MONEY = 'input.money, input.pr-amt, input[data-f="amount"], input[data-f="debit"], input[data-f="credit"], input[data-f="rate"], input[data-amount]';
  const NOT_MONEY = 'input.qty, input[data-f="qty"], input[data-s="val"]';
  function withCommas(t) {
    if (!isField(t) || !t.matches(MONEY) || t.matches(NOT_MONEY)) return false;
    const raw = t.value.trim();
    if (!raw || /[a-z]/i.test(raw)) return false;
    let c; try { c = U.toCents(raw); } catch (e) { return false; }
    const out = U.fmtInput(c);
    if (out === t.value) return false;
    t.value = out;
    return true;
  }
  UI.amountCommas = withCommas;

  // Capture on window: runs before the page's own keydown / change / submit handlers (Ctrl+S save, Enter next field).
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!isField(t)) return;
    if (e.key === '=' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (U.calc(t.value) !== null) { e.preventDefault(); settle(t); }
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'F2' || /^F\d+$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) settle(t, e.key !== 'Enter' && e.key !== 'Tab');
    if (e.key === 'Escape') hideTip();
  }, true);
  window.addEventListener('change', (e) => { settle(e.target); }, true);
  window.addEventListener('focusout', (e) => { if (isField(e.target)) { settle(e.target); withCommas(e.target); hideTip(); } }, true);
  window.addEventListener('input', (e) => { const t = e.target; if (isField(t)) { t.classList.remove('invalid'); showTip(t); } }, true);
  window.addEventListener('submit', (e) => {
    const f = e.target;
    if (f && f.querySelectorAll) f.querySelectorAll(SEL).forEach((x) => settle(x));
  }, true);
  window.addEventListener('scroll', hideTip, true);
})();
