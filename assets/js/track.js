/* Virtueasy conversion tracking.
   The Meta Pixel base code + PageView is inline in <head> on every page.
   This file adds the conversion events on top of it: ViewContent on the
   product pages, InitiateCheckout on the Stripe buttons, Lead on a
   completed MailerLite signup. Purchase is fired inline on the three
   unlock.html pages, because only those know the payment was verified. */
(function () {
  "use strict";

  /* ---- First-party visitor id for advanced matching ------------------- */
  /* Automatic advanced matching only sees what a visitor types into a form,
     and almost nobody does, so nearly every event reached Meta carrying just
     a cookie, an IP and a user agent. That is what holds event match quality
     at 6.1. A stable first-party id gives every event a durable key to match
     on. It is random and derived from nothing personal. */
  var PIXEL_ID = "1552355892525925";

  function visitorId() {
    var KEY = "ve-visitor-id";
    try {
      var v = localStorage.getItem(KEY);
      if (!v) {
        v = (window.crypto && window.crypto.randomUUID)
          ? window.crypto.randomUUID()
          : "ve-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(KEY, v);
      }
      return v;
    } catch (e) { return null; }   // private mode, blocked storage
  }

  var VISITOR_ID = visitorId();
  if (VISITOR_ID && typeof window.fbq === "function") {
    // Re-init with the same pixel id is how Meta takes advanced matching data.
    // It does not fire a second PageView; only fbq("track", ...) does that.
    window.fbq("init", PIXEL_ID, { external_id: VISITOR_ID });
  }

  var PRODUCTS = {
    starterkit:     { name: "VA Starter Kit",           value: 9 },
    onboarding:     { name: "VA Client Onboarding Kit", value: 5  },
    "pricing-tool": { name: "Pricing Tool Lifetime",    value: 3  },
    gethired:       { name: "VA Get Hired Kit",         value: 5  },
    audit:          { name: "VA First-Win Client Audit", value: 3  }
  };

  // Full Stripe payment link id -> product key. These are the WHOLE ids on
  // purpose: a trailing-chunk key survives a link swap silently and the event
  // then fires with no product and no value. Keep them full so any
  // find-and-replace over the repo updates this map too.
  var CHECKOUT_LINKS = {
    "aFafZhbaG2s0drBc2OdAk05": "starterkit",
    "14AaEXemS3w4afpgj4dAk09": "onboarding",
    "9B614na6C1nW2MX3widAk08": "pricing-tool",
    "7sYdR9diO8Qoafpc2OdAk06": "gethired",
    "8x2bJ14Mi5Eccnx4AmdAk07": "audit"
  };

  // Page path (prefix match) -> product key, for ViewContent.
  var PRODUCT_PAGES = [
    ["/starterkit/preview", "starterkit"],
    ["/starterkit/index",   "starterkit"],
    ["/starterkit/",        "starterkit"],
    ["/onboarding-kit/index", "onboarding"],
    ["/onboarding-kit/",      "onboarding"],
    ["/get-hired-kit/index",  "gethired"],
    ["/get-hired-kit/",       "gethired"],
    ["/client-audit/",        "audit"],
    ["/pricing-tool/pay",   "pricing-tool"],
    ["/pricing-tool/index", "pricing-tool"],
    ["/pricing-tool/",      "pricing-tool"],
    ["/pricing-tool",  "pricing-tool"]
  ];

  // Free lead magnets that live under a product path. They are a Lead, not a
  // paid product view, so they must not be counted as ViewContent.
  var NOT_A_PRODUCT_VIEW = /\/(get-access|dashboard|login|unlock|app|ok-2026-access|ghk-2026-access)(\.html)?$/;

  // Clarity mirror of the pixel events, so sessions can be filtered by the
  // same funnel moments. Purchase and tool_use fire from their own pages.
  var CLARITY_EVENTS = { InitiateCheckout: "checkout_start", Lead: "email_signup" };

  function track(event, product, extra) {
    if (CLARITY_EVENTS[event] && typeof window.clarity === "function") {
      try { window.clarity("event", CLARITY_EVENTS[event]); } catch (e) {}
    }
    if (typeof window.fbq !== "function") return;
    var p = PRODUCTS[product];
    var data = p
      ? { content_name: p.name, content_ids: [product], content_type: "product",
          value: p.value, currency: "USD" }
      : {};
    if (extra) for (var k in extra) data[k] = extra[k];
    window.fbq("track", event, data);
  }

  // True when this document is inside an iframe. /starterkit/ embeds
  // preview.html, which carries its own pixel, so an unguarded page-load
  // event fires twice on one visit and Meta cannot dedupe them.
  function framed() {
    try { return window.top !== window.self; } catch (e) { return true; }
  }

  /* ---- ViewContent -------------------------------------------------- */
  function viewContent() {
    if (framed()) return;
    var path = window.location.pathname;
    // Gated pages are not product views - the buyer is already past them.
    if (NOT_A_PRODUCT_VIEW.test(path)) return;
    for (var i = 0; i < PRODUCT_PAGES.length; i++) {
      if (path.indexOf(PRODUCT_PAGES[i][0]) === 0) {
        track("ViewContent", PRODUCT_PAGES[i][1]);
        return;
      }
    }
  }

  /* ---- InitiateCheckout --------------------------------------------- */
  function watchCheckoutLinks() {
    document.addEventListener("click", function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href*="buy.stripe.com"]') : null;
      if (!a) return;
      var href = a.getAttribute("href") || "";
      for (var suffix in CHECKOUT_LINKS) {
        if (href.indexOf(suffix) !== -1) {
          track("InitiateCheckout", CHECKOUT_LINKS[suffix], { num_items: 1 });
          return;
        }
      }
      track("InitiateCheckout", null, { currency: "USD" });
    }, true);
  }

  /* ---- Lead (MailerLite signup) -------------------------------------- */
  /* webforms.min.js rebuilds the embed after we run, so the .ml-form-successBody
     node present at DOMContentLoaded is thrown away and replaced. Binding an
     observer to those original nodes silently watched detached elements and no
     Lead ever fired. Watch the document instead and re-query every time. */
  function watchMailerLite() {
    if (framed()) return;
    // Only three pages carry a MailerLite embed. Everywhere else (36 blog posts,
    // /starterkit/, /resources/, the job board) this observer would watch the
    // whole document for the lifetime of the session and find nothing, running a
    // full-document querySelectorAll on every class/style mutation.
    if (!document.querySelector(".ml-form-embedContainer, .ml-block-form, .ml-form-successBody")) return;
    var fired = false;

    function check() {
      if (fired) return true;
      var panels = document.querySelectorAll(".ml-form-successBody");
      for (var i = 0; i < panels.length; i++) {
        // offsetParent is null while MailerLite keeps the panel display:none.
        if (panels[i].offsetParent !== null) {
          fired = true;
          observer.disconnect();
          clearInterval(poll);
          track("Lead", null, {
            content_name: "Email signup",
            content_category: window.location.pathname
          });
          return true;
        }
      }
      return false;
    }

    var observer = new MutationObserver(check);
    observer.observe(document.documentElement, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ["style", "class"]
    });

    // Backstop: MailerLite can swap the panel in a way that produces no
    // mutation we are watching. Give up after two minutes on the page.
    var poll = setInterval(check, 1000);
    setTimeout(function () {
      clearInterval(poll);
      observer.disconnect();
    }, 120000);

    check();
  }

  function init() {
    viewContent();
    watchCheckoutLinks();
    watchMailerLite();
  }

  // Time-boxed promos live in their own file so this one stays about tracking. promo.js
  // checks its own end date and does nothing once the window has closed.
  try {
    var promo = document.createElement("script");
    promo.src = "/assets/js/promo.js";
    promo.defer = true;
    document.head.appendChild(promo);
  } catch (e) {}

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
