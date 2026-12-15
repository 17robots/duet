#!/usr/bin/env node
/**
 * Static Temporal Dead Zone (TDZ) & SolidJS reactive forward-reference guard.
 *
 * Parses every .ts / .tsx file under web/src/ with the TypeScript compiler AST
 * and detects:
 *   1. Direct synchronous references to block-scoped `const` / `let` / `class`
 *      bindings declared later in the same scope (including inside SolidJS 2.0
 *      synchronous setup callbacks: `createEffect` arg 0, `createRenderEffect`,
 *      `createTrackedEffect`, `createSignal(fn)`, `createStore(fn)`, `untrack`,
 *      `batch`, `createRoot`, IIFEs, and synchronous array HOFs).
 *   2. Transitive synchronous TDZ hazards: synchronous code or a SolidJS
 *      setup callback at statement `i` calling a local helper or `createMemo`
 *      that synchronously reads a `const` / `let` / `class` declared at `j > i`.
 *   3. Forward references inside any `createMemo(...)` body to a `const` / `let`
 *      / `class` declared later in the same scope (a latent TDZ trap whenever
 *      any earlier effect or render path reads the memo).
 *
 * Exit code 0 if clean, 1 if any TDZ hazard is detected.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const webSrcDir = path.join(repoRoot, "web", "src");

const require = createRequire(import.meta.url);
const ts = require(path.join(repoRoot, "web", "node_modules", "typescript"));

const SYNC_ARRAY_METHODS = new Set([
  "map",
  "filter",
  "forEach",
  "some",
  "every",
  "find",
  "findIndex",
  "flatMap",
  "reduce",
  "reduceRight",
  "sort",
]);

/**
 * Which callback argument indices of a call expression execute synchronously
 * when the call itself executes.
 */
function syncCallbackArgIndices(callExpr) {
  const expr = callExpr.expression;
  if (ts.isIdentifier(expr)) {
    const name = expr.text;
    if (
      name === "createEffect" ||
      name === "createTrackedEffect" ||
      name === "createComputed" ||
      name === "createSignal" ||
      name === "createStore" ||
      name === "untrack" ||
      name === "batch" ||
      name === "createRoot"
    ) {
      return [0];
    }
    if (name === "createRenderEffect") {
      return [0, 1];
    }
    if (name === "createMemo") {
      // Memo bodies are evaluated lazily on read, NOT synchronously at definition
      // time; however we check memo bodies separately for forward refs and
      // include them in the transitive call graph when called synchronously.
      return [];
    }
  } else if (ts.isPropertyAccessExpression(expr)) {
    if (SYNC_ARRAY_METHODS.has(expr.name.text)) {
      return [0];
    }
  }
  return [];
}

function isFunctionLike(node) {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

function collectBindingNames(nameNode, out) {
  if (!nameNode) return;
  if (ts.isIdentifier(nameNode)) {
    out.push(nameNode.text);
  } else if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
    for (const el of nameNode.elements) {
      if (ts.isBindingElement(el)) {
        collectBindingNames(el.name, out);
      }
    }
  }
}

function isTypePosition(node) {
  let cur = node;
  while (cur && cur.parent) {
    const p = cur.parent;
    if (
      ts.isTypeNode(p) ||
      ts.isTypeAliasDeclaration(p) ||
      ts.isInterfaceDeclaration(p) ||
      ts.isTypeParameterDeclaration(p) ||
      ts.isHeritageClause(p)
    ) {
      return true;
    }
    if (ts.isTypeOfExpression(p) && p.expression === cur) {
      return false;
    }
    // Property name / label / binding declaration name are not value reads
    if (ts.isPropertyAccessExpression(p) && p.name === cur) return true;
    if (ts.isPropertyAssignment(p) && p.name === cur) return true;
    if (ts.isMethodDeclaration(p) && p.name === cur) return true;
    if (ts.isBindingElement(p) && (p.name === cur || p.propertyName === cur)) return true;
    if (ts.isVariableDeclaration(p) && p.name === cur) return true;
    if (ts.isParameter(p) && p.name === cur) return true;
    if (ts.isFunctionDeclaration(p) && p.name === cur) return true;
    if (ts.isClassDeclaration(p) && p.name === cur) return true;
    if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return true;
    if (ts.isJsxAttribute(p) && p.name === cur) return true;
    if (ts.isLabeledStatement(p) && p.label === cur) return true;
    if (ts.isBreakOrContinueStatement(p) && p.label === cur) return true;
    if (ts.isExportSpecifier(p)) return true;
    // Stop climbing once we leave the identifier's immediate parent
    break;
  }
  // Also check if any ancestor is a TypeNode (e.g. `foo as Bar`, `Record<typeof X, Y>` — wait: `typeof X` IS a value query in TS type position, ignore types)
  let anc = node.parent;
  while (anc) {
    if (
      ts.isTypeNode(anc) ||
      ts.isTypeAliasDeclaration(anc) ||
      ts.isInterfaceDeclaration(anc)
    ) {
      return true;
    }
    anc = anc.parent;
  }
  return false;
}

/**
 * Collect identifiers declared directly in a nested block or function scope so
 * shadowed references are ignored when scanning a parent block.
 */
function collectLocalShadows(node, extra = new Set()) {
  const shadows = new Set(extra);
  if (isFunctionLike(node)) {
    if (node.name && ts.isIdentifier(node.name)) shadows.add(node.name.text);
    for (const p of node.parameters || []) {
      const names = [];
      collectBindingNames(p.name, names);
      for (const n of names) shadows.add(n);
    }
  } else if (ts.isCatchClause(node) && node.variableDeclaration) {
    const names = [];
    collectBindingNames(node.variableDeclaration.name, names);
    for (const n of names) shadows.add(n);
  } else if (ts.isForStatement(node) && node.initializer && ts.isVariableDeclarationList(node.initializer)) {
    for (const d of node.initializer.declarations) {
      const names = [];
      collectBindingNames(d.name, names);
      for (const n of names) shadows.add(n);
    }
  } else if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && ts.isVariableDeclarationList(node.initializer)) {
    for (const d of node.initializer.declarations) {
      const names = [];
      collectBindingNames(d.name, names);
      for (const n of names) shadows.add(n);
    }
  }
  if (ts.isBlock(node)) {
    for (const st of node.statements) {
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          const names = [];
          collectBindingNames(d.name, names);
          for (const n of names) shadows.add(n);
        }
      } else if (ts.isFunctionDeclaration(st) && st.name) {
        shadows.add(st.name.text);
      } else if (ts.isClassDeclaration(st) && st.name) {
        shadows.add(st.name.text);
      }
    }
  }
  return shadows;
}

/**
 * Walk synchronously executed expressions inside `rootNode` and record:
 *   - `reads`: Map<name, IdentifierNode> (first occurrence of each referenced identifier)
 *   - `calls`: Map<name, CallExpressionNode> (first synchronous call `name(...)`)
 */
function collectSyncUsage(rootNode, initialShadows = new Set()) {
  const reads = new Map();
  const calls = new Map();

  function visit(node, shadows) {
    if (!node) return;
    if (
      ts.isTypeNode(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isInterfaceDeclaration(node)
    ) {
      return;
    }

    // Do NOT descend into function/method/class bodies unless explicitly invoked below
    if (node !== rootNode && isFunctionLike(node)) {
      return;
    }
    if (node !== rootNode && ts.isClassExpression(node)) {
      return;
    }

    if (ts.isIdentifier(node)) {
      if (!shadows.has(node.text) && !isTypePosition(node)) {
        if (!reads.has(node.text)) {
          reads.set(node.text, node);
        }
      }
      return;
    }

    if (ts.isCallExpression(node)) {
      // Check IIFE: `(() => { ... })()` or `(function() { ... })()`
      let callee = node.expression;
      while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
      if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) {
        const innerShadows = collectLocalShadows(callee, shadows);
        const bodyShadows = ts.isBlock(callee.body)
          ? collectLocalShadows(callee.body, innerShadows)
          : innerShadows;
        visit(callee.body, bodyShadows);
        for (const arg of node.arguments) visit(arg, shadows);
        return;
      }

      // Record direct call `foo(...)`
      if (ts.isIdentifier(node.expression) && !shadows.has(node.expression.text)) {
        if (!calls.has(node.expression.text)) {
          calls.set(node.expression.text, node);
        }
      }

      // Visit callee expression (e.g. `obj.method` or `foo`)
      visit(node.expression, shadows);

      // Visit arguments; for synchronous callback args, descend into the callback body!
      const syncArgIdxs = new Set(syncCallbackArgIndices(node));
      node.arguments.forEach((arg, idx) => {
        if (syncArgIdxs.has(idx) && (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))) {
          const innerShadows = collectLocalShadows(arg, shadows);
          const bodyShadows = ts.isBlock(arg.body)
            ? collectLocalShadows(arg.body, innerShadows)
            : innerShadows;
          visit(arg.body, bodyShadows);
        } else {
          visit(arg, shadows);
        }
      });
      return;
    }

    // Track lexical shadows for nested blocks/loops/catches
    let nextShadows = shadows;
    if (
      node !== rootNode &&
      (ts.isBlock(node) ||
        ts.isCatchClause(node) ||
        ts.isForStatement(node) ||
        ts.isForOfStatement(node) ||
        ts.isForInStatement(node))
    ) {
      nextShadows = collectLocalShadows(node, shadows);
    }

    // Avoid treating `typeof x` as a TDZ read? Actually `typeof x` DOES throw ReferenceError on TDZ `const`/`let` in JS!
    // So visiting normally is strictly accurate.
    ts.forEachChild(node, (child) => visit(child, nextShadows));
  }

  // If rootNode itself is a function-like node, start from its body with its own parameter/block shadows
  if (isFunctionLike(rootNode)) {
    const fnShadows = collectLocalShadows(rootNode, initialShadows);
    const bodyShadows =
      rootNode.body && ts.isBlock(rootNode.body)
        ? collectLocalShadows(rootNode.body, fnShadows)
        : fnShadows;
    if (rootNode.body) visit(rootNode.body, bodyShadows);
  } else {
    visit(rootNode, initialShadows);
  }

  return { reads, calls };
}

function getLineCol(sf, node) {
  const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return { line: line + 1, col: character + 1 };
}

function analyzeStatementList(sf, statements, fileRelPath, violations) {
  // Map<name, { kind: 'tdz' | 'hoisted', stmtIdx: number, declNode: Node, callableBody?: Node, isMemo?: boolean }>
  const decls = new Map();

  for (let i = 0; i < statements.length; i++) {
    const st = statements[i];
    if (ts.isVariableStatement(st)) {
      const flags = st.declarationList.flags;
      const isTdz = Boolean(flags & ts.NodeFlags.Const || flags & ts.NodeFlags.Let);
      for (const d of st.declarationList.declarations) {
        const names = [];
        collectBindingNames(d.name, names);
        let callableBody = null;
        let isMemo = false;
        if (ts.isIdentifier(d.name) && d.initializer) {
          let init = d.initializer;
          while (ts.isParenthesizedExpression(init)) init = init.expression;
          if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
            callableBody = init;
          } else if (
            ts.isCallExpression(init) &&
            ts.isIdentifier(init.expression) &&
            init.expression.text === "createMemo" &&
            init.arguments.length >= 1 &&
            (ts.isArrowFunction(init.arguments[0]) || ts.isFunctionExpression(init.arguments[0]))
          ) {
            callableBody = init.arguments[0];
            isMemo = true;
          }
        }
        for (const name of names) {
          decls.set(name, {
            kind: isTdz ? "tdz" : "hoisted",
            stmtIdx: i,
            declNode: d.name,
            callableBody,
            isMemo,
          });
        }
      }
    } else if (ts.isFunctionDeclaration(st) && st.name) {
      decls.set(st.name.text, {
        kind: "hoisted",
        stmtIdx: i,
        declNode: st.name,
        callableBody: st,
        isMemo: false,
      });
    } else if (ts.isClassDeclaration(st) && st.name) {
      decls.set(st.name.text, {
        kind: "tdz",
        stmtIdx: i,
        declNode: st.name,
        callableBody: null,
        isMemo: false,
      });
    }
  }

  if (decls.size === 0) return;

  // Precompute synchronous usage of every local callable (functions, const arrows, createMemos)
  const callableUsage = new Map();
  for (const [name, info] of decls.entries()) {
    if (info.callableBody) {
      callableUsage.set(name, collectSyncUsage(info.callableBody));
    }
  }

  // Helper: BFS from a starting call/read set at statement index `originIdx` to find
  // any reachable TDZ binding declared at `declIdx > originIdx`.
  function checkTransitive(originIdx, originNode, startCalls, originLabel) {
    const queue = [];
    const visited = new Set();

    for (const [calleeName] of startCalls.entries()) {
      if (callableUsage.has(calleeName) && !visited.has(calleeName)) {
        visited.add(calleeName);
        queue.push({ name: calleeName, chain: [originLabel, calleeName] });
      }
    }

    while (queue.length > 0) {
      const { name, chain } = queue.shift();
      const usage = callableUsage.get(name);
      if (!usage) continue;

      for (const [refName, refNode] of usage.reads.entries()) {
        const target = decls.get(refName);
        if (!target) continue;
        if (target.kind === "tdz" && target.stmtIdx > originIdx) {
          const originPos = getLineCol(sf, originNode);
          const refPos = getLineCol(sf, refNode);
          const declPos = getLineCol(sf, target.declNode);
          violations.push({
            file: fileRelPath,
            line: originPos.line,
            col: originPos.col,
            message:
              `TDZ forward reference via ${chain.join(" -> ")} -> '${refName}': ` +
              `runs synchronously at line ${originPos.line}, reads '${refName}' at line ${refPos.line}, ` +
              `but '${refName}' is not initialized until line ${declPos.line}`,
          });
        }
      }

      for (const [nextCallee] of usage.calls.entries()) {
        if (callableUsage.has(nextCallee) && !visited.has(nextCallee)) {
          visited.add(nextCallee);
          queue.push({ name: nextCallee, chain: [...chain, nextCallee] });
        }
      }
    }
  }

  // Check each statement `i`
  for (let i = 0; i < statements.length; i++) {
    const st = statements[i];
    // Skip function declarations (their bodies are only checked when called synchronously)
    if (ts.isFunctionDeclaration(st)) continue;

    // 1. Direct synchronous usage during execution of statement `i`
    const usage = collectSyncUsage(st);
    for (const [refName, refNode] of usage.reads.entries()) {
      const target = decls.get(refName);
      if (!target) continue;
      // Note: `stmtIdx === i` is also TDZ for self-reference during initializer!
      // Skip self-reference inside a function initializer (those aren't in `usage` because collectSyncUsage skips fn bodies).
      if (target.kind === "tdz" && target.stmtIdx >= i) {
        const refPos = getLineCol(sf, refNode);
        const declPos = getLineCol(sf, target.declNode);
        violations.push({
          file: fileRelPath,
          line: refPos.line,
          col: refPos.col,
          message:
            `Direct synchronous TDZ reference to '${refName}' at line ${refPos.line}:${refPos.col} ` +
            `(declared later at line ${declPos.line})`,
        });
      }
    }

    // 2. Transitive synchronous calls from statement `i` (e.g. createEffect -> memo -> later const)
    if (usage.calls.size > 0) {
      const stPos = getLineCol(sf, st);
      checkTransitive(i, st, usage.calls, `stmt@${stPos.line}`);
    }

    // 3. Also check `createMemo` bodies declared at statement `i` for direct forward refs
    //    so memos never harbor latent TDZ traps if an earlier effect reads them later.
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const info = decls.get(d.name.text);
        if (!info || !info.isMemo) continue;
        const memoUsage = callableUsage.get(d.name.text);
        if (!memoUsage) continue;
        for (const [refName, refNode] of memoUsage.reads.entries()) {
          const target = decls.get(refName);
          if (!target) continue;
          if (target.kind === "tdz" && target.stmtIdx > i) {
            const refPos = getLineCol(sf, refNode);
            const declPos = getLineCol(sf, target.declNode);
            violations.push({
              file: fileRelPath,
              line: refPos.line,
              col: refPos.col,
              message:
                `Memo '${d.name.text}' forward-references '${refName}' at line ${refPos.line}:${refPos.col} ` +
                `(declared later at line ${declPos.line}) — move '${refName}' above '${d.name.text}'`,
            });
          }
        }
        if (memoUsage.calls.size > 0) {
          checkTransitive(i, d.name, memoUsage.calls, `memo '${d.name.text}'`);
        }
      }
    }
  }
}

function analyzeFile(filePath, violations) {
  const src = fs.readFileSync(filePath, "utf8");
  const scriptKind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, scriptKind);
  const rel = path.relative(repoRoot, filePath);

  // Check module top-level statements
  analyzeStatementList(sf, sf.statements, rel, violations);

  // Recursively check every Block in the file (function components, helpers, nested blocks)
  function walk(node) {
    if (ts.isBlock(node)) {
      analyzeStatementList(sf, node.statements, rel, violations);
    }
    ts.forEachChild(node, walk);
  }
  walk(sf);
}

function collectSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
      if (!entry.name.endsWith(".d.ts")) out.push(full);
    }
  }
  return out;
}

const files = collectSourceFiles(webSrcDir).sort();
const violations = [];

const t0 = performance.now();
for (const f of files) {
  analyzeFile(f, violations);
}
const elapsedMs = (performance.now() - t0).toFixed(0);

if (violations.length > 0) {
  console.error(`\n[check-web-tdz] Found ${violations.length} TDZ / forward-reference hazard(s):\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}:${v.col} — ${v.message}`);
  }
  console.error("");
  process.exit(1);
}

console.log(`[check-web-tdz] OK — scanned ${files.length} files in ${elapsedMs}ms (0 TDZ hazards)`);
