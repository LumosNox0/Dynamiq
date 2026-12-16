// Safe recursive-descent parser and evaluator for complex expressions.
// Avoids eval/Function completely and operates directly on (re, im) pairs.

type Token =
  | { type: "number"; value: number }
  | { type: "ident"; value: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" };

type ExprNode =
  | { kind: "const"; re: number; im: number }
  | { kind: "var"; name: "z" | "c" }
  | { kind: "neg"; inner: ExprNode }
  | { kind: "bin"; op: "+" | "-" | "*" | "/" | "^"; left: ExprNode; right: ExprNode }
  | { kind: "call"; name: string; arg: ExprNode };

export interface CompiledFormula {
  source: string;
  eval(zRe: number, zIm: number, cRe: number, cIm: number): [number, number];
}

const UNARY_FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "sinh",
  "cosh",
  "exp",
  "ln",
  "log",
  "sqrt",
  "abs",
  "conj",
  "re",
  "im",
]);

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

class Parser {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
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
      const expr = this.parseAddSub();
      const close = this.peek();
      if (close?.type !== "rparen") {
        throw new Error('Missing closing ")".');
      }
      this.consume();
      return expr;
    }
    if (tok.type === "ident") {
      const name = tok.value;
      if (name === "z" || name === "c") {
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
      if (UNARY_FUNCTIONS.has(name)) {
        const next = this.peek();
        if (next?.type !== "lparen") {
          throw new Error(`Expected "(" after function "${name}".`);
        }
        this.consume();
        const arg = this.parseAddSub();
        const close = this.peek();
        if (close?.type !== "rparen") {
          throw new Error(`Missing closing ")" in "${name}(...)".`);
        }
        this.consume();
        return { kind: "call", name, arg };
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
): [number, number] {
  switch (node.kind) {
    case "const":
      return [node.re, node.im];
    case "var":
      return node.name === "z" ? [zRe, zIm] : [cRe, cIm];
    case "neg": {
      const [ar, ai] = evalNode(node.inner, zRe, zIm, cRe, cIm);
      return [-ar, -ai];
    }
    case "bin": {
      const [ar, ai] = evalNode(node.left, zRe, zIm, cRe, cIm);
      const [br, bi] = evalNode(node.right, zRe, zIm, cRe, cIm);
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
      const [ar, ai] = evalNode(node.arg, zRe, zIm, cRe, cIm);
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
        case "sqrt": {
          const r = Math.hypot(ar, ai);
          const u = Math.sqrt((r + ar) * 0.5);
          const v = (ai < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (r - ar) * 0.5));
          return [u, v];
        }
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

export function compileFormula(source: string): CompiledFormula {
  const trimmed = source.trim();
  const tokens = tokenize(trimmed);
  const ast = new Parser(tokens).parse();
  return {
    source: trimmed,
    eval(zRe: number, zIm: number, cRe: number, cIm: number): [number, number] {
      return evalNode(ast, zRe, zIm, cRe, cIm);
    },
  };
}
