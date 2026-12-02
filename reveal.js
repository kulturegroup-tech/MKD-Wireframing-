/* Scroll-linked text reveal.
 *
 * Put data-reveal on a large statement paragraph:
 *   <p class="statement" data-reveal>Trust is earned one morning prayer at a time.</p>
 *
 * Each word starts dim and takes on the full text colour in reading order as the paragraph
 * scrolls up the screen. It follows the scroll position, not a timer: it stops when scrolling
 * stops and runs backwards when you scroll back up.
 *
 * Options on the same element:
 *   data-reveal-dim="#d2d2d7"   the colour of words not yet lit. Default: the text's own colour at
 *                               about a fifth strength, which reads as light grey on white and as a
 *                               dim version of the text on dark sections.
 *
 * Safe by default: the text is ordinary text in the page. Only after this script has split it into
 * words does the paragraph get the class "is-revealing", and only that class dims anything. So with
 * no JavaScript, a script error, or "reduce motion" switched on, everything simply shows in full.
 * Words stay real text (no aria-hidden, nothing duplicated), so screen readers, search engines and
 * copy-paste see the paragraph exactly as written.
 *
 * Content swapped in later (by a script, or a route change) is picked up automatically; to force it,
 * call window.MKDReveal.refresh(). */
(function () {
  "use strict";
  if (!document.querySelectorAll || !window.requestAnimationFrame) return;

  var SEL = "[data-reveal]";
  var DIM_STRENGTH = 0.2;
  var items = [];                 // { el, words: [span], lit, near }
  var reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var queued = false;
  var io = null, mo = null;

  /* ---------- splitting ---------- */

  function dimFrom(colour) {
    var m = String(colour).match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/);
    if (!m) return "";
    var a = m[4] == null ? 1 : (m[4].slice(-1) === "%" ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
    return "rgba(" + m[1] + ", " + m[2] + ", " + m[3] + ", " + Math.round(a * DIM_STRENGTH * 1000) / 1000 + ")";
  }

  function textNodes(root) {
    var out = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false), n;
    while ((n = walker.nextNode())) {
      var p = n.parentNode;
      if (!/\S/.test(n.nodeValue)) continue;
      if (p.closest && p.closest("script, style, noscript, textarea, .rw")) continue;
      out.push(n);
    }
    return out;
  }

  function isSplit(el) {
    // split, and nothing has replaced or added text since
    return !!el.__reveal && textNodes(el).length === 0 && el.querySelector(".rw");
  }

  function split(el) {
    var fixedDim = el.getAttribute("data-reveal-dim");
    var parents = [];
    textNodes(el).forEach(function (node) {
      var parent = node.parentNode;
      if (parents.indexOf(parent) < 0) parents.push(parent);
      var frag = document.createDocumentFragment();
      node.nodeValue.split(/(\s+)/).forEach(function (part) {
        if (!part) return;
        if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
        var span = document.createElement("span");
        span.className = "rw";
        span.textContent = part;
        frag.appendChild(span);
      });
      parent.replaceChild(frag, node);
    });
    // the dim colour is worked out from each run of text's own colour, so links and bold keep theirs
    parents.forEach(function (p) {
      var dim = fixedDim || dimFrom(getComputedStyle(p).color);
      if (dim) p.style.setProperty("--rw-dim", dim);
    });
    var words = Array.prototype.slice.call(el.querySelectorAll(".rw"));
    var item = el.__reveal;
    if (!item) { item = { el: el, words: words, lit: -1, near: true }; el.__reveal = item; items.push(item); if (io) io.observe(el); }
    else { item.words = words; item.lit = -1; }
    el.classList.add("is-revealing");
    return item;
  }

  /* ---------- progress ---------- */

  function setLit(item, lit) {
    if (lit === item.lit) return;
    var from = item.lit < 0 ? 0 : Math.min(lit, item.lit);
    var to = item.lit < 0 ? item.words.length : Math.max(lit, item.lit);
    for (var i = from; i < to; i++) item.words[i].classList.toggle("is-lit", i < lit);
    item.lit = lit;
  }

  function update(all) {
    queued = false;
    if (reduce.matches) return;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var todo = [], i, item;
    for (i = 0; i < items.length; i++) {          // read every position first, then write
      item = items[i];
      if (!all && !item.near) continue;
      var r = item.el.getBoundingClientRect();
      var progress = (vh * 0.82 - r.top) / (r.height + vh * 0.28);
      progress = progress < 0 ? 0 : progress > 1 ? 1 : progress;
      todo.push([item, Math.round(progress * item.words.length)]);
    }
    for (i = 0; i < todo.length; i++) setLit(todo[i][0], todo[i][1]);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { update(false); });
  }

  /* ---------- setup and re-render ---------- */

  function refresh() {
    // forget paragraphs that have left the page
    items = items.filter(function (item) {
      if (item.el.isConnected !== false && document.documentElement.contains(item.el)) return true;
      if (io) io.unobserve(item.el);
      delete item.el.__reveal;
      return false;
    });
    if (reduce.matches) return;
    var els = document.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) if (!isSplit(els[i])) split(els[i]);
    if (mo) mo.takeRecords();                    // ignore the changes we just made ourselves
    update(true);
  }

  // only changes in or around a data-reveal paragraph matter (the rest of the page can tick away freely)
  function touchesReveal(records) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i], t = r.target.nodeType === 1 ? r.target : r.target.parentNode, j, n;
      if (t && t.closest && t.closest(SEL)) return true;
      for (j = 0; j < r.addedNodes.length; j++) {
        n = r.addedNodes[j];
        if (n.nodeType === 1 && (n.matches(SEL) || n.querySelector(SEL))) return true;
      }
      for (j = 0; j < r.removedNodes.length; j++) {
        n = r.removedNodes[j];
        if (n.nodeType === 1 && (n.__reveal || n.querySelector(SEL))) return true;
      }
    }
    return false;
  }

  function setMotion() {
    if (reduce.matches) {
      // show everything, untouched
      items.forEach(function (item) { item.el.classList.remove("is-revealing"); });
    } else {
      items.forEach(function (item) { item.el.classList.add("is-revealing"); item.lit = -1; });
      refresh();
    }
  }

  function start() {
    if ("IntersectionObserver" in window) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.target.__reveal) e.target.__reveal.near = e.isIntersecting; });
        update(true);                            // settles anything that just left the screen
      }, { rootMargin: "35% 0px 35% 0px" });
    }
    if ("MutationObserver" in window) {
      var pending = false;
      mo = new MutationObserver(function (records) {
        if (pending || !touchesReveal(records)) return;
        pending = true;
        requestAnimationFrame(function () { pending = false; refresh(); });
      });
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    window.addEventListener("pageshow", refresh);
    window.addEventListener("popstate", function () { requestAnimationFrame(refresh); });
    if (reduce.addEventListener) reduce.addEventListener("change", setMotion);
    else if (reduce.addListener) reduce.addListener(setMotion);
    refresh();
  }

  window.MKDReveal = { refresh: refresh };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
