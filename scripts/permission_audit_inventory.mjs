#!/usr/bin/env node
/* global console, process, URL */
// Static inventory of ACTION controls for the permission audit (PO 2026-12-22 21:25).
//
//   node scripts/permission_audit_inventory.mjs [--out /tmp/perm-inventory.json]
//
// For web/src (pages, components) and mobile (app, src) it parses every .tsx with the TypeScript
// compiler (from web/node_modules, no new dependency), finds action controls (Button, ButtonLink,
// IconButton, MenuItem, MenuLink, Fab, <button>, links to create/edit pages, onPress rows) and
// records: file:line, label, the generated-client functions the handler reaches (through local
// helpers, mutations and data modules), the client condition (ancestor && / ?: / if / early
// return / Guard wrappers, resolved one level through local constants and props), and the server
// rule of each reached operation (x-orgflow-access of packages/api-client/openapi.json).
// The class is a heuristic first pass (see classify); the audit report is reviewed by hand.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const require = createRequire(path.join(ROOT, "web/package.json"));
const ts = require("typescript");

const outArg = process.argv.indexOf("--out");
const OUT = outArg > 0 ? process.argv[outArg + 1] : "/tmp/perm-inventory.json";

// ---- server rules ------------------------------------------------------------------------------
const spec = JSON.parse(
  fs.readFileSync(path.join(ROOT, "packages/api-client/openapi.json"), "utf8"),
);
const OPS = new Map();
for (const [p, item] of Object.entries(spec.paths))
  for (const [method, op] of Object.entries(item)) {
    if (!op.operationId) continue;
    const access = op["x-orgflow-access"] ?? "";
    OPS.set(op.operationId, {
      method: method.toUpperCase(),
      path: p.replace("/api/v1", ""),
      access,
      permission: access.startsWith("permission:") ? access.slice(11) : null,
      module: op["x-orgflow-module"] ?? null,
      feature: op["x-orgflow-feature"] ?? null,
    });
  }

const SCOPES = fs.existsSync("/tmp/perm-scopes.json")
  ? JSON.parse(fs.readFileSync("/tmp/perm-scopes.json", "utf8"))
  : {};

// ---- strings (label resolution) ----------------------------------------------------------------
const STRINGS = new Map();
function loadStrings(dir) {
  for (const f of fs.readdirSync(dir)) {
    if (!/^strings.*\.ts$/.test(f)) continue;
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of text.matchAll(
      /^\s*(?:"([^"]+)"|([A-Za-z0-9_.]+))\s*:\s*(?:"((?:[^"\\]|\\.)*)"|`([^`]*)`)/gm,
    ))
      STRINGS.set(m[1] ?? m[2], m[3] ?? m[4]);
  }
}
loadStrings(path.join(ROOT, "web/src"));
loadStrings(path.join(ROOT, "mobile/src"));

// ---- files -------------------------------------------------------------------------------------
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "generated" || e.name.startsWith("__")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) && !/\.d\.ts$/.test(e.name))
      out.push(p);
  }
  return out;
}
const CLIENTS = {
  web: ["web/src"].flatMap((d) => walk(path.join(ROOT, d))),
  mobile: ["mobile/app", "mobile/src"].flatMap((d) => walk(path.join(ROOT, d))),
};

const parsed = new Map();
function parse(file) {
  if (!parsed.has(file)) {
    const text = fs.readFileSync(file, "utf8");
    parsed.set(file, {
      text,
      sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX),
    });
  }
  return parsed.get(file);
}

const ACTION_TAGS = new Set([
  "Button",
  "ButtonLink",
  "IconButton",
  "MenuItem",
  "MenuLink",
  "Fab",
  "button",
  "FilterChip",
  "SwitchRow",
  "StepActions",
  "ConfirmDialog",
  "ListRow",
  "Pressable",
  "PrimaryAction",
]);
const COND_WRAPPERS = new Set(["Guard", "Allow", "Can", "Gate", "RequirePermission"]);
const HELPERS =
  /\b(can|canFor|canEverywhere|moduleOn|featureOn|reachesOthers|reachBeyondOwn|isOwner|heldWith)\b/;

function ids(node) {
  const out = new Set();
  (function visit(n) {
    if (ts.isIdentifier(n)) out.add(n.text);
    ts.forEachChild(n, visit);
  })(node);
  return out;
}

// Name -> operations reached, per file (declarations) and globally (data modules).
function declarations(sf) {
  const map = new Map(); // name -> node
  (function visit(n, depth) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer)
      map.set(n.name.text, n.initializer);
    if (ts.isFunctionDeclaration(n) && n.name) map.set(n.name.text, n);
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.initializer && depth > 0) {
      /* object members are not resolved */
    }
    ts.forEachChild(n, (c) => visit(c, depth + 1));
  })(sf, 0);
  return map;
}
const GLOBAL = new Map(); // `${client}:name` -> ops (web and mobile helpers share names)
const clientOf = (file) => (file.includes("/mobile/") ? "mobile" : "web");
function buildGlobal(files) {
  for (const file of files) {
    if (/\/(pages|app)\//.test(file)) continue;
    const { sf } = parse(file);
    for (const [name, node] of declarations(sf)) {
      if (/^[A-Z]/.test(name)) continue;
      const found = new Set();
      for (const id of ids(node)) if (OPS.has(id)) found.add(id);
      if (found.size && found.size <= 2 && name !== "me")
        GLOBAL.set(clientOf(file) + ":" + name, found);
    }
  }
}

// Object members such as `canEdit: can(me, "x.y.z")` (access helpers) map a property to its codes.
const PROPS = new Map();
function buildProps(files) {
  for (const file of files) {
    const { sf } = parse(file);
    (function visit(n) {
      if (
        (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) &&
        n.name &&
        ts.isIdentifier(n.name)
      ) {
        const init = ts.isPropertyAssignment(n) ? n.initializer : null;
        const text = init ? init.getText(sf) : "";
        const codes = [...text.matchAll(/["'`]([a-z_]+(?:\.[a-z_-]+){2,3})["'`]/g)].map(
          (m) => m[1],
        );
        if (codes.length && HELPERS.test(text) && !ts.isObjectLiteralExpression(init)) {
          const prev = PROPS.get(n.name.text) ?? new Set();
          codes.forEach((c) => prev.add(c));
          PROPS.set(n.name.text, prev);
        }
      }
      ts.forEachChild(n, visit);
    })(sf);
  }
}

// Route-level guards: web App.tsx (<Guard permission> around a page) and mobile route files
// (<Guard>/<Allow> in app/**; every local module such a file imports inherits the guard text).
const FILE_GUARDS = new Map();
function addGuard(file, text) {
  FILE_GUARDS.set(file, [...(FILE_GUARDS.get(file) ?? []), text]);
}
function resolveImport(from, spec) {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [
    base + ".tsx",
    base + ".ts",
    path.join(base, "index.tsx"),
    path.join(base, "index.ts"),
  ])
    if (fs.existsSync(c)) return c;
  return null;
}
function buildGuards(files) {
  for (const file of files) {
    const { sf } = parse(file);
    const isRoute = /\/mobile\/app\//.test(file) || /\/web\/src\/App\.tsx$/.test(file);
    if (!isRoute) continue;
    const imports = new Map(); // local name -> file
    for (const st of sf.statements)
      if (ts.isImportDeclaration(st) && st.importClause) {
        const target = resolveImport(file, st.moduleSpecifier.text);
        if (!target) continue;
        if (st.importClause.name) imports.set(st.importClause.name.text, target);
        const nb = st.importClause.namedBindings;
        if (nb && ts.isNamedImports(nb))
          nb.elements.forEach((e) => imports.set(e.name.text, target));
      }
    (function visit(n, stack) {
      let next = stack;
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
        const open = n.openingElement ?? n;
        const tag = open.tagName.getText(sf);
        if (COND_WRAPPERS.has(tag)) {
          const g = `<${tag} ${Object.values(attrText(sf, n, ["permission", "when"])).join(" ")}>`;
          next = [...stack, g];
          addGuard(file, g);
        } else if (stack.length && imports.has(tag))
          for (const g of stack) addGuard(imports.get(tag), g);
        if (/\/mobile\/app\//.test(file) && imports.has(tag) && !stack.length) {
          /* the route file's own guards apply below */
        }
      }
      ts.forEachChild(n, (c) => visit(c, next));
    })(sf, []);
    // Mobile: a guard anywhere in the route file covers the modules it imports and renders.
    if (/\/mobile\/app\//.test(file)) {
      const guards = FILE_GUARDS.get(file) ?? [];
      for (const [, target] of imports) for (const g of guards) addGuard(target, g);
    }
  }
}

// Per file: JSX attribute expressions by prop name (callbacks passed down) and the JSX subtrees that
// depend on a state variable (a dialog opened by `setX(true)` is reached through `x`).
const FILE_INDEX = new WeakMap();
function fileIndex(sf) {
  if (!FILE_INDEX.has(sf)) {
    const attrs = new Map();
    const jsx = [];
    const states = new Map(); // setter -> value name
    (function visit(n) {
      if (
        ts.isJsxAttribute(n) &&
        n.initializer &&
        ts.isJsxExpression(n.initializer) &&
        n.initializer.expression
      ) {
        const list = attrs.get(n.name.text) ?? [];
        list.push(n.initializer.expression);
        attrs.set(n.name.text, list);
      }
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) jsx.push(n);
      if (
        ts.isVariableDeclaration(n) &&
        ts.isArrayBindingPattern(n.name) &&
        n.name.elements.length === 2 &&
        n.initializer &&
        /useState|useReducer/.test(n.initializer.getText(sf).slice(0, 12))
      )
        states.set(n.name.elements[1].getText(sf), n.name.elements[0].getText(sf));
      ts.forEachChild(n, visit);
    })(sf);
    FILE_INDEX.set(sf, { attrs, jsx, states });
  }
  return FILE_INDEX.get(sf);
}

function opsOf(node, decls, seen = new Set(), depth = 0, sf = null, allowComponents = false) {
  const found = new Set();
  for (const id of ids(node)) {
    if (
      !OPS.has(id) &&
      sf &&
      depth < 4 &&
      !seen.has("p:" + id) &&
      /^on[A-Z]/.test(id) &&
      !decls.has(id)
    ) {
      seen.add("p:" + id);
      for (const expr of fileIndex(sf).attrs.get(id) ?? [])
        for (const o of opsOf(expr, decls, seen, depth + 1, sf)) found.add(o);
    }
    if (!OPS.has(id) && sf && depth < 3 && !seen.has("s:" + id) && fileIndex(sf).states.has(id)) {
      // setX(...) opens whatever is rendered under x.
      seen.add("s:" + id);
      const value = fileIndex(sf).states.get(id);
      for (const el of fileIndex(sf).jsx) {
        const open = el.openingElement ?? el;
        const hay =
          open.attributes.getText(sf) +
          " " +
          (el.parent && ts.isBinaryExpression(el.parent) ? el.parent.left.getText(sf) : "") +
          " " +
          (el.parent && ts.isConditionalExpression(el.parent)
            ? el.parent.condition.getText(sf)
            : "");
        if (
          new RegExp("\\b" + value + "\\b").test(hay) &&
          /Dialog|Sheet|Modal|Form|Editor|Picker|Panel/.test(open.tagName.getText(sf))
        )
          for (const o of opsOf(el, decls, seen, depth + 1, sf, true)) found.add(o);
      }
    }
    if (id === "me") continue;
    if (OPS.has(id)) found.add(id);
    else if (depth < 4 && !seen.has(id)) {
      if (decls.has(id) && (allowComponents || !/^[A-Z]/.test(id))) {
        seen.add(id);
        for (const o of opsOf(decls.get(id), decls, seen, depth + 1, sf, allowComponents))
          found.add(o);
      } else if (sf && GLOBAL.has(clientOf(sf.fileName) + ":" + id))
        for (const o of GLOBAL.get(clientOf(sf.fileName) + ":" + id)) found.add(o);
    }
  }
  return found;
}

function textOf(sf, node, max = 200) {
  return node.getText(sf).replace(/\s+/g, " ").slice(0, max);
}

function labelOf(sf, el) {
  const attrs = el.openingElement?.attributes ?? el.attributes;
  for (const a of attrs?.properties ?? []) {
    if (
      ts.isJsxAttribute(a) &&
      ["label", "aria-label", "title", "accessibilityLabel"].includes(a.name.text) &&
      a.initializer
    ) {
      const v = textOf(sf, a.initializer);
      const key = /t\(\s*["'`]([^"'`]+)["'`]/.exec(v)?.[1];
      return key ? (STRINGS.get(key) ?? key) : v.replace(/^["{]|["}]$/g, "");
    }
  }
  const body = ts.isJsxElement(el) ? el.children.map((c) => textOf(sf, c)).join(" ") : "";
  const keys = [...body.matchAll(/t\(\s*["'`]([^"'`]+)["'`]/g)].map(
    (m) => STRINGS.get(m[1]) ?? m[1],
  );
  if (keys.length) return keys.join(" / ");
  return body.replace(/[{}]/g, "").trim().slice(0, 60);
}

function attrText(sf, el, names) {
  const attrs = (el.openingElement ?? el).attributes.properties;
  const out = {};
  for (const a of attrs)
    if (ts.isJsxAttribute(a) && names.includes(a.name.text) && a.initializer)
      out[a.name.text] = textOf(sf, a.initializer, 300);
  return out;
}

/** Conditions that surround the element, innermost last. */
function conditions(sf, el) {
  const conds = [];
  let child = el;
  for (let n = el.parent; n; child = n, n = n.parent) {
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      n.right === child
    )
      conds.push(textOf(sf, n.left, 300));
    else if (ts.isConditionalExpression(n) && (n.whenTrue === child || n.whenFalse === child))
      conds.push((n.whenTrue === child ? "" : "!") + textOf(sf, n.condition, 300));
    else if (ts.isIfStatement(n) && (n.thenStatement === child || n.elseStatement === child))
      conds.push((n.thenStatement === child ? "" : "!") + textOf(sf, n.expression, 300));
    else if (
      (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) &&
      COND_WRAPPERS.has((n.openingElement ?? n).tagName.getText(sf))
    )
      conds.push(
        `<${(n.openingElement ?? n).tagName.getText(sf)} ${Object.values(attrText(sf, n, ["permission", "when"])).join(" ")}>`,
      );
    if (ts.isFunctionLike(n) && n.body && ts.isBlock(n.body)) {
      // Early returns before the element in this function body (a guard of the whole screen).
      for (const st of n.body.statements) {
        if (st.getEnd() > el.getStart()) break;
        if (
          ts.isIfStatement(st) &&
          /return|NotFound|Forbidden/.test(st.thenStatement.getText(sf).slice(0, 120)) &&
          !/isLoading|isPending|\.error\b|skeleton/i.test(st.expression.getText(sf))
        )
          conds.push("early-return unless !(" + textOf(sf, st.expression, 300) + ")");
      }
    }
  }
  return conds.reverse();
}

const consts = new WeakMap();
function constMap(sf) {
  if (!consts.has(sf)) {
    const m = new Map();
    const attrsByName = new Map();
    (function visit(n) {
      if (
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        n.initializer &&
        !ts.isFunctionLike(n.initializer)
      )
        m.set(n.name.text, textOf(sf, n.initializer, 400));
      if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer)
        for (const e of n.name.elements) m.set(e.name.getText(sf), textOf(sf, n.initializer, 400));
      if (
        ts.isJsxAttribute(n) &&
        n.initializer &&
        ts.isJsxExpression(n.initializer) &&
        n.initializer.expression
      ) {
        const prev = attrsByName.get(n.name.text) ?? [];
        prev.push(textOf(sf, n.initializer.expression, 300));
        attrsByName.set(n.name.text, prev);
      }
      ts.forEachChild(n, visit);
    })(sf);
    for (const [k, v] of attrsByName) if (!m.has(k)) m.set(k, v.join(" || "));
    consts.set(sf, m);
  }
  return consts.get(sf);
}

/** Expands identifiers of the conditions one or two levels through local constants and props. */
function expand(sf, conds, file) {
  const m = constMap(sf);
  let text = conds.join(" ## ");
  const seen = new Set();
  for (let round = 0; round < 3; round++) {
    for (const id of new Set(text.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g) ?? [])) {
      if (seen.has(id) || !m.has(id)) continue;
      const v = m.get(id);
      if (HELPERS.test(v) || /\.can_|can_[a-z]/.test(v) || /\bmay[A-Z]|\bcan[A-Z]/.test(v)) {
        seen.add(id);
        text += " ## " + id + "=" + v;
      }
    }
  }
  for (const g of FILE_GUARDS.get(file) ?? []) text += " ## file-guard " + g;
  for (const m of text.matchAll(/\.([A-Za-z_][A-Za-z0-9_]*)/g))
    if (
      PROPS.has(m[1]) &&
      (clientOf(file) === "mobile" || /^(can|may|has|show|is|allow)[A-Z]/.test(m[1]))
    )
      text += " ## prop " + m[1] + "=" + [...PROPS.get(m[1])].map((c) => `"${c}"`).join(",");
  return text;
}

function summarize(condText) {
  const codes = new Set(
    [...condText.matchAll(/["'`]([a-z_]+(?:\.[a-z_-]+){2,3})["'`]/g)].map((m) => m[1]),
  );
  const flags = new Set([...condText.matchAll(/\bcan_[a-z_]+/g)].map((m) => m[0]));
  const scoped = /canFor\(|canEverywhere\(|reachesOthers\(|isOwner\(/.test(condText);
  const modules = /moduleOn\(|featureOn\(|\.modules\b|features\b|\bon\b/.test(condText);
  const status = /\.status\b|status ===|state ===|\.state\b|isDraft|isOpen|\.open\b/.test(condText);
  return { codes: [...codes], flags: [...flags], scoped, modules, status };
}

function classify(rec) {
  const { ops, cond } = rec;
  if (!ops.length) return rec.link ? "LINK" : "NO-API";
  const rules = ops.map((o) => OPS.get(o));
  const needs = [...new Set(rules.map((r) => r.permission).filter(Boolean))];
  const authOnly = rules.every((r) => !r.permission);
  const recordScoped = rules.some(
    (r) => /\{[a-z_]*id\}/.test(r.path) && r.permission && !SCOPES[r.permission]?.org_only,
  );
  if (cond.flags.length) return "OK-flag";
  const matched = needs.filter((c) => cond.codes.includes(c));
  if (authOnly) return cond.codes.length || cond.modules ? "OK" : rec.hasCond ? "OK" : "OK-auth";
  if (!rec.hasCond) return "MISSING";
  if (!cond.codes.length) return cond.modules ? "WEAK-module-only" : "WEAK-no-permission";
  if (!matched.length) return "MISMATCH";
  if (recordScoped && !cond.scoped && !cond.flags.length) return "WEAK-scope";
  if (cond.status) return "OK-check-state";
  return "OK";
}

function mutates(ops) {
  return ops.some((o) => OPS.get(o).method !== "GET");
}

function scan(client, files) {
  const rows = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const { sf } = parse(file);
    if (!/\.tsx$/.test(file)) continue;
    const decls = declarations(sf);
    (function visit(n) {
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
        const open = n.openingElement ?? n;
        const tag = open.tagName.getText(sf);
        const attrs = attrText(sf, n, [
          "onClick",
          "onPress",
          "onSelect",
          "onSubmit",
          "to",
          "href",
          "disabled",
          "onValueChange",
          "onConfirm",
          "onDrop",
          "type",
        ]);
        const handler = [
          "onClick",
          "onPress",
          "onSelect",
          "onConfirm",
          "onDrop",
          "onValueChange",
          "onSubmit",
        ]
          .map((k) => attrs[k])
          .find(Boolean);
        const target = attrs.to ?? attrs.href;
        const isLink =
          (tag === "Link" || tag === "a") && target && /(\/new|\/edit|new`|edit`)/.test(target);
        const isAction = ACTION_TAGS.has(tag) || isLink;
        if (
          isAction &&
          !(tag === "button" && attrs.type?.includes("tab")) &&
          !(tag === "Pressable" && !handler)
        ) {
          const handlerNode = (() => {
            const a = open.attributes.properties.find(
              (p) =>
                ts.isJsxAttribute(p) &&
                ["onClick", "onPress", "onSelect", "onConfirm", "onDrop", "onSubmit"].includes(
                  p.name.text,
                ),
            );
            return a?.initializer;
          })();
          const ops = handlerNode
            ? [...opsOf(handlerNode, decls, new Set(), 0, sf)].filter((o) => o !== "me")
            : [];
          const conds = conditions(sf, n);
          const expanded = expand(sf, conds, file);
          const cond = summarize(expanded);
          const rec = {
            client,
            file: rel,
            line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
            tag,
            label: labelOf(sf, n) || (target ? `-> ${target}` : ""),
            handler: handler?.slice(0, 80) ?? null,
            link: target ?? null,
            ops,
            server: ops.map(
              (o) =>
                `${OPS.get(o).method} ${OPS.get(o).path} [${OPS.get(o).access}]${OPS.get(o).feature ? " feature=" + OPS.get(o).feature : ""}`,
            ),
            mutating: mutates(ops),
            hasCond: conds.length > 0,
            conds: conds.slice(-4),
            disabled: attrs.disabled ?? null,
            cond,
          };
          rec.inDialog = (() => {
            for (let a = n.parent; a; a = a.parent) {
              if (
                (ts.isJsxElement(a) || ts.isJsxSelfClosingElement(a)) &&
                /^(Dialog|ConfirmDialog|Sheet|Modal|BottomSheet|Picker)$/.test(
                  (a.openingElement ?? a).tagName.getText(sf),
                )
              )
                return true;
              if (
                ts.isFunctionLike(a) &&
                a.parameters.some((p) => /onClose|onDismiss|onCancel/.test(p.getText(sf)))
              )
                return true;
            }
            return false;
          })();
          rec.class = classify(rec);
          if (rec.inDialog && rec.class.startsWith("MISSING")) rec.class = "IN-DIALOG";
          rows.push(rec);
        }
      }
      ts.forEachChild(n, visit);
    })(sf);
  }
  return rows;
}

const ALL = [...CLIENTS.web, ...CLIENTS.mobile];
buildGlobal(ALL);
buildProps(ALL);
buildGuards(ALL);
const rows = [...scan("web", CLIENTS.web), ...scan("mobile", CLIENTS.mobile)];
fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
const counts = {};
for (const r of rows)
  counts[`${r.client} ${r.class}`] = (counts[`${r.client} ${r.class}`] ?? 0) + 1;
console.log(`${rows.length} action controls -> ${OUT}`);
console.log(JSON.stringify(counts, null, 1));
