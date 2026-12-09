/* Vondera Starter — theme behaviour. Plain JS, no dependencies; every feature works from data-* hooks. */
(() => {
  "use strict";
  document.documentElement.classList.add("js");
  const theme = window.vdTheme || { routes: {}, strings: {} };
  const routes = theme.routes;
  const strings = theme.strings;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';

  /* ---------- Drawers and the search panel ---------- */
  let lastTrigger = null;
  function openPanel(panel, trigger) {
    if (!panel) return;
    lastTrigger = trigger || document.activeElement;
    panel.classList.add("is-open");
    panel.removeAttribute("aria-hidden");
    document.body.classList.add("has-drawer");
    const first = $("[data-autofocus]", panel) || $(FOCUSABLE, panel);
    if (first) setTimeout(() => first.focus(), 50);
  }
  function closePanel(panel) {
    if (!panel || !panel.classList.contains("is-open")) return;
    panel.classList.remove("is-open");
    panel.setAttribute("aria-hidden", "true");
    if (!$(".drawer.is-open, .search-modal.is-open")) document.body.classList.remove("has-drawer");
    if (lastTrigger && lastTrigger.focus) lastTrigger.focus();
  }
  document.addEventListener("click", (e) => {
    const open = e.target.closest("[data-open]");
    if (open) {
      const panel = document.getElementById(open.getAttribute("data-open"));
      if (panel) {
        e.preventDefault();
        openPanel(panel, open);
        if (panel.id === "CartDrawer") refreshCartDrawer();
      }
      return;
    }
    const close = e.target.closest("[data-close]");
    if (close) closePanel(close.closest(".drawer, .search-modal"));
  });
  document.addEventListener("keydown", (e) => {
    const panel = $(".drawer.is-open, .search-modal.is-open");
    if (!panel) return;
    if (e.key === "Escape") closePanel(panel);
    if (e.key === "Tab") {
      const items = $$(FOCUSABLE, panel).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* ---------- Predictive search ---------- */
  $$("[data-predictive-search]").forEach((form) => {
    const input = $("input[name=q]", form);
    const results = $("[data-predictive-results]", form.parentElement) || $("[data-predictive-results]");
    if (!input || !results) return;
    let timer = 0;
    let controller = null;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { results.innerHTML = ""; return; }
      timer = setTimeout(async () => {
        if (controller) controller.abort();
        controller = new AbortController();
        try {
          const url = `${routes.predictive}.json?q=${encodeURIComponent(q)}&resources[limit]=6&resources[type]=product`;
          const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
          const data = await res.json();
          const products = (data && data.resources && data.resources.results && data.resources.results.products) || [];
          results.innerHTML = "";
          if (!products.length) {
            const p = document.createElement("p");
            p.className = "muted";
            p.textContent = strings.noResults || "";
            results.appendChild(p);
            return;
          }
          for (const item of products) {
            const a = document.createElement("a");
            a.href = item.url;
            if (item.image) {
              const img = document.createElement("img");
              img.src = String(item.image).split("#")[0];
              img.alt = "";
              img.loading = "lazy";
              a.appendChild(img);
            }
            const span = document.createElement("span");
            span.textContent = item.title;
            a.appendChild(span);
            results.appendChild(a);
          }
        } catch (err) {
          if (err.name !== "AbortError") results.innerHTML = "";
        }
      }, 250);
    });
  });

  /* ---------- Cart ---------- */
  function setCartCount(count) {
    $$("[data-cart-count]").forEach((el) => {
      el.textContent = count > 99 ? "99+" : String(count);
      el.hidden = !count;
    });
  }
  async function loadCartCount() {
    try {
      const res = await fetch(`${routes.cart}.js`, { headers: { Accept: "application/json" } });
      const cart = await res.json();
      setCartCount(cart.item_count || 0);
    } catch (_) { /* the count is a hint, never block the page */ }
  }
  async function refreshCartDrawer() {
    const drawer = document.getElementById("CartDrawer");
    if (!drawer) return;
    try {
      const res = await fetch(`${routes.cart}?section_id=cart-drawer`, { headers: { Accept: "text/html" } });
      if (!res.ok) return;
      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const fresh = $("[data-cart-drawer-content]", doc);
      const current = $("[data-cart-drawer-content]", drawer);
      if (fresh && current) current.replaceWith(fresh);
      const count = fresh && fresh.getAttribute("data-item-count");
      if (count != null) setCartCount(Number(count));
    } catch (_) { /* keep the old contents */ }
  }
  async function changeLine(key, quantity) {
    const res = await fetch(`${routes.cartChange}.js`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ id: key, quantity }),
    });
    if (!res.ok) throw new Error("change failed");
  }
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-line-change]");
    if (!btn || !btn.closest("#CartDrawer")) return;
    e.preventDefault();
    btn.classList.add("is-loading");
    try {
      await changeLine(btn.getAttribute("data-key"), Number(btn.getAttribute("data-quantity")));
      await refreshCartDrawer();
    } catch (_) {
      btn.classList.remove("is-loading");
    }
  });

  /* Product forms: add with Ajax when the cart is a drawer, else a normal post.
     "Buy it now" (name=checkout) adds with Ajax too, then goes to checkout. */
  document.addEventListener("submit", async (e) => {
    const form = e.target.closest("[data-product-form] form, form[data-product-form]");
    if (!form) return;
    const submitter = e.submitter || $("[type=submit]", form);
    const buyNow = submitter && submitter.name === "checkout";
    if (!buyNow && theme.cartType !== "drawer") return;
    e.preventDefault();
    const message = $("[data-form-message]", form.closest("[data-product-form]") || form);
    if (message) { message.textContent = ""; message.hidden = true; }
    if (submitter) submitter.classList.add("is-loading");
    try {
      const body = new FormData(form);
      const res = await fetch(`${routes.cartAdd}.js`, { method: "POST", body, headers: { Accept: "application/json" } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status >= 400) throw new Error(data.description || data.message || strings.error);
      if (buyNow) {
        window.location.href = "/checkout";
        return;
      }
      await refreshCartDrawer();
      openPanel(document.getElementById("CartDrawer"), submitter);
    } catch (err) {
      if (message) { message.textContent = err.message || strings.error; message.hidden = false; }
    } finally {
      if (submitter) submitter.classList.remove("is-loading");
    }
  });

  /* Order note: saved while the shopper types (the cart forms send it too). */
  let noteTimer;
  document.addEventListener("input", (e) => {
    const note = e.target.closest("[data-cart-note]");
    if (!note) return;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      fetch(`${routes.cart}/update.js`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ note: note.value }),
      }).catch(() => {});
    }, 400);
  });

  /* Cart page: quantity changes submit the update form. */
  $$("[data-cart-form]").forEach((form) => {
    form.addEventListener("change", (e) => {
      if (e.target.matches("input[name^='updates']")) form.requestSubmit ? form.requestSubmit() : form.submit();
    });
  });

  /* ---------- Quantity steppers ---------- */
  document.addEventListener("click", (e) => {
    const step = e.target.closest("[data-qty-step]");
    if (!step) return;
    const input = $("input", step.closest(".quantity"));
    if (!input) return;
    const min = Number(input.min || 1);
    const max = input.max ? Number(input.max) : Infinity;
    const next = Math.min(max, Math.max(min, (Number(input.value) || min) + Number(step.getAttribute("data-qty-step"))));
    if (next !== Number(input.value)) {
      input.value = next;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });

  /* ---------- Variant picker ---------- */
  $$("[data-variant-picker]").forEach((picker) => {
    const root = picker.closest("[data-product]");
    const json = $("script[data-variants]", root);
    if (!root || !json) return;
    let variants = [];
    try { variants = JSON.parse(json.textContent); } catch (_) { return; }
    const idInput = $("input[name=id]", root);
    const price = $("[data-price]", root);
    const stock = $("[data-stock]", root);
    const addButton = $("[data-add-button]", root);
    const buyButton = $("[data-buy-button], .shopify-payment-button", root);
    const fieldsets = $$("fieldset[data-option-index]", picker);

    const selected = () => fieldsets.map((fs) => {
      const checked = $("input:checked", fs);
      const select = $("select", fs);
      return checked ? checked.value : select ? select.value : null;
    });
    function markAvailability(current) {
      fieldsets.forEach((fs, i) => {
        $$("input", fs).forEach((input) => {
          const options = current.slice();
          options[i] = input.value;
          const match = variants.find((v) => v.options.every((o, j) => o === options[j]));
          input.classList.toggle("is-unavailable", !match || !match.available);
        });
      });
    }
    function update() {
      const current = selected();
      const variant = variants.find((v) => v.options.every((o, i) => o === current[i]));
      markAvailability(current);
      if (addButton) {
        const label = $("[data-label]", addButton) || addButton;
        addButton.disabled = !variant || !variant.available;
        label.textContent = !variant ? strings.unavailable : variant.available ? strings.addToCart : strings.soldOut;
      }
      if (buyButton) buyButton.hidden = !variant || !variant.available;
      if (!variant) return;
      if (idInput) idInput.value = variant.id;
      if (price) price.innerHTML = variant.price_html;
      if (stock) {
        stock.textContent = variant.available ? stock.getAttribute("data-in") : stock.getAttribute("data-out");
        stock.classList.toggle("product__stock--out", !variant.available);
      }
      if (variant.image) showImage(root, variant.image);
      const url = new URL(window.location.href);
      url.searchParams.set("variant", variant.id);
      window.history.replaceState({}, "", url);
    }
    picker.addEventListener("change", update);
    markAvailability(selected());
  });

  /* ---------- Gallery ---------- */
  function showImage(root, src, alt) {
    const main = $("[data-gallery-main] img", root);
    if (!main || !src) return;
    main.src = src;
    main.removeAttribute("srcset");
    if (alt != null) main.alt = alt;
    $$("[data-gallery-thumb]", root).forEach((t) => t.setAttribute("aria-current", String(t.getAttribute("data-src") === src)));
  }
  document.addEventListener("click", (e) => {
    const thumb = e.target.closest("[data-gallery-thumb]");
    if (!thumb) return;
    showImage(thumb.closest("[data-product]"), thumb.getAttribute("data-src"), thumb.getAttribute("data-alt"));
  });

  /* ---------- Product recommendations ---------- */
  const designMode = () => !!(window.Shopify && Shopify.designMode);
  $$("[data-recommendations]").forEach(async (el) => {
    if ($(".card", el)) return; // already rendered by the server (the builder pre-renders it)
    const drop = () => { if (!designMode()) el.closest(".shopify-section, section")?.remove(); };
    try {
      const res = await fetch(el.getAttribute("data-url"), { headers: { Accept: "text/html" } });
      if (!res.ok) throw new Error();
      const doc = new DOMParser().parseFromString(await res.text(), "text/html");
      const fresh = $("[data-recommendations]", doc);
      if (fresh && $(".card", fresh)) el.replaceWith(fresh);
      else drop();
    } catch (_) {
      drop();
    }
  });

  /* ---------- Small helpers ---------- */
  document.addEventListener("change", (e) => {
    if (e.target.matches("[data-autosubmit]")) e.target.form.submit();
  });

  $$("[data-announcement]").forEach((bar) => {
    const items = $$(".announcement__item", bar);
    if (items.length < 2 || reduceMotion) { items.forEach((i) => i.classList.add("is-active")); if (items.length > 1) items.slice(1).forEach((i) => i.classList.remove("is-active")); return; }
    let index = 0;
    let paused = false;
    bar.addEventListener("mouseenter", () => (paused = true));
    bar.addEventListener("mouseleave", () => (paused = false));
    bar.addEventListener("focusin", () => (paused = true));
    bar.addEventListener("focusout", () => (paused = false));
    setInterval(() => {
      if (paused) return;
      items[index].classList.remove("is-active");
      index = (index + 1) % items.length;
      items[index].classList.add("is-active");
    }, 5000);
  });

  document.addEventListener("click", (e) => {
    const poster = e.target.closest("[data-video-poster]");
    if (!poster) return;
    const iframe = document.createElement("iframe");
    iframe.src = poster.getAttribute("data-src");
    iframe.title = poster.getAttribute("aria-label") || "";
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    poster.replaceWith(iframe);
  });

  if (!reduceMotion && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) { entry.target.classList.add("is-visible"); io.unobserve(entry.target); }
      }
    }, { rootMargin: "0px 0px -10% 0px" });
    $$(".reveal").forEach((el) => io.observe(el));
  } else {
    $$(".reveal").forEach((el) => el.classList.add("is-visible"));
  }

  loadCartCount();
})();
