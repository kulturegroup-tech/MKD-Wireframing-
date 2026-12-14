/* Shop page: renders products.json (written by scripts/build-products.mjs from the products added in the admin).
 * Cards link to each product's page; "Add to cart" buttons are handled by cart.js.
 * Address options: products.html#kits (category), ?brand=Tiranga, ?q=chandan (search), ?sort=price-asc, ?stock=1. */
(function () {
  "use strict";
  var root = document.querySelector("[data-catalog]");
  if (!root) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var inr = function (n) { return "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }); };

  var PAGE = 24;                       // cards per step; "Show more products" adds another step
  var EDITORIAL_AT = [8, 20];          // photo tiles go after these many cards, when browsing everything

  var grid = $("[data-grid]"), tabs = $("[data-cat-tabs]"), countLine = $("[data-count-line]"),
      empty = $("[data-empty]"), source = $("[data-source]"), search = $("[data-search]"),
      sortSel = $("[data-sort]"), stockBox = $("[data-instock]"),
      more = $("[data-more]"), moreLine = $("[data-more-line]"), moreBtn = $("[data-more-btn]"),
      scroller = $("[data-cat-scroller]"), prevBtn = $("[data-cat-prev]"), nextBtn = $("[data-cat-next]");
  var data = { categories: [], products: [], editorial: [] };
  var params = new URLSearchParams(location.search);
  var SORTS = ["featured", "price-asc", "price-desc", "name"];
  var state = {
    cat: "all", brand: params.get("brand") || "all", q: params.get("q") || "",
    sort: SORTS.indexOf(params.get("sort")) > -1 ? params.get("sort") : "featured",
    stock: params.get("stock") === "1", shown: PAGE,
  };
  if (state.q) search.value = state.q;
  sortSel.value = state.sort;
  stockBox.checked = state.stock;

  // seasonal products (Diwali, Holi kits) step back and lose their badge once their season ends,
  // even if the site hasn't been rebuilt since
  var now = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  var seasonOver = function (p) { return !!p.seasonUntil && now > p.seasonUntil; };

  function catName(slug) {
    var c = data.categories.filter(function (x) { return x.slug === slug; })[0];
    return c ? c.name : slug;
  }
  function priceHtml(p) {
    if (!p.price) return "";
    return (p.price.from ? "From " : "") + inr(p.price.amount) + (p.price.regular ? " <s>" + inr(p.price.regular) + "</s>" : "");
  }
  // same markup as cardHtml() in scripts/build-products.mjs
  function card(p) {
    var badge = seasonOver(p) ? "" : p.badge;
    var tag = badge ? '<span class="pcard-tag">' + esc(badge) + "</span>" : "";
    var visual = p.card
      ? '<span class="pcard-visual"' + (p.hover ? ' data-hover="' + esc(p.hover) + '"' : "") + '><img src="' + esc(p.card) + '" alt="' + esc(p.name) + '" loading="lazy" width="720" height="900">' + tag +
        (p.sellable && !p.inStock ? '<span class="pcard-sold">Sold out</span>' : "") + "</span>"
      : '<span class="pcard-visual ' + (p.brand === "Tiranga" ? "brand-tiranga-bg" : "brand-sacred-bg") + '"><span class="dev" lang="hi">' + esc(p.hindi || p.name) + "</span>" + tag + "</span>";
    var action = !p.sellable ? '<a class="pcard-add is-quiet" href="' + esc(p.url) + '">See details</a>'
      : !p.inStock ? '<span class="pcard-add is-off">Sold out</span>'
      : p.variants.length > 1 ? '<a class="pcard-add" href="' + esc(p.url) + '">Choose a pack</a>'
      : '<button class="pcard-add" type="button" data-add-id="' + esc(p.id) + '">Add to cart</button>';
    return '<article class="pcard"><a class="pcard-link" href="' + esc(p.url) + '">' + visual +
      '<span class="pcard-meta"><span class="pcard-name">' + esc(p.name) + "</span>" +
      '<span class="pcard-sub"><span class="pcard-brand">' + esc(p.brand) + "</span> · " + esc(p.format || catName(p.category)) + "</span>" +
      (p.price ? '<span class="pcard-price">' + priceHtml(p) + "</span>" : "") +
      "</span></a>" + action + "</article>";
  }
  function tile(e) {
    var href = e.link || "";
    return '<a class="pedit" href="' + esc(href || "#") + '">' +
      '<img src="' + esc(e.image) + '" alt="" loading="lazy">' +
      '<span class="pedit-copy"><span class="pedit-kicker">From our photoshoot</span><strong>' + esc(e.heading) + "</strong>" +
      (e.text ? "<span>" + esc(e.text) + "</span>" : "") +
      (e.link_label ? '<span class="pedit-cta">' + esc(e.link_label) + ' <span aria-hidden="true">→</span></span>' : "") +
      "</span></a>";
  }

  function filtered() {
    var q = state.q.toLowerCase();
    var list = data.products.filter(function (p) {
      if (state.cat !== "all" && p.category !== state.cat) return false;
      if (state.brand !== "all" && p.brand !== state.brand) return false;
      if (state.stock && !(p.sellable && p.inStock)) return false;
      if (q && (p.name + " " + (p.hindi || "") + " " + (p.format || "") + " " + (p.description || "")).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var amount = function (p) { return p.price ? p.price.amount : null; };
    if (state.sort === "featured") {
      // products.json is already in the admin's order; only out-of-season items move to the back
      var keep = list.filter(function (p) { return !seasonOver(p); });
      return keep.concat(list.filter(seasonOver));
    }
    return list.slice().sort(function (a, b) {
      if (state.sort === "name") return a.name.localeCompare(b.name);
      var x = amount(a), y = amount(b);
      if (x === null || y === null) return (x === null) - (y === null);
      return state.sort === "price-asc" ? x - y : y - x;
    });
  }

  function renderTabs() {
    var counts = {};
    data.products.forEach(function (p) { counts[p.category] = (counts[p.category] || 0) + 1; });
    tabs.innerHTML = ['<button type="button" role="tab" data-cat="all">All<small>' + data.products.length + "</small></button>"]
      .concat(data.categories.filter(function (c) { return counts[c.slug]; }).map(function (c) {
        return '<button type="button" role="tab" data-cat="' + esc(c.slug) + '">' + esc(c.name) + "<small>" + counts[c.slug] + "</small></button>";
      })).join("");
    $$("button", tabs).forEach(function (b) {
      b.addEventListener("click", function () { setCat(b.getAttribute("data-cat"), true); });
    });
    updateArrows();
  }

  // category tabs that don't fit: arrows and faded edges show there is more, and scroll to it
  function updateArrows() {
    var max = tabs.scrollWidth - tabs.clientWidth;
    var atStart = tabs.scrollLeft <= 2, atEnd = tabs.scrollLeft >= max - 2;
    prevBtn.hidden = max <= 2 || atStart;
    nextBtn.hidden = max <= 2 || atEnd;
    scroller.classList.toggle("has-prev", !prevBtn.hidden);
    scroller.classList.toggle("has-next", !nextBtn.hidden);
  }
  function nudge(dir) { tabs.scrollBy({ left: dir * Math.max(160, tabs.clientWidth * 0.6), behavior: "smooth" }); }
  prevBtn.addEventListener("click", function () { nudge(-1); });
  nextBtn.addEventListener("click", function () { nudge(1); });
  tabs.addEventListener("scroll", updateArrows, { passive: true });
  window.addEventListener("resize", updateArrows);

  function browsingAll() { return state.cat === "all" && !state.q && state.sort === "featured"; }

  function render() {
    $$("button", tabs).forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-cat") === state.cat ? "true" : "false"); });
    $$("[data-brand]", root).forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-brand") === state.brand ? "true" : "false"); });
    var list = filtered();
    var shown = list.slice(0, state.shown);
    var tiles = browsingAll() ? (data.editorial || []) : [];
    var html = [];
    shown.forEach(function (p, i) {
      html.push(card(p));
      var at = EDITORIAL_AT.indexOf(i + 1);
      if (at > -1 && tiles[at] && i + 1 < list.length) html.push(tile(tiles[at]));
    });
    grid.innerHTML = html.join("");
    empty.hidden = list.length > 0;
    more.hidden = shown.length >= list.length;
    moreLine.textContent = "Showing " + shown.length + " of " + list.length;
    moreBtn.textContent = "Show " + Math.min(PAGE, list.length - shown.length) + " more";
    var label = state.cat === "all" ? (list.length === 1 ? "product" : "products") : catName(state.cat).toLowerCase();
    countLine.textContent = list.length + " " + label +
      (state.brand !== "all" ? " from " + state.brand : "") + (state.stock ? ", in stock" : "") + (state.q ? " matching “" + state.q + "”" : "");
  }

  // a filter changed: start again from the first step and keep the address shareable
  function refresh() {
    state.shown = PAGE;
    var qs = new URLSearchParams();
    if (state.brand !== "all") qs.set("brand", state.brand);
    if (state.q) qs.set("q", state.q);
    if (state.sort !== "featured") qs.set("sort", state.sort);
    if (state.stock) qs.set("stock", "1");
    var s = qs.toString();
    try { history.replaceState(null, "", location.pathname + (s ? "?" + s : "") + (state.cat === "all" ? "" : "#" + state.cat)); } catch (e) { /* sandboxed frames */ }
    render();
  }

  function setCat(slug, fromTab) {
    state.cat = slug;
    refresh();
    var b = $('[data-cat="' + slug + '"]', tabs);
    if (b && b.scrollIntoView) b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    if (!fromTab) {
      var top = grid.getBoundingClientRect().top + window.scrollY - 260;
      if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
  }

  $$("[data-brand]", root).forEach(function (b) {
    b.addEventListener("click", function () { state.brand = b.getAttribute("data-brand"); refresh(); });
  });
  sortSel.addEventListener("change", function () { state.sort = sortSel.value; refresh(); });
  stockBox.addEventListener("change", function () { state.stock = stockBox.checked; refresh(); });
  var t;
  search.addEventListener("input", function () { clearTimeout(t); t = setTimeout(function () { state.q = search.value.trim(); refresh(); }, 120); });
  moreBtn.addEventListener("click", function () {
    var first = grid.children.length;
    state.shown += PAGE; render();
    var next = grid.children[first];
    if (next) { var l = next.querySelector("a, button"); if (l) l.focus({ preventScroll: true }); }
  });
  $("[data-reset]").addEventListener("click", function () {
    state = { cat: "all", brand: "all", q: "", sort: "featured", stock: false, shown: PAGE };
    search.value = ""; sortSel.value = "featured"; stockBox.checked = false; setCat("all", true);
  });

  // the second picture (the clean packshot, for products that lead with a shoot photo) fades in on hover, loaded only when someone points at the card
  grid.addEventListener("mouseover", function (e) {
    var v = e.target.closest && e.target.closest(".pcard-visual[data-hover]");
    if (!v || v.querySelector(".pcard-alt")) return;
    var img = new Image();
    img.className = "pcard-alt"; img.alt = ""; img.decoding = "async";
    img.onload = function () { img.classList.add("is-ready"); };
    img.src = v.getAttribute("data-hover");
    v.insertBefore(img, v.children[1] || null);
  });

  // products.html#<category> picks a tab; an old products.html#<product> link opens that product's page
  function fromHash() {
    var h = decodeURIComponent(location.hash.slice(1));
    if (data.categories.some(function (c) { return c.slug === h; })) { state.cat = h; return true; }
    var p = data.products.filter(function (x) { return x.id === h; })[0];
    if (p) { location.replace(p.url); return false; }
    return true;
  }
  window.addEventListener("hashchange", function () { if (fromHash()) setCat(state.cat, false); });

  fetch("products.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (json) {
      data = json;
      if (!fromHash()) return;
      renderTabs(); render();
      var sel = $('[data-cat="' + state.cat + '"]', tabs);
      if (sel && state.cat !== "all") tabs.scrollLeft = sel.offsetLeft - 40;
      updateArrows();
      source.innerHTML = 'Buying for a shop or a region? <a class="link" href="index.html#partner">Talk to our trade desk</a>.';
    })
    .catch(function () {
      countLine.textContent = "We couldn't load the shop right now. Please refresh the page.";
    });
})();
