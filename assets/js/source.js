/* Where did this buyer come from? (Morgan's yes, 2026-12-12.)
 *
 * Adds client_reference_id=<source>_<page> to a Stripe Payment Link when it is clicked, for example
 * start-ab-a_kit. Stripe keeps it on the checkout session and scripts/virtueasy-daily.mjs reads it.
 * The source is set on the first page of the visit and kept for that visit only (sessionStorage).
 * A link that already carries an id (a job on /apply, a share code on the kit page) is left alone.
 * Loaded by promo.js on every page. It changes no price, no link and no unlock page. */
(function () {
  "use strict";
  if (window.__veSourceLoaded) return;
  window.__veSourceLoaded = true;

  var KEY = "ve-src"; // shared with /apply, which reads the same key

  function clean(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  }

  function fromReferrer() {
    var host = "";
    try { host = new URL(document.referrer).hostname; } catch (e) { return "direct"; }
    if (host === location.hostname) return "site";
    var known = [["facebook", /(^|\.)(facebook|fb)\.com$/], ["instagram", /(^|\.)instagram\.com$/],
      ["tiktok", /(^|\.)tiktok\.com$/], ["youtube", /(^|\.)(youtube\.com|youtu\.be)$/],
      ["pinterest", /(^|\.)pinterest\./], ["threads", /(^|\.)threads\.(com|net)$/],
      ["google", /(^|\.)google\./], ["bing", /(^|\.)bing\.com$/],
      ["ai", /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com)$/]];
    for (var i = known.length - 1; i >= 0; i--) if (known[i][1].test(host)) return known[i][0];
    return clean(host) || "other";
  }

  function source() {
    var saved = "";
    try { saved = sessionStorage.getItem(KEY) || ""; } catch (e) {}
    if (saved) return saved.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
    var src = "";
    try {
      var q = new URLSearchParams(location.search);
      src = clean(q.get("src")) || clean([q.get("utm_campaign"), q.get("utm_content")].filter(Boolean).join("-"));
    } catch (e) {}
    src = src || fromReferrer();
    try { sessionStorage.setItem(KEY, src); } catch (e) {}
    return src;
  }

  function page() {
    var p = location.pathname;
    if (p.indexOf("/get-hired-kit") === 0) return "kit";
    if (p.indexOf("/starterkit") === 0) return "starterkit";
    if (p.indexOf("/client-audit") === 0) return "audit";
    if (p.indexOf("/pricing-tool") === 0) return "pricing";
    if (p.indexOf("/start") === 0) return "start";
    if (p.indexOf("/blog") === 0) return "blog";
    if (p.indexOf("/preview") === 0) return "preview";
    return "other";
  }

  var src = source();

  function tag(event) {
    var a = event.target && event.target.closest ? event.target.closest('a[href^="https://buy.stripe.com/"]') : null;
    if (!a) return;
    /* A page may ship its $9 link with a placeholder id, nojs_<page> (Dec 24). Anything that loads the
     * link without running this script (a crawler, a link preview) keeps the placeholder; a real
     * visitor gets it swapped for their source here. */
    if (/[?&]client_reference_id=nojs_/.test(a.href)) a.href = a.href.replace(/[?&]client_reference_id=nojs_[A-Za-z0-9_-]*/, "");
    if (/[?&]client_reference_id=/.test(a.href)) return;
    a.href += (a.href.indexOf("?") < 0 ? "?" : "&") + "client_reference_id=" + src + "_" + page();
  }
  document.addEventListener("click", tag, true);
  document.addEventListener("auxclick", tag, true);

  /* Also tag every buy link already on the page (Dec 23): a long-press, "open in browser" or copied
   * link never fires a click, and 5 Starter Kit checkouts since Dec 21 arrived with no source. */
  function tagAll() {
    var links = document.querySelectorAll('a[href^="https://buy.stripe.com/"]');
    for (var i = 0; i < links.length; i++) tag({ target: links[i] });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tagAll);
  else tagAll();
  window.addEventListener("load", tagAll);
})();
