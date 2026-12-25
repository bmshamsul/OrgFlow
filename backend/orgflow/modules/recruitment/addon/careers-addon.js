/*! OrgFlow careers add-on. Plain JavaScript, no dependency, no tracking.
 *
 *   <div id="orgflow-careers"></div>
 *   <script src="https://YOUR-ORGFLOW/api/v1/careers/addon.js" data-key="PUBLIC KEY" defer></script>
 *
 * Optional data attributes: data-accent="#0F766E" (button colour), data-font="inherit|system",
 * data-target="element id" (default orgflow-careers).
 *
 * Everything the server sends is put on the page as text (createTextNode / textContent); no HTML is
 * ever built from it. The widget lives in a shadow root, so the site's styles do not reach it and
 * its styles do not reach the site. Cookies are never sent or set (credentials: omit). */
(function () {
  "use strict";

  var script = document.currentScript;
  if (!script) {
    var all = document.getElementsByTagName("script");
    for (var s = all.length - 1; s >= 0; s--) {
      if (/\/careers\/addon\.js(\?|$)/.test(all[s].src || "") && all[s].hasAttribute("data-key")) {
        script = all[s];
        break;
      }
    }
  }
  if (!script || !script.src) return;

  var KEY = script.getAttribute("data-key") || "";
  var API = (function () {
    var u = new URL(script.src, location.href);
    return u.origin + u.pathname.replace(/\/addon\.js$/, "");
  })();
  var MAX_CV = 10 * 1024 * 1024;

  var T = {
    title: "Open positions",
    search: "Search positions",
    searching: "Loading positions…",
    none: "There are no open positions right now. Please check again later.",
    unavailable: "Open positions cannot be shown right now.",
    back: "All positions",
    view: "View details",
    apply: "Apply for this position",
    requirements: "Requirements",
    salary: "Salary",
    closing: "Apply by {date}",
    closedOpening: "This position is closed and no longer accepts applications.",
    gone: "This position is not available any more.",
    name: "Full name",
    email: "Email address",
    code: "Country code",
    phone: "Phone number",
    cover: "A few words about you (optional)",
    cv: "Your CV (PDF or Word .docx, up to 10 MB)",
    consent: "I agree that {org} keeps my details and CV to consider this application.",
    send: "Send my application",
    sending: "Sending…",
    needName: "Enter your name.",
    needEmail: "Enter a valid email address.",
    needCode: "Choose the country code.",
    needPhone: "Enter the phone number with digits only.",
    needCv: "Attach your CV.",
    bigCv: "The file is larger than 10 MB.",
    needConsent: "Please agree to continue.",
    fix: "Please correct the marked fields.",
    tooMany: "Too many applications from this connection. Please try again later.",
    failed: "Your application could not be sent. Please try again.",
    thanks: "Thank you, we received your application for {title}.",
    thanksHead: "Application sent",
    required: "required",
    types: {
      full_time: "Full time",
      part_time: "Part time",
      contract: "Contract",
      intern: "Internship",
      temporary: "Temporary"
    }
  };

  var CODES = [
    ["Afghanistan", "+93"], ["Australia", "+61"], ["Bahrain", "+973"], ["Bangladesh", "+880"],
    ["Belgium", "+32"], ["Bhutan", "+975"], ["Brazil", "+55"], ["Brunei", "+673"], ["Canada", "+1"],
    ["China", "+86"], ["Denmark", "+45"], ["Egypt", "+20"], ["France", "+33"], ["Germany", "+49"],
    ["Hong Kong", "+852"], ["India", "+91"], ["Indonesia", "+62"], ["Ireland", "+353"],
    ["Italy", "+39"], ["Japan", "+81"], ["Jordan", "+962"], ["Kenya", "+254"], ["Kuwait", "+965"],
    ["Malaysia", "+60"], ["Maldives", "+960"], ["Myanmar", "+95"], ["Nepal", "+977"],
    ["Netherlands", "+31"], ["New Zealand", "+64"], ["Nigeria", "+234"], ["Norway", "+47"],
    ["Oman", "+968"], ["Pakistan", "+92"], ["Philippines", "+63"], ["Qatar", "+974"],
    ["Saudi Arabia", "+966"], ["Singapore", "+65"], ["South Africa", "+27"], ["South Korea", "+82"],
    ["Spain", "+34"], ["Sri Lanka", "+94"], ["Sweden", "+46"], ["Switzerland", "+41"],
    ["Thailand", "+66"], ["Turkey", "+90"], ["United Arab Emirates", "+971"],
    ["United Kingdom", "+44"], ["United States", "+1"], ["Vietnam", "+84"]
  ];

  var CSS = [
    ":host{display:block;color:inherit;line-height:1.5;--ofc-accent:#0f766e;--ofc-on:#fff}",
    ".ofc-sys{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}",
    ".ofc-root{font-family:inherit;font-size:1rem;color:inherit}",
    ".ofc-root *{box-sizing:border-box}",
    ".ofc-root h2,.ofc-root h3{margin:0 0 .5rem;line-height:1.25;font-family:inherit}",
    ".ofc-root h2{font-size:1.5rem}.ofc-root h3{font-size:1.15rem}",
    ".ofc-root p{margin:0 0 .75rem}",
    ".ofc-card{background:#fff;color:#1a2230;border:1px solid #d3d9e2;border-radius:10px;padding:1rem 1.1rem;margin:0 0 .75rem}",
    ".ofc-card h3 button{all:unset;cursor:pointer;color:#0b4a6f;text-decoration:underline}",
    ".ofc-list{list-style:none;margin:0;padding:0}",
    ".ofc-meta{display:flex;flex-wrap:wrap;gap:.25rem 1rem;margin:0 0 .5rem;color:#46515f;font-size:.9rem}",
    ".ofc-search{display:block;width:100%;max-width:26rem;margin:0 0 1rem}",
    ".ofc-search label{display:block;font-weight:600;margin-bottom:.25rem}",
    ".ofc-in,.ofc-sel,.ofc-ta{display:block;width:100%;font:inherit;color:#1a2230;background:#fff;border:1px solid #6b7686;border-radius:6px;padding:.55rem .65rem;min-height:2.75rem}",
    ".ofc-ta{min-height:6rem;resize:vertical}",
    ".ofc-phone{display:grid;grid-template-columns:minmax(7rem,10rem) 1fr;gap:.5rem}",
    ".ofc-field{margin:0 0 .9rem}",
    ".ofc-field label,.ofc-field legend{display:block;font-weight:600;margin-bottom:.25rem}",
    ".ofc-field [aria-invalid=true]{border-color:#b42318;box-shadow:0 0 0 1px #b42318}",
    ".ofc-err{color:#b42318;font-size:.9rem;margin:.25rem 0 0}",
    ".ofc-req::after{content:' *';color:#b42318}",
    ".ofc-check{display:flex;gap:.6rem;align-items:flex-start}",
    ".ofc-check input{width:1.25rem;height:1.25rem;margin-top:.2rem;flex:none}",
    ".ofc-btn{font:inherit;font-weight:600;cursor:pointer;border-radius:6px;padding:.65rem 1.2rem;min-height:2.75rem;border:1px solid var(--ofc-accent);background:var(--ofc-accent);color:var(--ofc-on)}",
    ".ofc-btn[disabled]{opacity:.6;cursor:progress}",
    ".ofc-link{font:inherit;cursor:pointer;background:none;border:0;padding:.25rem 0;margin:0 0 .75rem;color:inherit;text-decoration:underline;min-height:2.75rem}",
    ".ofc-root :focus-visible{outline:3px solid #1d4ed8;outline-offset:2px}",
    ".ofc-trap{position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden}",
    ".ofc-alert{background:#fdecea;color:#7a1810;border:1px solid #b42318;border-radius:6px;padding:.6rem .8rem;margin:0 0 .9rem}",
    ".ofc-ok{background:#e9f7ef;color:#14532d;border:1px solid #2f855a;border-radius:10px;padding:1rem 1.1rem}",
    ".ofc-prose ul,.ofc-prose ol{margin:0 0 .75rem;padding-left:1.4rem}",
    ".ofc-prose a{color:#0b4a6f}",
    ".ofc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}",
    "@media (max-width:520px){.ofc-phone{grid-template-columns:1fr}.ofc-card{padding:.85rem}}"
  ].join("\n");

  // ---------------------------------------------------------------- small helpers

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === "text") node.textContent = v;
        else if (k === "class") node.className = v;
        else node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    if (children) {
      for (var i = 0; i < children.length; i++) {
        var c = children[i];
        if (c === null || c === undefined) continue;
        node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
      }
    }
    return node;
  }

  function fill(template, values) {
    return template.replace(/\{(\w+)\}/g, function (_m, key) {
      return values[key] === undefined ? "" : String(values[key]);
    });
  }

  function formatDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    if (!m) return "";
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    try {
      return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(d);
    } catch (_e) {
      return iso;
    }
  }

  // ---------------------------------------------------------------- formatted text, safely

  var SAFE_HREF = /^(?:https?:\/\/[^\s<>"'`\\]+|mailto:[^\s<>"'`\\]+)$/i;

  function inline(parent, source, depth, inLink) {
    var i = 0;
    var buffer = "";
    function flush() {
      if (buffer) {
        parent.appendChild(document.createTextNode(buffer));
        buffer = "";
      }
    }
    while (i < source.length) {
      var ch = source.charAt(i);
      if (ch === "[" && !inLink) {
        var m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(source.slice(i, i + 2200));
        if (m && SAFE_HREF.test(m[2])) {
          flush();
          var a = el("a", { href: m[2], rel: "noopener noreferrer nofollow", target: "_blank" });
          inline(a, m[1], depth + 1, true);
          parent.appendChild(a);
          i += m[0].length;
          continue;
        }
      }
      if (depth < 4 && ch === "*" && source.charAt(i + 1) === "*") {
        var close = source.indexOf("**", i + 2);
        var inner = close > i + 2 ? source.slice(i + 2, close) : "";
        if (inner && !/^\s|\s$/.test(inner)) {
          flush();
          var b = el("strong");
          inline(b, inner, depth + 1, inLink);
          parent.appendChild(b);
          i = close + 2;
          continue;
        }
      } else if (depth < 4 && (ch === "*" || (ch === "_" && !/[\p{L}\p{N}]/u.test(source.charAt(i - 1))))) {
        var end = source.indexOf(ch, i + 1);
        var body = end > i + 1 ? source.slice(i + 1, end) : "";
        if (body && source.charAt(end + 1) !== ch && !/^\s|\s$/.test(body)) {
          flush();
          var em = el("em");
          inline(em, body, depth + 1, inLink);
          parent.appendChild(em);
          i = end + 1;
          continue;
        }
      }
      if (ch === "\n") {
        flush();
        parent.appendChild(document.createElement("br"));
      } else {
        buffer += ch;
      }
      i += 1;
    }
    flush();
  }

  function rich(source) {
    var box = el("div", { class: "ofc-prose" });
    var text = String(source || "").replace(/\r\n?/g, "\n");
    if (text.length > 20000) {
      box.appendChild(el("p", { text: text }));
      return box;
    }
    var para = [];
    var list = null;
    function flushPara() {
      if (!para.length) return;
      var p = document.createElement("p");
      inline(p, para.join("\n"), 0, false);
      box.appendChild(p);
      para = [];
    }
    function flushList() {
      list = null;
    }
    var lines = text.split("\n");
    for (var n = 0; n < lines.length; n++) {
      var line = lines[n].replace(/\s+$/, "");
      if (!line.trim()) {
        flushPara();
        flushList();
        continue;
      }
      var h = /^(#{2,3}) +(\S.*)$/.exec(line);
      var bullet = /^- +(\S.*)$/.exec(line);
      var num = /^\d{1,3}\. +(\S.*)$/.exec(line);
      if (h) {
        flushPara();
        flushList();
        var head = document.createElement(h[1].length === 2 ? "h3" : "h4");
        inline(head, h[2], 0, false);
        box.appendChild(head);
      } else if (bullet || num) {
        flushPara();
        var ordered = !!num;
        if (!list || list.ordered !== ordered) {
          list = { ordered: ordered, node: document.createElement(ordered ? "ol" : "ul") };
          box.appendChild(list.node);
        }
        var li = document.createElement("li");
        inline(li, (bullet || num)[1], 0, false);
        list.node.appendChild(li);
      } else {
        flushList();
        para.push(line);
      }
    }
    flushPara();
    return box;
  }

  // ---------------------------------------------------------------- server

  function call(path, options) {
    var init = options || {};
    init.credentials = "omit";
    init.mode = "cors";
    init.referrerPolicy = "no-referrer";
    init.headers = { "X-OrgFlow-Key": KEY };
    return fetch(API + path, init).then(function (response) {
      return response
        .json()
        .catch(function () {
          return {};
        })
        .then(function (body) {
          return { status: response.status, body: body };
        });
    });
  }

  // ---------------------------------------------------------------- the widget

  function mount(target) {
    var accent = script.getAttribute("data-accent") || "";
    var shadow = target.attachShadow ? target.attachShadow({ mode: "open" }) : null;
    var root = el("div", { class: "ofc-root" + (script.getAttribute("data-font") === "system" ? " ofc-sys" : "") });
    var holder = shadow || target;
    try {
      if (shadow && typeof CSSStyleSheet !== "undefined" && shadow.adoptedStyleSheets !== undefined) {
        var sheet = new CSSStyleSheet();
        sheet.replaceSync(CSS);
        shadow.adoptedStyleSheets = [sheet];
      } else {
        holder.appendChild(el("style", { text: CSS }));
      }
    } catch (_e) {
      holder.appendChild(el("style", { text: CSS }));
    }
    if (/^#[0-9a-f]{6}$/i.test(accent)) {
      var r = parseInt(accent.slice(1, 3), 16), g = parseInt(accent.slice(3, 5), 16), b = parseInt(accent.slice(5, 7), 16);
      var lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      target.style.setProperty("--ofc-accent", accent);
      target.style.setProperty("--ofc-on", lum > 0.6 ? "#111827" : "#ffffff");
    }
    holder.appendChild(root);

    var org = "us";
    var seq = 0;
    var lastSlug = "";

    function clear() {
      while (root.firstChild) root.removeChild(root.firstChild);
    }
    function focusLater(node) {
      setTimeout(function () {
        if (node && node.focus) node.focus();
      }, 0);
    }
    function heading(text, level) {
      return el(level || "h2", { text: text, tabindex: "-1" });
    }
    function message(text, kind) {
      return el("p", { class: kind === "alert" ? "ofc-alert" : "", role: kind === "alert" ? "alert" : "status", text: text });
    }

    // ---- list
    function showList(query) {
      var q = query || "";
      clear();
      var title = heading(T.title);
      var input = el("input", { class: "ofc-in", id: "ofc-q", type: "search", autocomplete: "off", maxlength: "100" });
      input.value = q;
      var status = el("div", { role: "status", "aria-live": "polite" });
      var results = el("ul", { class: "ofc-list" });
      root.appendChild(title);
      root.appendChild(el("div", { class: "ofc-search" }, [el("label", { for: "ofc-q", text: T.search }), input]));
      root.appendChild(status);
      root.appendChild(results);
      var timer = 0;
      function load() {
        var mine = ++seq;
        status.textContent = T.searching;
        call("/openings" + (input.value.trim() ? "?q=" + encodeURIComponent(input.value.trim()) : "")).then(
          function (answer) {
            if (mine !== seq) return;
            while (results.firstChild) results.removeChild(results.firstChild);
            if (answer.status !== 200) {
              status.textContent = "";
              results.appendChild(el("li", null, [message(T.unavailable, "alert")]));
              return;
            }
            org = (answer.body.organization && answer.body.organization.name) || org;
            var rows = answer.body.results || [];
            status.textContent = rows.length ? "" : T.none;
            rows.forEach(function (row) {
              var meta = el("p", { class: "ofc-meta" });
              var where = [row.department, row.office].filter(Boolean).join(", ");
              if (where) meta.appendChild(el("span", { text: where }));
              if (row.location) meta.appendChild(el("span", { text: row.location }));
              meta.appendChild(el("span", { text: T.types[row.employment_type] || row.employment_type }));
              if (row.closing_date) meta.appendChild(el("span", { text: fill(T.closing, { date: formatDate(row.closing_date) }) }));
              var open = el("button", { type: "button", "data-slug": row.slug, text: row.title });
              open.setAttribute("aria-label", row.title + ", " + T.view);
              open.addEventListener("click", function () {
                lastSlug = row.slug;
                showDetail(row.slug, q);
              });
              results.appendChild(el("li", { class: "ofc-card" }, [el("h3", null, [open]), meta]));
            });
            if (lastSlug) {
              var back = results.querySelector('[data-slug="' + lastSlug.replace(/[^\w-]/g, "") + '"]');
              lastSlug = "";
              if (back) focusLater(back);
            }
          },
          function () {
            if (mine !== seq) return;
            status.textContent = "";
            while (results.firstChild) results.removeChild(results.firstChild);
            results.appendChild(el("li", null, [message(T.unavailable, "alert")]));
          }
        );
      }
      input.addEventListener("input", function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          q = input.value;
          load();
        }, 250);
      });
      load();
      if (!lastSlug && query !== undefined) focusLater(title);
    }

    // ---- detail
    function showDetail(slug, q) {
      clear();
      var back = el("button", { type: "button", class: "ofc-link", text: "← " + T.back });
      back.addEventListener("click", function () {
        showList(q);
      });
      root.appendChild(back);
      var status = el("div", { role: "status", "aria-live": "polite", text: T.searching });
      root.appendChild(status);
      var mine = ++seq;
      call("/openings/" + encodeURIComponent(slug)).then(function (answer) {
        if (mine !== seq) return;
        root.removeChild(status);
        if (answer.status !== 200 || !answer.body.opening) {
          root.appendChild(message(answer.status === 404 ? T.gone : T.unavailable, "alert"));
          return;
        }
        org = (answer.body.organization && answer.body.organization.name) || org;
        var o = answer.body.opening;
        var title = heading(o.title);
        var meta = el("p", { class: "ofc-meta" });
        var where = [o.department, o.office].filter(Boolean).join(", ");
        if (where) meta.appendChild(el("span", { text: where }));
        if (o.location) meta.appendChild(el("span", { text: o.location }));
        meta.appendChild(el("span", { text: T.types[o.employment_type] || o.employment_type }));
        if (o.closing_date) meta.appendChild(el("span", { text: fill(T.closing, { date: formatDate(o.closing_date) }) }));
        var card = el("article", { class: "ofc-card" }, [title, meta]);
        if (o.salary_range) card.appendChild(el("p", null, [el("strong", { text: T.salary + ": " }), o.salary_range]));
        if (o.description) card.appendChild(rich(o.description));
        if (o.requirements) {
          card.appendChild(el("h3", { text: T.requirements }));
          card.appendChild(rich(o.requirements));
        }
        root.appendChild(card);
        if (o.accepting) root.appendChild(form(o));
        else root.appendChild(message(T.closedOpening, "alert"));
        focusLater(title);
      }, function () {
        root.removeChild(status);
        root.appendChild(message(T.unavailable, "alert"));
      });
    }

    // ---- application form
    function form(o) {
      var errors = {};
      var wrap = el("form", { class: "ofc-card", novalidate: "", "aria-labelledby": "ofc-apply-h" });
      var alertBox = el("div", { "aria-live": "assertive" });
      var codeSel = el("select", { class: "ofc-sel", id: "ofc-code", autocomplete: "tel-country-code", "aria-label": T.code });
      codeSel.appendChild(el("option", { value: "", text: T.code }));
      CODES.forEach(function (c) {
        codeSel.appendChild(el("option", { value: c[1], text: c[0] + " (" + c[1] + ")" }));
      });
      var fields = {
        name: el("input", { class: "ofc-in", id: "ofc-name", type: "text", autocomplete: "name", maxlength: "150" }),
        email: el("input", { class: "ofc-in", id: "ofc-email", type: "email", autocomplete: "email", maxlength: "254" }),
        phone: el("input", { class: "ofc-in", id: "ofc-phone", type: "tel", autocomplete: "tel-national", inputmode: "tel", maxlength: "30" }),
        cover_note: el("textarea", { class: "ofc-ta", id: "ofc-cover", maxlength: "2000", rows: "4" }),
        cv: el("input", { class: "ofc-in", id: "ofc-cv", type: "file", accept: ".pdf,.docx,application/pdf" }),
        consent: el("input", { id: "ofc-consent", type: "checkbox" }),
        website: el("input", { id: "ofc-website", type: "text", tabindex: "-1", autocomplete: "off", name: "website" })
      };
      var submit = el("button", { class: "ofc-btn", type: "submit", text: T.send });

      function row(name, label, control, required, extra) {
        var box = el("div", { class: "ofc-field", "data-field": name }, [
          el("label", { for: control.id, class: required ? "ofc-req" : "", text: label })
        ]);
        box.appendChild(extra || control);
        var msg = errors[name];
        if (msg) {
          var id = "ofc-" + name + "-err";
          control.setAttribute("aria-invalid", "true");
          control.setAttribute("aria-describedby", id);
          box.appendChild(el("p", { class: "ofc-err", id: id, text: msg }));
        } else {
          control.removeAttribute("aria-invalid");
          control.removeAttribute("aria-describedby");
        }
        return box;
      }

      function paint() {
        while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
        wrap.appendChild(el("h3", { id: "ofc-apply-h", text: T.apply }));
        wrap.appendChild(alertBox);
        wrap.appendChild(row("name", T.name, fields.name, true));
        wrap.appendChild(row("email", T.email, fields.email, true));
        var phoneBox = row("phone", T.phone, fields.phone, false, el("div", { class: "ofc-phone" }, [codeSel, fields.phone]));
        wrap.appendChild(phoneBox);
        wrap.appendChild(row("cover_note", T.cover, fields.cover_note, false));
        wrap.appendChild(row("cv", T.cv, fields.cv, true));
        var consentBox = el("div", { class: "ofc-field", "data-field": "consent" }, [
          el("div", { class: "ofc-check" }, [fields.consent, el("label", { for: "ofc-consent", text: fill(T.consent, { org: org }) })])
        ]);
        if (errors.consent) {
          fields.consent.setAttribute("aria-invalid", "true");
          fields.consent.setAttribute("aria-describedby", "ofc-consent-err");
          consentBox.appendChild(el("p", { class: "ofc-err", id: "ofc-consent-err", text: errors.consent }));
        } else {
          fields.consent.removeAttribute("aria-invalid");
          fields.consent.removeAttribute("aria-describedby");
        }
        wrap.appendChild(consentBox);
        wrap.appendChild(el("div", { class: "ofc-trap", "aria-hidden": "true" }, [el("label", { for: "ofc-website", text: "Website" }), fields.website]));
        wrap.appendChild(submit);
      }

      function problem(general) {
        while (alertBox.firstChild) alertBox.removeChild(alertBox.firstChild);
        if (general) alertBox.appendChild(el("p", { class: "ofc-alert", role: "alert", text: general }));
        paint();
        var order = ["name", "email", "phone", "cover_note", "cv", "consent"];
        for (var i = 0; i < order.length; i++) {
          if (errors[order[i]]) {
            var target = order[i] === "phone" ? fields.phone : fields[order[i]];
            focusLater(target);
            return;
          }
        }
        if (general) focusLater(alertBox.firstChild);
      }

      function check() {
        errors = {};
        if (!fields.name.value.trim()) errors.name = T.needName;
        if (!/^\S+@\S+\.\S+$/.test(fields.email.value.trim())) errors.email = T.needEmail;
        var number = fields.phone.value.trim();
        if (number) {
          if (number.charAt(0) !== "+" && !codeSel.value) errors.phone = T.needCode;
          else if (!/^\+?[\d\s().-]{4,25}$/.test(number)) errors.phone = T.needPhone;
        }
        var file = fields.cv.files && fields.cv.files[0];
        if (!file) errors.cv = T.needCv;
        else if (file.size > MAX_CV) errors.cv = T.bigCv;
        if (!fields.consent.checked) errors.consent = T.needConsent;
        return Object.keys(errors).length === 0;
      }

      wrap.addEventListener("submit", function (event) {
        event.preventDefault();
        if (submit.disabled) return;
        if (!check()) {
          problem(T.fix);
          return;
        }
        var data = new FormData();
        data.set("name", fields.name.value.trim());
        data.set("email", fields.email.value.trim());
        var number = fields.phone.value.trim();
        if (number) data.set("phone", number.charAt(0) === "+" ? number : codeSel.value + " " + number);
        data.set("cover_note", fields.cover_note.value);
        data.set("consent", "true");
        data.set("website", fields.website.value);
        data.set("cv", fields.cv.files[0]);
        submit.disabled = true;
        submit.textContent = T.sending;
        call("/openings/" + encodeURIComponent(o.slug) + "/apply", { method: "POST", body: data }).then(
          function (answer) {
            submit.disabled = false;
            submit.textContent = T.send;
            if (answer.status === 202) {
              var done = el("div", { class: "ofc-ok", role: "status", tabindex: "-1" }, [
                el("h3", { text: T.thanksHead }),
                el("p", { text: fill(T.thanks, { title: o.title }) })
              ]);
              wrap.parentNode.replaceChild(done, wrap);
              focusLater(done);
              return;
            }
            errors = {};
            var general = "";
            if (answer.status === 429) general = T.tooMany;
            else if (answer.status === 413) errors.cv = T.bigCv;
            else if (answer.status === 404) general = T.closedOpening;
            else if (answer.status === 400) {
              var details = (answer.body && answer.body.error && answer.body.error.details) || [];
              details.forEach(function (d) {
                if (d && d.field && d.message && !errors[d.field]) errors[d.field] = String(d.message);
              });
              if (!Object.keys(errors).length) general = T.failed;
            } else general = T.failed;
            problem(general);
          },
          function () {
            submit.disabled = false;
            submit.textContent = T.send;
            errors = {};
            problem(T.failed);
          }
        );
      });
      paint();
      return wrap;
    }

    showList();
  }

  function start() {
    var id = script.getAttribute("data-target") || "orgflow-careers";
    var target = document.getElementById(id);
    if (!target || target.getAttribute("data-orgflow-ready")) return;
    target.setAttribute("data-orgflow-ready", "1");
    if (!KEY) {
      target.textContent = "";
      return;
    }
    mount(target);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
