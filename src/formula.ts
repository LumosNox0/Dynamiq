// Safe recursive-descent parser and evaluator for complex expressions.
// Avoids eval/Function completely and operates directly on (re, im) pairs.

type Token =
  | { type: "number"; value: number }
  | { type: "ident"; value: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" };

export interface FormulaParams {
  a: number;
  b: number;
  p: number;
}

export const DEFAULT_FORMULA_PARAMS: FormulaParams = { a: 1, b: 0, p: 0.5 };

type ExprNode =
  | { kind: "const"; re: number; im: number }
  | { kind: "var"; name: "z" | "c" | "a" | "b" | "p" }
  | { kind: "neg"; inner: ExprNode }
  | { kind: "bin"; op: "+" | "-" | "*" | "/" | "^"; left: ExprNode; right: ExprNode }
  | { kind: "call"; name: string; args: ExprNode[] };

export interface CompiledFormula {
  source: string;
  eval(zRe: number, zIm: number, cRe: number, cIm: number, params?: FormulaParams): [number, number];
  evalInto(
    zRe: number,
    zIm: number,
    cRe: number,
    cIm: number,
    out: Float64Array | [number, number],
    params?: FormulaParams,
  ): void;
  evalWithDerivatives(
    zRe: number,
    zIm: number,
    cRe: number,
    cIm: number,
    params?: FormulaParams,
  ): { value: [number, number]; dz: [number, number]; dc: [number, number] };
}

const UNARY_FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "sinh",
  "cosh",
  "tanh",
  "exp",
  "ln",
  "log",
  "log10",
  "sqrt",
  "arg",
  "abs",
  "conj",
  "re",
  "im",
]);

const BINARY_FUNCTIONS = new Set(["pow"]);

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === "(") {
      tokens.push({ type: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma" });
      i++;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^") {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let end = i;
      let hasDot = false;
      while (end < input.length && (/[0-9]/.test(input[end]) || (input[end] === "." && !hasDot))) {
        if (input[end] === ".") hasDot = true;
        end++;
      }
      if (end < input.length && (input[end] === "e" || input[end] === "E")) {
        let expEnd = end + 1;
        if (input[expEnd] === "+" || input[expEnd] === "-") expEnd++;
        if (/[0-9]/.test(input[expEnd] ?? "")) {
          while (expEnd < input.length && /[0-9]/.test(input[expEnd])) expEnd++;
          end = expEnd;
        }
      }
      const raw = input.slice(i, end);
      const val = Number(raw);
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid number literal: "${raw}"`);
      }
      tokens.push({ type: "number", value: val });
      i = end;
      continue;
    }

    if (/[a-zA-Z_]/.test(ch)) {
      let end = i;
      while (end < input.length && /[a-zA-Z0-9_]/.test(input[end])) end++;
      tokens.push({ type: "ident", value: input.slice(i, end).toLowerCase() });
      i = end;
      continue;
    }

    throw new Error(`Unexpected character: "${ch}"`);
  }

  return tokens;
}

const MAX_PARSE_DEPTH = 64;

class Parser {
  private readonly tokens: Token[];
  private pos = 0;
  private depth = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private enterDepth(): void {
    if (++this.depth > MAX_PARSE_DEPTH) {
      throw new Error("Formula is too deeply nested.");
    }
  }

  parse(): ExprNode {
    if (this.tokens.length === 0) {
      throw new Error("Formula cannot be empty.");
    }
    const node = this.parseAddSub();
    if (this.pos < this.tokens.length) {
      throw new Error("Unexpected trailing tokens in formula.");
    }
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const tok = this.tokens[this.pos++];
    if (!tok) throw new Error("Unexpected end of formula.");
    return tok;
  }

  private parseAddSub(): ExprNode {
    let left = this.parseMulDiv();
    while (true) {
      const tok = this.peek();
      if (tok?.type === "op" && (tok.value === "+" || tok.value === "-")) {
        this.consume();
        const right = this.parseMulDiv();
        left = { kind: "bin", op: tok.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseMulDiv(): ExprNode {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok?.type === "op" && (tok.value === "*" || tok.value === "/")) {
        this.consume();
        const right = this.parseUnary();
        left = { kind: "bin", op: tok.value, left, right };
      } else if (tok?.type === "ident" || tok?.type === "lparen" || tok?.type === "number") {
        // Support implicit multiplication like `2z` or `z(z+1)`
        const right = this.parseUnary();
        left = { kind: "bin", op: "*", left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): ExprNode {
    this.enterDepth();
    try {
      const tok = this.peek();
      if (tok?.type === "op" && tok.value === "+") {
        this.consume();
        return this.parseUnary();
      }
      if (tok?.type === "op" && tok.value === "-") {
        this.consume();
        return { kind: "neg", inner: this.parseUnary() };
      }
      return this.parsePower();
    } finally {
      this.depth--;
    }
  }

  private parsePower(): ExprNode {
    const base = this.parsePrimary();
    const tok = this.peek();
    if (tok?.type === "op" && tok.value === "^") {
      this.consume();
      // Right-associative exponentiation with unary exponent support (`z^-2`)
      const exponent = this.parseUnary();
      return { kind: "bin", op: "^", left: base, right: exponent };
    }
    return base;
  }

  private parsePrimary(): ExprNode {
    const tok = this.consume();
    if (tok.type === "number") {
      return { kind: "const", re: tok.value, im: 0 };
    }
    if (tok.type === "lparen") {
      this.enterDepth();
      try {
        const expr = this.parseAddSub();
        const close = this.peek();
        if (close?.type !== "rparen") {
          throw new Error('Missing closing ")".');
        }
        this.consume();
        return expr;
      } finally {
        this.depth--;
      }
    }
    if (tok.type === "ident") {
      const name = tok.value;
      if (name === "z" || name === "c" || name === "a" || name === "b" || name === "p") {
        return { kind: "var", name };
      }
      if (name === "i") {
        return { kind: "const", re: 0, im: 1 };
      }
      if (name === "pi") {
        return { kind: "const", re: Math.PI, im: 0 };
      }
      if (name === "e") {
        return { kind: "const", re: Math.E, im: 0 };
      }
      if (UNARY_FUNCTIONS.has(name) || BINARY_FUNCTIONS.has(name)) {
        const next = this.peek();
        if (next?.type !== "lparen") {
          throw new Error(`Expected "(" after function "${name}".`);
        }
        this.consume();
        this.enterDepth();
        try {
          const arg = this.parseAddSub();
          const args = [arg];
          if (BINARY_FUNCTIONS.has(name)) {
            if (this.peek()?.type !== "comma") throw new Error(`Expected comma in "${name}(...)".`);
            this.consume();
            args.push(this.parseAddSub());
          }
          const close = this.peek();
          if (close?.type !== "rparen") {
            throw new Error(`Missing closing ")" in "${name}(...)".`);
          }
          this.consume();
          return { kind: "call", name, args };
        } finally {
          this.depth--;
        }
      }
      throw new Error(`Unknown identifier: "${name}"`);
    }
    throw new Error("Unexpected token in formula.");
  }
}

function evalNode(
  node: ExprNode,
  zRe: number,
  zIm: number,
  cRe: number,
  cIm: number,
  params: FormulaParams = DEFAULT_FORMULA_PARAMS,
): [number, number] {
  switch (node.kind) {
    case "const":
      return [node.re, node.im];
    case "var":
      if (node.name === "z") return [zRe, zIm];
      if (node.name === "c") return [cRe, cIm];
      if (node.name === "a") return [params.a, 0];
      if (node.name === "b") return [params.b, 0];
      return [params.p, 0];
    case "neg": {
      const [ar, ai] = evalNode(node.inner, zRe, zIm, cRe, cIm, params);
      return [-ar, -ai];
    }
    case "bin": {
      const [ar, ai] = evalNode(node.left, zRe, zIm, cRe, cIm, params);
      const [br, bi] = evalNode(node.right, zRe, zIm, cRe, cIm, params);
      switch (node.op) {
        case "+":
          return [ar + br, ai + bi];
        case "-":
          return [ar - br, ai - bi];
        case "*":
          return [ar * br - ai * bi, ar * bi + ai * br];
        case "/": {
          const denom = br * br + bi * bi;
          if (denom === 0) return [NaN, NaN];
          return [(ar * br + ai * bi) / denom, (ai * br - ar * bi) / denom];
        }
        case "^": {
          // Fast paths for common real integer exponents
          if (bi === 0) {
            if (br === 2) return [ar * ar - ai * ai, 2 * ar * ai];
            if (br === 3) {
              const r2 = ar * ar;
              const i2 = ai * ai;
              return [ar * (r2 - 3 * i2), ai * (3 * r2 - i2)];
            }
            if (br === 4) {
              const x2 = ar * ar - ai * ai;
              const y2 = 2 * ar * ai;
              return [x2 * x2 - y2 * y2, 2 * x2 * y2];
            }
            if (br === 0) return [1, 0];
            if (br === 1) return [ar, ai];
          }
          const magSq = ar * ar + ai * ai;
          if (magSq === 0) {
            return br > 0 && bi === 0 ? [0, 0] : [NaN, NaN];
          }
          const lnR = 0.5 * Math.log(magSq);
          const theta = Math.atan2(ai, ar);
          const expRe = br * lnR - bi * theta;
          const expIm = br * theta + bi * lnR;
          const scale = Math.exp(expRe);
          return [scale * Math.cos(expIm), scale * Math.sin(expIm)];
        }
      }
    }
    case "call": {
      if (node.name === "pow") {
        const [ar, ai] = evalNode(node.args[0], zRe, zIm, cRe, cIm, params);
        const [br, bi] = evalNode(node.args[1], zRe, zIm, cRe, cIm, params);
        const magSq = ar * ar + ai * ai;
        if (magSq === 0) {
          return br > 0 && bi === 0 ? [0, 0] : [NaN, NaN];
        }
        const lnR = 0.5 * Math.log(magSq);
        const theta = Math.atan2(ai, ar);
        const expRe = br * lnR - bi * theta;
        const expIm = br * theta + bi * lnR;
        const scale = Math.exp(expRe);
        return [scale * Math.cos(expIm), scale * Math.sin(expIm)];
      }
      const [ar, ai] = evalNode(node.args[0], zRe, zIm, cRe, cIm, params);
      switch (node.name) {
        case "sin":
          return [Math.sin(ar) * Math.cosh(ai), Math.cos(ar) * Math.sinh(ai)];
        case "cos":
          return [Math.cos(ar) * Math.cosh(ai), -Math.sin(ar) * Math.sinh(ai)];
        case "tan": {
          const sr = Math.sin(ar) * Math.cosh(ai);
          const si = Math.cos(ar) * Math.sinh(ai);
          const cr = Math.cos(ar) * Math.cosh(ai);
          const ci = -Math.sin(ar) * Math.sinh(ai);
          const denom = cr * cr + ci * ci;
          if (denom === 0) return [NaN, NaN];
          return [(sr * cr + si * ci) / denom, (si * cr - sr * ci) / denom];
        }
        case "sinh":
          return [Math.sinh(ar) * Math.cos(ai), Math.cosh(ar) * Math.sin(ai)];
        case "cosh":
          return [Math.cosh(ar) * Math.cos(ai), Math.sinh(ar) * Math.sin(ai)];
        case "tanh": {
          const denom = Math.cosh(2 * ar) + Math.cos(2 * ai);
          if (denom === 0) return [NaN, NaN];
          return [Math.sinh(2 * ar) / denom, Math.sin(2 * ai) / denom];
        }
        case "exp": {
          const ea = Math.exp(ar);
          return [ea * Math.cos(ai), ea * Math.sin(ai)];
        }
        case "ln":
        case "log": {
          const magSq = ar * ar + ai * ai;
          if (magSq === 0) return [NaN, NaN];
          return [0.5 * Math.log(magSq), Math.atan2(ai, ar)];
        }
        case "log10": {
          const magSq = ar * ar + ai * ai;
          if (magSq === 0) return [NaN, NaN];
          const ln10 = Math.log(10);
          return [0.5 * Math.log(magSq) / ln10, Math.atan2(ai, ar) / ln10];
        }
        case "sqrt": {
          const r = Math.hypot(ar, ai);
          const u = Math.sqrt((r + ar) * 0.5);
          const v = (ai < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (r - ar) * 0.5));
          return [u, v];
        }
        case "arg":
          return [Math.atan2(ai, ar), 0];
        case "abs":
          return [Math.hypot(ar, ai), 0];
        case "conj":
          return [ar, -ai];
        case "re":
          return [ar, 0];
        case "im":
          return [ai, 0];
        default:
          return [NaN, NaN];
      }
    }
  }
}

type C2 = [number, number];

function cmul(a: C2, b: C2): C2 {
  return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
}
function cdiv(a: C2, b: C2): C2 {
  const denom = b[0] * b[0] + b[1] * b[1];
  if (denom === 0) return [NaN, NaN];
  return [(a[0] * b[0] + a[1] * b[1]) / denom, (a[1] * b[0] - a[0] * b[1]) / denom];
}
function cadd(a: C2, b: C2): C2 {
  return [a[0] + b[0], a[1] + b[1]];
}
function csub(a: C2, b: C2): C2 {
  return [a[0] - b[0], a[1] - b[1]];
}
function cneg(a: C2): C2 {
  return [-a[0], -a[1]];
}
function cexp(a: C2): C2 {
  const ea = Math.exp(a[0]);
  return [ea * Math.cos(a[1]), ea * Math.sin(a[1])];
}
function clog(a: C2): C2 {
  const magSq = a[0] * a[0] + a[1] * a[1];
  if (magSq === 0) return [NaN, NaN];
  return [0.5 * Math.log(magSq), Math.atan2(a[1], a[0])];
}
function csqrt(a: C2): C2 {
  const r = Math.hypot(a[0], a[1]);
  const u = Math.sqrt((r + a[0]) * 0.5);
  const v = (a[1] < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (r - a[0]) * 0.5));
  return [u, v];
}
function csin(a: C2): C2 {
  return [Math.sin(a[0]) * Math.cosh(a[1]), Math.cos(a[0]) * Math.sinh(a[1])];
}
function ccos(a: C2): C2 {
  return [Math.cos(a[0]) * Math.cosh(a[1]), -Math.sin(a[0]) * Math.sinh(a[1])];
}
function csinh(a: C2): C2 {
  return [Math.sinh(a[0]) * Math.cos(a[1]), Math.cosh(a[0]) * Math.sin(a[1])];
}
function ccosh(a: C2): C2 {
  return [Math.cosh(a[0]) * Math.cos(a[1]), Math.sinh(a[0]) * Math.sin(a[1])];
}
function ctanh(a: C2): C2 {
  const denom = Math.cosh(2 * a[0]) + Math.cos(2 * a[1]);
  if (denom === 0) return [NaN, NaN];
  return [Math.sinh(2 * a[0]) / denom, Math.sin(2 * a[1]) / denom];
}
function cpow(a: C2, b: C2): C2 {
  const magSq = a[0] * a[0] + a[1] * a[1];
  if (magSq === 0) {
    return b[0] > 0 && b[1] === 0 ? [0, 0] : [NaN, NaN];
  }
  const lnR = 0.5 * Math.log(magSq);
  const theta = Math.atan2(a[1], a[0]);
  const expRe = b[0] * lnR - b[1] * theta;
  const expIm = b[0] * theta + b[1] * lnR;
  const scale = Math.exp(expRe);
  return [scale * Math.cos(expIm), scale * Math.sin(expIm)];
}

interface DerivResult {
  v: C2;
  dz: C2;
  dc: C2;
}

function powDeriv(a: DerivResult, b: DerivResult): DerivResult {
  const bConstReal = b.v[1] === 0 && b.dz[0] === 0 && b.dz[1] === 0 && b.dc[0] === 0 && b.dc[1] === 0;
  if (bConstReal) {
    const n = b.v[0];
    if (n === 0) return { v: [1, 0], dz: [0, 0], dc: [0, 0] };
    if (n === 1) return { v: a.v, dz: a.dz, dc: a.dc };
    if (n === 2) {
      const twoA: C2 = [2 * a.v[0], 2 * a.v[1]];
      return { v: cmul(a.v, a.v), dz: cmul(twoA, a.dz), dc: cmul(twoA, a.dc) };
    }
    if (n === 3) {
      const a2 = cmul(a.v, a.v);
      const threeA2: C2 = [3 * a2[0], 3 * a2[1]];
      return { v: cmul(a2, a.v), dz: cmul(threeA2, a.dz), dc: cmul(threeA2, a.dc) };
    }
    if (n === 4) {
      const a2 = cmul(a.v, a.v);
      const a3 = cmul(a2, a.v);
      const fourA3: C2 = [4 * a3[0], 4 * a3[1]];
      return { v: cmul(a2, a2), dz: cmul(fourA3, a.dz), dc: cmul(fourA3, a.dc) };
    }
    if (a.v[0] === 0 && a.v[1] === 0 && Number.isInteger(n) && n > 4) {
      return { v: [0, 0], dz: [0, 0], dc: [0, 0] };
    }
  }
  const v = cpow(a.v, b.v);
  const lnA = clog(a.v);
  const aInv = cdiv([1, 0], a.v);
  const termZ = cadd(cmul(b.dz, lnA), cmul(b.v, cmul(a.dz, aInv)));
  const termC = cadd(cmul(b.dc, lnA), cmul(b.v, cmul(a.dc, aInv)));
  return { v, dz: cmul(v, termZ), dc: cmul(v, termC) };
}

function evalNodeDeriv(
  node: ExprNode,
  zRe: number,
  zIm: number,
  cRe: number,
  cIm: number,
  params: FormulaParams = DEFAULT_FORMULA_PARAMS,
): DerivResult {
  switch (node.kind) {
    case "const":
      return { v: [node.re, node.im], dz: [0, 0], dc: [0, 0] };
    case "var":
      if (node.name === "z") return { v: [zRe, zIm], dz: [1, 0], dc: [0, 0] };
      if (node.name === "c") return { v: [cRe, cIm], dz: [0, 0], dc: [1, 0] };
      if (node.name === "a") return { v: [params.a, 0], dz: [0, 0], dc: [0, 0] };
      if (node.name === "b") return { v: [params.b, 0], dz: [0, 0], dc: [0, 0] };
      return { v: [params.p, 0], dz: [0, 0], dc: [0, 0] };
    case "neg": {
      const inner = evalNodeDeriv(node.inner, zRe, zIm, cRe, cIm, params);
      return { v: cneg(inner.v), dz: cneg(inner.dz), dc: cneg(inner.dc) };
    }
    case "bin": {
      const a = evalNodeDeriv(node.left, zRe, zIm, cRe, cIm, params);
      const b = evalNodeDeriv(node.right, zRe, zIm, cRe, cIm, params);
      switch (node.op) {
        case "+":
          return { v: cadd(a.v, b.v), dz: cadd(a.dz, b.dz), dc: cadd(a.dc, b.dc) };
        case "-":
          return { v: csub(a.v, b.v), dz: csub(a.dz, b.dz), dc: csub(a.dc, b.dc) };
        case "*":
          return {
            v: cmul(a.v, b.v),
            dz: cadd(cmul(a.dz, b.v), cmul(a.v, b.dz)),
            dc: cadd(cmul(a.dc, b.v), cmul(a.v, b.dc)),
          };
        case "/": {
          const bSq = cmul(b.v, b.v);
          return {
            v: cdiv(a.v, b.v),
            dz: cdiv(csub(cmul(a.dz, b.v), cmul(a.v, b.dz)), bSq),
            dc: cdiv(csub(cmul(a.dc, b.v), cmul(a.v, b.dc)), bSq),
          };
        }
        case "^": {
          return powDeriv(a, b);
        }
      }
    }
    case "call": {
      if (node.name === "pow") {
        const a = evalNodeDeriv(node.args[0], zRe, zIm, cRe, cIm, params);
        const b = evalNodeDeriv(node.args[1], zRe, zIm, cRe, cIm, params);
        return powDeriv(a, b);
      }
      const a = evalNodeDeriv(node.args[0], zRe, zIm, cRe, cIm, params);
      switch (node.name) {
        case "sin":
          return { v: csin(a.v), dz: cmul(ccos(a.v), a.dz), dc: cmul(ccos(a.v), a.dc) };
        case "cos":
          return { v: ccos(a.v), dz: cmul(cneg(csin(a.v)), a.dz), dc: cmul(cneg(csin(a.v)), a.dc) };
        case "tan": {
          const cv = ccos(a.v);
          const secSq = cdiv([1, 0], cmul(cv, cv));
          return { v: cdiv(csin(a.v), cv), dz: cmul(secSq, a.dz), dc: cmul(secSq, a.dc) };
        }
        case "sinh":
          return { v: csinh(a.v), dz: cmul(ccosh(a.v), a.dz), dc: cmul(ccosh(a.v), a.dc) };
        case "cosh":
          return { v: ccosh(a.v), dz: cmul(csinh(a.v), a.dz), dc: cmul(csinh(a.v), a.dc) };
        case "tanh": {
          const v = ctanh(a.v);
          const sechSq = csub([1, 0], cmul(v, v));
          return { v, dz: cmul(sechSq, a.dz), dc: cmul(sechSq, a.dc) };
        }
        case "exp": {
          const v = cexp(a.v);
          return { v, dz: cmul(v, a.dz), dc: cmul(v, a.dc) };
        }
        case "ln":
        case "log": {
          const aInv = cdiv([1, 0], a.v);
          return { v: clog(a.v), dz: cmul(aInv, a.dz), dc: cmul(aInv, a.dc) };
        }
        case "log10": {
          const aInv = cdiv([1, 0], a.v);
          const invLn10: C2 = [1 / Math.log(10), 0];
          const scaled = cmul(aInv, invLn10);
          const lnV = clog(a.v);
          return {
            v: [lnV[0] / Math.log(10), lnV[1] / Math.log(10)],
            dz: cmul(scaled, a.dz),
            dc: cmul(scaled, a.dc),
          };
        }
        case "sqrt": {
          const v = csqrt(a.v);
          const denom = cmul([2, 0], v);
          const inv = cdiv([1, 0], denom);
          return { v, dz: cmul(inv, a.dz), dc: cmul(inv, a.dc) };
        }
        case "arg":
          return { v: [Math.atan2(a.v[1], a.v[0]), 0], dz: [0, 0], dc: [0, 0] };
        case "abs":
          return { v: [Math.hypot(a.v[0], a.v[1]), 0], dz: [0, 0], dc: [0, 0] };
        case "conj":
          return { v: [a.v[0], -a.v[1]], dz: [0, 0], dc: [0, 0] };
        case "re":
          return { v: [a.v[0], 0], dz: [0, 0], dc: [0, 0] };
        case "im":
          return { v: [a.v[1], 0], dz: [0, 0], dc: [0, 0] };
        default:
          return { v: [NaN, NaN], dz: [0, 0], dc: [0, 0] };
      }
    }
  }
}

// Flat register bytecode VM (zero eval/Function, zero heap allocation per call)
const enum Op {
  NEG = 1,
  ADD = 2,
  SUB = 3,
  MUL = 4,
  DIV = 5,
  POW = 6,
  POW2 = 7,
  POW3 = 8,
  POW4 = 9,
  SIN = 10,
  COS = 11,
  TAN = 12,
  SINH = 13,
  COSH = 14,
  TANH = 15,
  EXP = 16,
  LN = 17,
  LOG10 = 18,
  SQRT = 19,
  ARG = 20,
  ABS = 21,
  CONJ = 22,
  RE = 23,
  IM = 24,
}

const REG_Z = 0;
const REG_C = 1;
const REG_A = 2;
const REG_B = 3;
const REG_P = 4;
const LN10 = Math.log(10);
const INV_LN10 = 1 / LN10;

interface BytecodeProgram {
  ops: Int32Array; // stride 4: [op, dst, arg1, arg2]
  regRe: Float64Array;
  regIm: Float64Array;
  resultReg: number;
}

function foldConstants(node: ExprNode): ExprNode {
  if (node.kind === "const" || node.kind === "var") return node;
  if (node.kind === "neg") {
    const inner = foldConstants(node.inner);
    if (inner.kind === "const") return { kind: "const", re: -inner.re, im: -inner.im };
    return { kind: "neg", inner };
  }
  if (node.kind === "bin") {
    const left = foldConstants(node.left);
    const right = foldConstants(node.right);
    if (left.kind === "const" && right.kind === "const") {
      const [re, im] = evalNode({ kind: "bin", op: node.op, left, right }, 0, 0, 0, 0, DEFAULT_FORMULA_PARAMS);
      if (Number.isFinite(re) && Number.isFinite(im)) {
        return { kind: "const", re, im };
      }
    }
    return { kind: "bin", op: node.op, left, right };
  }
  const args = node.args.map(foldConstants);
  if (args.every((a) => a.kind === "const")) {
    const [re, im] = evalNode({ kind: "call", name: node.name, args }, 0, 0, 0, 0, DEFAULT_FORMULA_PARAMS);
    if (Number.isFinite(re) && Number.isFinite(im)) {
      return { kind: "const", re, im };
    }
  }
  return { kind: "call", name: node.name, args };
}

function compileBytecode(ast: ExprNode): BytecodeProgram {
  const folded = foldConstants(ast);
  const opsList: number[] = [];
  const initRe: number[] = [0, 0, DEFAULT_FORMULA_PARAMS.a, DEFAULT_FORMULA_PARAMS.b, DEFAULT_FORMULA_PARAMS.p];
  const initIm: number[] = [0, 0, 0, 0, 0];

  const allocConst = (re: number, im: number): number => {
    for (let i = 5; i < initRe.length; i++) {
      if (Object.is(initRe[i], re) && Object.is(initIm[i], im)) return i;
    }
    const idx = initRe.length;
    initRe.push(re);
    initIm.push(im);
    return idx;
  };

  const allocTemp = (): number => {
    const idx = initRe.length;
    initRe.push(0);
    initIm.push(0);
    return idx;
  };

  const emit = (op: Op, arg1: number, arg2 = 0): number => {
    const dst = allocTemp();
    opsList.push(op, dst, arg1, arg2);
    return dst;
  };

  const compileNode = (node: ExprNode): number => {
    if (node.kind === "const") return allocConst(node.re, node.im);
    if (node.kind === "var") {
      if (node.name === "z") return REG_Z;
      if (node.name === "c") return REG_C;
      if (node.name === "a") return REG_A;
      if (node.name === "b") return REG_B;
      return REG_P;
    }
    if (node.kind === "neg") {
      return emit(Op.NEG, compileNode(node.inner));
    }
    if (node.kind === "bin") {
      const l = compileNode(node.left);
      if (node.op === "^" && node.right.kind === "const" && node.right.im === 0) {
        const exp = node.right.re;
        if (exp === 0) return allocConst(1, 0);
        if (exp === 1) return l;
        if (exp === 2) return emit(Op.POW2, l);
        if (exp === 3) return emit(Op.POW3, l);
        if (exp === 4) return emit(Op.POW4, l);
      }
      const r = compileNode(node.right);
      switch (node.op) {
        case "+": return emit(Op.ADD, l, r);
        case "-": return emit(Op.SUB, l, r);
        case "*": return emit(Op.MUL, l, r);
        case "/": return emit(Op.DIV, l, r);
        case "^": return emit(Op.POW, l, r);
      }
    }
    if (node.name === "pow") {
      const l = compileNode(node.args[0]);
      if (node.args[1].kind === "const" && node.args[1].im === 0) {
        const exp = node.args[1].re;
        if (exp === 0) return allocConst(1, 0);
        if (exp === 1) return l;
        if (exp === 2) return emit(Op.POW2, l);
        if (exp === 3) return emit(Op.POW3, l);
        if (exp === 4) return emit(Op.POW4, l);
      }
      const r = compileNode(node.args[1]);
      return emit(Op.POW, l, r);
    }
    const a = compileNode(node.args[0]);
    switch (node.name) {
      case "sin": return emit(Op.SIN, a);
      case "cos": return emit(Op.COS, a);
      case "tan": return emit(Op.TAN, a);
      case "sinh": return emit(Op.SINH, a);
      case "cosh": return emit(Op.COSH, a);
      case "tanh": return emit(Op.TANH, a);
      case "exp": return emit(Op.EXP, a);
      case "ln":
      case "log": return emit(Op.LN, a);
      case "log10": return emit(Op.LOG10, a);
      case "sqrt": return emit(Op.SQRT, a);
      case "arg": return emit(Op.ARG, a);
      case "abs": return emit(Op.ABS, a);
      case "conj": return emit(Op.CONJ, a);
      case "re": return emit(Op.RE, a);
      case "im": return emit(Op.IM, a);
      default: return allocConst(NaN, NaN);
    }
  };

  const resultReg = compileNode(folded);
  return {
    ops: new Int32Array(opsList),
    regRe: new Float64Array(initRe),
    regIm: new Float64Array(initIm),
    resultReg,
  };
}

function execBytecode(
  prog: BytecodeProgram,
  zRe: number,
  zIm: number,
  cRe: number,
  cIm: number,
  params: FormulaParams,
): void {
  const { ops, regRe, regIm } = prog;
  regRe[REG_Z] = zRe;
  regIm[REG_Z] = zIm;
  regRe[REG_C] = cRe;
  regIm[REG_C] = cIm;
  regRe[REG_A] = params.a;
  regRe[REG_B] = params.b;
  regRe[REG_P] = params.p;

  const len = ops.length;
  for (let pc = 0; pc < len; pc += 4) {
    const op = ops[pc];
    const dst = ops[pc + 1];
    const a = ops[pc + 2];
    const ar = regRe[a];
    const ai = regIm[a];
    switch (op) {
      case Op.ADD: {
        const b = ops[pc + 3];
        regRe[dst] = ar + regRe[b];
        regIm[dst] = ai + regIm[b];
        break;
      }
      case Op.SUB: {
        const b = ops[pc + 3];
        regRe[dst] = ar - regRe[b];
        regIm[dst] = ai - regIm[b];
        break;
      }
      case Op.MUL: {
        const b = ops[pc + 3];
        const br = regRe[b];
        const bi = regIm[b];
        regRe[dst] = ar * br - ai * bi;
        regIm[dst] = ar * bi + ai * br;
        break;
      }
      case Op.DIV: {
        const b = ops[pc + 3];
        const br = regRe[b];
        const bi = regIm[b];
        const denom = br * br + bi * bi;
        if (denom === 0) {
          regRe[dst] = NaN;
          regIm[dst] = NaN;
        } else {
          const inv = 1 / denom;
          regRe[dst] = (ar * br + ai * bi) * inv;
          regIm[dst] = (ai * br - ar * bi) * inv;
        }
        break;
      }
      case Op.POW2:
        regRe[dst] = ar * ar - ai * ai;
        regIm[dst] = 2 * ar * ai;
        break;
      case Op.POW3: {
        const r2 = ar * ar;
        const i2 = ai * ai;
        regRe[dst] = ar * (r2 - 3 * i2);
        regIm[dst] = ai * (3 * r2 - i2);
        break;
      }
      case Op.POW4: {
        const x2 = ar * ar - ai * ai;
        const y2 = 2 * ar * ai;
        regRe[dst] = x2 * x2 - y2 * y2;
        regIm[dst] = 2 * x2 * y2;
        break;
      }
      case Op.NEG:
        regRe[dst] = -ar;
        regIm[dst] = -ai;
        break;
      case Op.POW: {
        const b = ops[pc + 3];
        const br = regRe[b];
        const bi = regIm[b];
        if (bi === 0) {
          if (br === 2) {
            regRe[dst] = ar * ar - ai * ai;
            regIm[dst] = 2 * ar * ai;
            break;
          }
          if (br === 3) {
            const r2 = ar * ar;
            const i2 = ai * ai;
            regRe[dst] = ar * (r2 - 3 * i2);
            regIm[dst] = ai * (3 * r2 - i2);
            break;
          }
          if (br === 4) {
            const x2 = ar * ar - ai * ai;
            const y2 = 2 * ar * ai;
            regRe[dst] = x2 * x2 - y2 * y2;
            regIm[dst] = 2 * x2 * y2;
            break;
          }
          if (br === 0) { regRe[dst] = 1; regIm[dst] = 0; break; }
          if (br === 1) { regRe[dst] = ar; regIm[dst] = ai; break; }
        }
        const magSq = ar * ar + ai * ai;
        if (magSq === 0) {
          if (br > 0 && bi === 0) { regRe[dst] = 0; regIm[dst] = 0; }
          else { regRe[dst] = NaN; regIm[dst] = NaN; }
        } else {
          const lnR = 0.5 * Math.log(magSq);
          const theta = Math.atan2(ai, ar);
          const expRe = br * lnR - bi * theta;
          const expIm = br * theta + bi * lnR;
          const s = Math.exp(expRe);
          regRe[dst] = s * Math.cos(expIm);
          regIm[dst] = s * Math.sin(expIm);
        }
        break;
      }
      case Op.SIN:
        regRe[dst] = Math.sin(ar) * Math.cosh(ai);
        regIm[dst] = Math.cos(ar) * Math.sinh(ai);
        break;
      case Op.COS:
        regRe[dst] = Math.cos(ar) * Math.cosh(ai);
        regIm[dst] = -Math.sin(ar) * Math.sinh(ai);
        break;
      case Op.TAN: {
        const sa = Math.sin(ar);
        const ca = Math.cos(ar);
        const sh = Math.sinh(ai);
        const ch = Math.cosh(ai);
        const sr = sa * ch;
        const si = ca * sh;
        const cr = ca * ch;
        const ci = -sa * sh;
        const denom = cr * cr + ci * ci;
        if (denom === 0) { regRe[dst] = NaN; regIm[dst] = NaN; }
        else {
          const inv = 1 / denom;
          regRe[dst] = (sr * cr + si * ci) * inv;
          regIm[dst] = (si * cr - sr * ci) * inv;
        }
        break;
      }
      case Op.SINH:
        regRe[dst] = Math.sinh(ar) * Math.cos(ai);
        regIm[dst] = Math.cosh(ar) * Math.sin(ai);
        break;
      case Op.COSH:
        regRe[dst] = Math.cosh(ar) * Math.cos(ai);
        regIm[dst] = Math.sinh(ar) * Math.sin(ai);
        break;
      case Op.TANH: {
        const denom = Math.cosh(2 * ar) + Math.cos(2 * ai);
        if (denom === 0) { regRe[dst] = NaN; regIm[dst] = NaN; }
        else {
          const inv = 1 / denom;
          regRe[dst] = Math.sinh(2 * ar) * inv;
          regIm[dst] = Math.sin(2 * ai) * inv;
        }
        break;
      }
      case Op.EXP: {
        const ea = Math.exp(ar);
        regRe[dst] = ea * Math.cos(ai);
        regIm[dst] = ea * Math.sin(ai);
        break;
      }
      case Op.LN: {
        const magSq = ar * ar + ai * ai;
        if (magSq === 0) { regRe[dst] = NaN; regIm[dst] = NaN; }
        else {
          regRe[dst] = 0.5 * Math.log(magSq);
          regIm[dst] = Math.atan2(ai, ar);
        }
        break;
      }
      case Op.LOG10: {
        const magSq = ar * ar + ai * ai;
        if (magSq === 0) { regRe[dst] = NaN; regIm[dst] = NaN; }
        else {
          regRe[dst] = 0.5 * Math.log(magSq) * INV_LN10;
          regIm[dst] = Math.atan2(ai, ar) * INV_LN10;
        }
        break;
      }
      case Op.SQRT: {
        const r = Math.hypot(ar, ai);
        regRe[dst] = Math.sqrt((r + ar) * 0.5);
        regIm[dst] = (ai < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (r - ar) * 0.5));
        break;
      }
      case Op.ARG:
        regRe[dst] = Math.atan2(ai, ar);
        regIm[dst] = 0;
        break;
      case Op.ABS:
        regRe[dst] = Math.hypot(ar, ai);
        regIm[dst] = 0;
        break;
      case Op.CONJ:
        regRe[dst] = ar;
        regIm[dst] = -ai;
        break;
      case Op.RE:
        regRe[dst] = ar;
        regIm[dst] = 0;
        break;
      case Op.IM:
        regRe[dst] = ai;
        regIm[dst] = 0;
        break;
    }
  }
}

export function compileFormula(source: string): CompiledFormula {
  const trimmed = source.trim();
  const tokens = tokenize(trimmed);
  const ast = new Parser(tokens).parse();
  const prog = compileBytecode(ast);
  const { resultReg, regRe, regIm } = prog;
  return {
    source: trimmed,
    eval(
      zRe: number,
      zIm: number,
      cRe: number,
      cIm: number,
      params: FormulaParams = DEFAULT_FORMULA_PARAMS,
    ): [number, number] {
      execBytecode(prog, zRe, zIm, cRe, cIm, params);
      return [regRe[resultReg], regIm[resultReg]];
    },
    evalInto(
      zRe: number,
      zIm: number,
      cRe: number,
      cIm: number,
      out: Float64Array | [number, number],
      params: FormulaParams = DEFAULT_FORMULA_PARAMS,
    ): void {
      execBytecode(prog, zRe, zIm, cRe, cIm, params);
      out[0] = regRe[resultReg];
      out[1] = regIm[resultReg];
    },
    evalWithDerivatives(
      zRe: number,
      zIm: number,
      cRe: number,
      cIm: number,
      params: FormulaParams = DEFAULT_FORMULA_PARAMS,
    ): { value: [number, number]; dz: [number, number]; dc: [number, number] } {
      const r = evalNodeDeriv(ast, zRe, zIm, cRe, cIm, params);
      return { value: r.v, dz: r.dz, dc: r.dc };
    },
  };
}
