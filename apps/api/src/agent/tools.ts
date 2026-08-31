import type { ToolResult } from './context';
import type { JsonValue } from '@endura/shared';
import type { Env } from '../env';

/**
 * Deterministic, side-effect-light tool registry.
 * Every tool is async, returns a structured ToolResult, and never throws.
 *
 * Two tools (search, extract) are optionally backed by an external provider
 * (Tavily) when TAVILY_API_KEY is present; absent that key they degrade to a
 * free, keyless provider so the agent loop can still complete real work.
 * Every other tool runs entirely on the Worker with no external API keys.
 */

const AGENT_USER_AGENT = 'endura-agent/0.1';
const MAX_FETCH_BYTES = 8_000;
const MAX_EXTRACT_CHARS = 3_000;
const MAX_SEARCH_ANSWER_CHARS = 1_200;
const MAX_SEARCH_RESULT_CHARS = 900;
const DEFAULT_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

// ---------------------------------------------------------------------------
// Arithmetic parser (no eval, safe for untrusted input)
// Supports + - * / % ** ^, unary sign, parentheses, constants (pi, e, tau,
// phi) and a whitelisted set of math functions.
//
// Grammar (precedence, loosest → tightest):
//   expression := term (('+' | '-') term)*
//   term       := factor (('*' | '/' | '%') factor)*
//   factor     := unary
//   unary      := ('-' | '+') unary | power
//   power      := primary ('**' unary)*          (right-associative)
//   primary    := number | call | '(' expression ')'
//   call       := identifier '(' args ')'
// ---------------------------------------------------------------------------

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  trunc: Math.trunc,
  sign: Math.sign,
  pow: Math.pow,
  ln: Math.log,
  log: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
  expm1: Math.expm1,
  log1p: Math.log1p,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  hypot: Math.hypot,
};

const MATH_CONSTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,
};

const ARITH_TOKEN = /(\d+(?:\.\d+)?)|([a-z]+)|(\*\*)|([+\-*/%(),])/gi;

interface ArithToken {
  kind: 'num' | 'id' | 'op' | 'lparen' | 'rparen' | 'comma';
  value: string;
}

class ArithParser {
  private readonly tokens: ArithToken[];
  private pos = 0;

  constructor(src: string) {
    const cleaned = src.replace(/\s+/g, '').toLowerCase();
    if (!cleaned || cleaned.length > 200) throw new Error('Invalid expression');
    const matches = cleaned.match(ARITH_TOKEN) ?? [];
    if (matches.join('') !== cleaned) {
      throw new Error('Invalid expression: unsupported characters');
    }
    this.tokens = matches.map((raw): ArithToken => {
      if (/^\d+(?:\.\d+)?$/.test(raw)) return { kind: 'num', value: raw };
      if (/^[a-z]+$/.test(raw)) return { kind: 'id', value: raw };
      if (raw === '(') return { kind: 'lparen', value: raw };
      if (raw === ')') return { kind: 'rparen', value: raw };
      if (raw === ',') return { kind: 'comma', value: raw };
      return { kind: 'op', value: raw };
    });
  }

  parse(): number {
    const value = this.expression();
    if (this.pos !== this.tokens.length) throw new Error('Invalid expression');
    return value;
  }

  private peek(): ArithToken | undefined {
    return this.tokens[this.pos];
  }

  private next(): ArithToken {
    const token = this.tokens[this.pos];
    if (!token) throw new Error('Invalid expression');
    this.pos++;
    return token;
  }

  private expectOp(op: string): boolean {
    const t = this.peek();
    return t?.kind === 'op' && t.value === op;
  }

  private expression(): number {
    let left = this.term();
    while (this.expectOp('+') || this.expectOp('-')) {
      const op = this.next().value;
      const right = this.term();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  private term(): number {
    let left = this.factor();
    while (this.expectOp('*') || this.expectOp('/') || this.expectOp('%')) {
      const op = this.next().value;
      const right = this.factor();
      if (op === '*') left = left * right;
      else if (op === '/') left = left / right;
      else left = left % right;
    }
    return left;
  }

  private factor(): number {
    return this.unary();
  }

  private unary(): number {
    if (this.expectOp('-')) {
      this.next();
      return -this.unary();
    }
    if (this.expectOp('+')) {
      this.next();
      return this.unary();
    }
    return this.power();
  }

  private power(): number {
    const left = this.primary();
    if (this.expectOp('**')) {
      this.next();
      const right = this.unary();
      return Math.pow(left, right);
    }
    return left;
  }

  private primary(): number {
    if (this.peek()?.kind === 'lparen') {
      this.next();
      const value = this.expression();
      if (this.next().kind !== 'rparen') throw new Error('Invalid expression: missing ")"');
      return value;
    }
    const token = this.peek();
    if (token?.kind === 'num') {
      this.next();
      return Number(token.value);
    }
    if (token?.kind === 'id') {
      this.next();
      if (this.peek()?.kind === 'lparen') {
        this.next();
        const args: number[] = [];
        if (this.peek()?.kind !== 'rparen') {
          args.push(this.expression());
          while (this.peek()?.kind === 'comma') {
            this.next();
            args.push(this.expression());
          }
        }
        if (this.next().kind !== 'rparen') throw new Error('Invalid expression: missing ")"');
        const fn = MATH_FUNCS[token.value];
        if (!fn) throw new Error(`Unknown function: ${token.value}()`);
        if (args.length === 0) throw new Error(`${token.value}() requires at least one argument`);
        return fn(...args);
      }
      const constant = MATH_CONSTS[token.value];
      if (constant === undefined) throw new Error(`Unknown symbol: ${token.value}`);
      return constant;
    }
    throw new Error('Invalid expression');
  }
}

function safeEval(expr: string): number {
  const src = expr.replace(/\^/g, '**').replace(/Math\./gi, '');
  const value = new ArithParser(src).parse();
  if (!Number.isFinite(value)) {
    throw new Error('Expression did not evaluate to a finite number');
  }
  return value;
}

// ---------------------------------------------------------------------------
// Encoding / hashing helpers (Web Crypto + btoa/atob, no external keys)
// ---------------------------------------------------------------------------

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hashText(algorithm: string, text: string): Promise<string> {
  const buf = await crypto.subtle.digest(algorithm, new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(buf));
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function cryptoRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0]! / 4_294_967_296;
}

// ---------------------------------------------------------------------------
// HTML / text helpers
// ---------------------------------------------------------------------------

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

// ---------------------------------------------------------------------------
// Core tools (existing)
// ---------------------------------------------------------------------------

async function toolCalc(args: Record<string, unknown>): Promise<ToolResult> {
  const expr = typeof args.expr === 'string' ? args.expr : String(args.expression ?? '');
  if (!expr.trim()) {
    return {
      ok: false,
      tool: 'calc',
      error: 'calc requires args: {"expr": "137 * 42"}. You provided no expression.',
    };
  }
  try {
    return { ok: true, tool: 'calc', output: { result: safeEval(expr) } };
  } catch (err) {
    return { ok: false, tool: 'calc', error: err instanceof Error ? err.message : 'calc failed' };
  }
}

async function toolFetchUrl(args: Record<string, unknown>): Promise<ToolResult> {
  const url = typeof args.url === 'string' ? args.url : '';
  if (!url || !/^https?:\/\//.test(url)) {
    return { ok: false, tool: 'fetch_url', error: 'A valid http(s) URL is required' };
  }
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': AGENT_USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    const text = (await res.text()).slice(0, MAX_FETCH_BYTES);
    return {
      ok: true,
      tool: 'fetch_url',
      output: { status: res.status, bodyPreview: text },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'fetch_url',
      error: err instanceof Error ? err.message : 'fetch failed',
    };
  }
}

async function toolSummarize(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.body ?? '');
  if (!text) return { ok: false, tool: 'summarize', error: 'text is required' };
  const sentences = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  const lead = sentences.slice(0, 3).join(' ');
  return {
    ok: true,
    tool: 'summarize',
    output: { summary: lead || text.slice(0, 500), sentenceCount: sentences.length },
  };
}

interface SearchHit {
  title: string;
  url: string;
  content: string;
  score: number;
}

interface DdgTopic {
  Text?: string;
  FirstURL?: string;
  Name?: string;
  Topics?: DdgTopic[];
}

function flattenDdgTopics(
  topics: DdgTopic[] | undefined,
  out: SearchHit[],
  category: string | undefined,
  rank: { n: number }
): void {
  for (const t of topics ?? []) {
    if (Array.isArray(t.Topics) && t.Topics.length > 0) {
      flattenDdgTopics(t.Topics, out, t.Name ?? category, rank);
      continue;
    }
    if (!t.Text) continue;
    const title = category ? `${category}: ${t.Text.slice(0, 60)}` : t.Text.slice(0, 60);
    out.push({
      title,
      url: t.FirstURL ?? '',
      content: t.Text,
      score: Math.max(0, 1 - rank.n * 0.1),
    });
    rank.n++;
  }
}

/**
 * Keyless search: DuckDuckGo Instant Answer, then Wikipedia opensearch as a
 * fallback. Both endpoints are free and require no API key.
 */
async function searchNoKey(query: string): Promise<{ answer: string; results: SearchHit[] }> {
  const results: SearchHit[] = [];
  let answer = '';

  try {
    const url =
      'https://api.duckduckgo.com/?q=' +
      encodeURIComponent(query) +
      '&format=json&no_html=1&skip_disambig=1&no_redirect=1';
    const res = await fetch(url, {
      headers: { 'user-agent': AGENT_USER_AGENT },
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        AbstractText?: string;
        Abstract?: string;
        AbstractURL?: string;
        Heading?: string;
        Answer?: string;
        RelatedTopics?: DdgTopic[];
      };
      answer = data.AbstractText || data.Abstract || data.Answer || '';
      if (data.AbstractURL) {
        results.push({
          title: data.Heading || query,
          url: data.AbstractURL,
          content: data.AbstractText || data.Abstract || '',
          score: 1,
        });
      }
      flattenDdgTopics(data.RelatedTopics, results, undefined, { n: 0 });
    }
  } catch {
    // DuckDuckGo unavailable; fall through to Wikipedia
  }

  if (results.length === 0) {
    try {
      const url =
        'https://en.wikipedia.org/w/api.php?action=opensearch&search=' +
        encodeURIComponent(query) +
        '&limit=5&namespace=0&format=json';
      const res = await fetch(url, {
        headers: { 'user-agent': AGENT_USER_AGENT },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) {
        const data = (await res.json()) as [string, string[], string[], string[]];
        const titles = data[1] ?? [];
        const descriptions = data[2] ?? [];
        const urls = data[3] ?? [];
        for (let i = 0; i < titles.length; i++) {
          results.push({
            title: titles[i] ?? '',
            url: urls[i] ?? '',
            content: descriptions[i] ?? '',
            score: Math.max(0, 1 - i * 0.1),
          });
        }
      }
    } catch {
      // keyless search fully unavailable
    }
  }

  return { answer, results: results.slice(0, 5) };
}

async function searchTavily(query: string, env: Env): Promise<ToolResult> {
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: env.TAVILY_API_KEY,
        query,
        search_depth: 'advanced',
        max_results: 8,
        include_answer: true,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Tavily ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      answer?: string;
      results?: Array<{ title: string; url: string; content: string; score: number }>;
    };
    return {
      ok: true,
      tool: 'search',
      output: {
        answer: (data.answer ?? '').slice(0, MAX_SEARCH_ANSWER_CHARS),
        results: (data.results ?? []).map((r) => ({
          title: r.title,
          url: r.url,
          content: (r.content ?? '').slice(0, MAX_SEARCH_RESULT_CHARS),
          score: r.score,
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'search',
      error: err instanceof Error ? err.message : 'search failed',
    };
  }
}

async function toolSearch(args: Record<string, unknown>, env?: Env): Promise<ToolResult> {
  const query = typeof args.query === 'string' ? args.query : '';
  if (!query) return { ok: false, tool: 'search', error: 'query is required' };
  if (env?.TAVILY_API_KEY) return searchTavily(query, env);
  const { answer, results } = await searchNoKey(query);
  return {
    ok: true,
    tool: 'search',
    output: { answer, results, source: 'duckduckgo/wikipedia (keyless)' },
  };
}

async function extractNoKey(
  urls: string[]
): Promise<Array<{ url: string; content: string; error?: string }>> {
  const out: Array<{ url: string; content: string; error?: string }> = [];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': AGENT_USER_AGENT },
        signal: AbortSignal.timeout(15_000),
        redirect: 'follow',
      });
      const html = await res.text();
      out.push({ url, content: stripHtml(html).slice(0, MAX_EXTRACT_CHARS) });
    } catch (err) {
      out.push({
        url,
        content: '',
        error: err instanceof Error ? err.message : 'extract failed',
      });
    }
  }
  return out;
}

async function toolExtract(args: Record<string, unknown>, env?: Env): Promise<ToolResult> {
  const urls = (Array.isArray(args.urls) ? args.urls : [args.url]).filter(
    (u): u is string => typeof u === 'string'
  );
  if (urls.length === 0) {
    return { ok: false, tool: 'extract', error: 'a url or urls array is required' };
  }

  if (!env?.TAVILY_API_KEY) {
    const results = await extractNoKey(urls.slice(0, 5));
    return {
      ok: true,
      tool: 'extract',
      output: { results, source: 'fetch + html-strip (keyless)' },
    };
  }

  try {
    const res = await fetch('https://api.tavily.com/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: env.TAVILY_API_KEY, urls: urls.slice(0, 5) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Tavily ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      results?: Array<{ url: string; raw_content?: string; content?: string }>;
    };
    return {
      ok: true,
      tool: 'extract',
      output: {
        results: (data.results ?? []).map((r) => ({
          url: r.url,
          content: (r.raw_content ?? r.content ?? '').slice(0, MAX_EXTRACT_CHARS),
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'extract',
      error: err instanceof Error ? err.message : 'extract failed',
    };
  }
}

async function toolGetTime(): Promise<ToolResult> {
  const now = new Date();
  return {
    ok: true,
    tool: 'get_time',
    output: {
      iso: now.toISOString(),
      unix: now.getTime(),
      utc: now.toUTCString(),
    },
  };
}

async function toolHttpRequest(args: Record<string, unknown>): Promise<ToolResult> {
  const url = typeof args.url === 'string' ? args.url : '';
  if (!url || !/^https?:\/\//.test(url)) {
    return { ok: false, tool: 'http_request', error: 'A valid http(s) URL is required' };
  }
  const method = (typeof args.method === 'string' ? args.method : 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) {
    return { ok: false, tool: 'http_request', error: `Unsupported method: ${method}` };
  }
  const headers: Record<string, string> = { 'user-agent': AGENT_USER_AGENT, accept: '*/*' };
  if (args.headers && typeof args.headers === 'object') {
    for (const [k, v] of Object.entries(args.headers as Record<string, unknown>)) {
      if (typeof v === 'string') headers[k.toLowerCase()] = v;
    }
  }
  let body: string | undefined;
  if (args.body !== undefined && args.body !== null) {
    body = typeof args.body === 'string' ? args.body : JSON.stringify(args.body);
    if (!headers['content-type']) headers['content-type'] = 'application/json';
  }
  try {
    const res = await fetch(url, {
      method,
      headers,
      ...(body !== undefined && !['GET', 'HEAD'].includes(method) ? { body } : {}),
      signal: AbortSignal.timeout(15_000),
    });
    const text = (await res.text()).slice(0, MAX_FETCH_BYTES);
    let json: JsonValue | undefined;
    try {
      json = JSON.parse(text) as JsonValue;
    } catch {
      json = undefined;
    }
    return {
      ok: true,
      tool: 'http_request',
      output: {
        status: res.status,
        statusText: res.statusText,
        contentType: res.headers.get('content-type') ?? undefined,
        body: json ?? text,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'http_request',
      error: err instanceof Error ? err.message : 'request failed',
    };
  }
}

async function toolExtractText(args: Record<string, unknown>): Promise<ToolResult> {
  const html = typeof args.html === 'string' ? args.html : String(args.text ?? '');
  if (!html) return { ok: false, tool: 'extract_text', error: 'html is required' };
  const text = stripHtml(html).slice(0, MAX_FETCH_BYTES);
  return { ok: true, tool: 'extract_text', output: { text, length: text.length } };
}

async function toolExtractLinks(args: Record<string, unknown>): Promise<ToolResult> {
  const html = typeof args.html === 'string' ? args.html : String(args.text ?? '');
  if (!html) return { ok: false, tool: 'extract_links', error: 'html is required' };
  const links: Array<{ href: string; text: string }> = [];
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m = re.exec(html);
  while (m) {
    const href = m[1];
    const text = m[2];
    if (href && text !== undefined) {
      links.push({ href, text: stripHtml(text).slice(0, 200) });
    }
    m = re.exec(html);
  }
  return {
    ok: true,
    tool: 'extract_links',
    output: { links: links.slice(0, 50), count: links.length },
  };
}

async function toolUuid(args: Record<string, unknown>): Promise<ToolResult> {
  const requested = typeof args.count === 'number' ? args.count : 1;
  const count = Number.isFinite(requested) ? Math.min(20, Math.max(1, Math.floor(requested))) : 1;
  const ids = Array.from({ length: count }, () => crypto.randomUUID());
  return { ok: true, tool: 'uuid', output: { ids: count === 1 ? ids[0] : ids } };
}

async function toolSha256(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'sha256', error: 'text is required' };
  try {
    return { ok: true, tool: 'sha256', output: { hash: await hashText('SHA-256', text) } };
  } catch (err) {
    return {
      ok: false,
      tool: 'sha256',
      error: err instanceof Error ? err.message : 'hash failed',
    };
  }
}

// ---------------------------------------------------------------------------
// Extended no-key tools (encoding, text, math, randomness, crypto, URLs)
// ---------------------------------------------------------------------------

async function toolSha1(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'sha1', error: 'text is required' };
  try {
    return { ok: true, tool: 'sha1', output: { hash: await hashText('SHA-1', text) } };
  } catch (err) {
    return { ok: false, tool: 'sha1', error: err instanceof Error ? err.message : 'hash failed' };
  }
}

async function toolSha512(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'sha512', error: 'text is required' };
  try {
    return { ok: true, tool: 'sha512', output: { hash: await hashText('SHA-512', text) } };
  } catch (err) {
    return { ok: false, tool: 'sha512', error: err instanceof Error ? err.message : 'hash failed' };
  }
}

async function toolBase64Encode(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'base64_encode', error: 'text is required' };
  try {
    const encoded = bytesToBase64(new TextEncoder().encode(text));
    return { ok: true, tool: 'base64_encode', output: { encoded } };
  } catch (err) {
    return {
      ok: false,
      tool: 'base64_encode',
      error: err instanceof Error ? err.message : 'encode failed',
    };
  }
}

async function toolBase64Decode(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'base64_decode', error: 'text is required' };
  try {
    const decoded = new TextDecoder().decode(base64ToBytes(text));
    return { ok: true, tool: 'base64_decode', output: { decoded } };
  } catch (err) {
    return {
      ok: false,
      tool: 'base64_decode',
      error: err instanceof Error ? err.message : 'decode failed',
    };
  }
}

async function toolHexEncode(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'hex_encode', error: 'text is required' };
  try {
    return {
      ok: true,
      tool: 'hex_encode',
      output: { encoded: bytesToHex(new TextEncoder().encode(text)) },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'hex_encode',
      error: err instanceof Error ? err.message : 'encode failed',
    };
  }
}

async function toolHexDecode(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'hex_decode', error: 'text is required' };
  try {
    return {
      ok: true,
      tool: 'hex_decode',
      output: { decoded: new TextDecoder().decode(hexToBytes(text)) },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'hex_decode',
      error: err instanceof Error ? err.message : 'decode failed',
    };
  }
}

async function toolUrlEncode(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'url_encode', error: 'text is required' };
  return { ok: true, tool: 'url_encode', output: { encoded: encodeURIComponent(text) } };
}

async function toolUrlDecode(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'url_decode', error: 'text is required' };
  try {
    return { ok: true, tool: 'url_decode', output: { decoded: decodeURIComponent(text) } };
  } catch {
    return { ok: false, tool: 'url_decode', error: 'Invalid URL-encoded string' };
  }
}

async function toolJsonParse(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'json_parse', error: 'text is required' };
  try {
    const parsed = JSON.parse(text) as JsonValue;
    return {
      ok: true,
      tool: 'json_parse',
      output: { valid: true, parsed, formatted: JSON.stringify(parsed, null, 2) },
    };
  } catch (err) {
    return {
      ok: true,
      tool: 'json_parse',
      output: { valid: false, error: err instanceof Error ? err.message : 'invalid JSON' },
    };
  }
}

async function toolTextStats(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : String(args.data ?? '');
  if (!text) return { ok: false, tool: 'text_stats', error: 'text is required' };
  const trimmed = text.trim();
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
  const sentences = trimmed.length === 0 ? 0 : (trimmed.match(/[.!?]+(\s|$)/g) ?? []).length;
  const paragraphs = trimmed.length === 0 ? 0 : trimmed.split(/\n\s*\n/).filter(Boolean).length;
  const lines = text.split(/\r?\n/).length;
  return {
    ok: true,
    tool: 'text_stats',
    output: {
      characters: text.length,
      charactersNoSpaces: text.replace(/\s/g, '').length,
      words,
      sentences,
      paragraphs,
      lines,
      readingTimeSeconds: Math.ceil((words / 200) * 60),
    },
  };
}

async function toolRegexMatch(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : '';
  const pattern = typeof args.pattern === 'string' ? args.pattern : '';
  if (!text) return { ok: false, tool: 'regex_match', error: 'text is required' };
  if (!pattern) return { ok: false, tool: 'regex_match', error: 'pattern is required' };
  const flags = typeof args.flags === 'string' ? args.flags : 'g';
  if (!flags.includes('g')) {
    return { ok: false, tool: 'regex_match', error: 'the "g" flag is required' };
  }
  let re: RegExp;
  try {
    re = new RegExp(pattern, flags);
  } catch (err) {
    return {
      ok: false,
      tool: 'regex_match',
      error: `Invalid pattern: ${err instanceof Error ? err.message : 'unknown'}`,
    };
  }
  const matches: string[] = [];
  let m = re.exec(text.slice(0, 20_000));
  while (m && matches.length < 200) {
    matches.push(m[0]);
    if (re.lastIndex === m.index) re.lastIndex++;
    m = re.exec(text.slice(0, 20_000));
  }
  return { ok: true, tool: 'regex_match', output: { matches, count: matches.length } };
}

function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim().length > 0));
}

async function toolCsvParse(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === 'string' ? args.text : '';
  if (!text) return { ok: false, tool: 'csv_parse', error: 'text is required' };
  const delimiter =
    typeof args.delimiter === 'string' && args.delimiter.length === 1 ? args.delimiter : ',';
  const rows = parseCsv(text, delimiter);
  let output: { rows: unknown; count: number; headers?: string[] } = { rows, count: rows.length };
  if (args.header === true && rows.length > 0) {
    const headers = rows[0]!.map((h) => h.trim());
    const objects = rows.slice(1).map((r) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (h) obj[h] = r[i] ?? '';
      });
      return obj;
    });
    output = { rows: objects, count: objects.length, headers };
  }
  return { ok: true, tool: 'csv_parse', output };
}

function coerceNumbers(arg: unknown): number[] | null {
  if (Array.isArray(arg)) {
    const nums = arg.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    return nums;
  }
  if (typeof arg === 'string') {
    const nums = arg
      .split(/[,\s]+/)
      .map(Number)
      .filter((n) => Number.isFinite(n));
    return nums;
  }
  return null;
}

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

async function toolMathStats(args: Record<string, unknown>): Promise<ToolResult> {
  const numbers = coerceNumbers(args.numbers ?? args.values);
  if (!numbers || numbers.length === 0) {
    return { ok: false, tool: 'math_stats', error: 'a non-empty list of numbers is required' };
  }
  const sorted = [...numbers].sort((a, b) => a - b);
  const sum = numbers.reduce((a, b) => a + b, 0);
  const mean = sum / numbers.length;
  const variance =
    numbers.length < 2
      ? 0
      : numbers.reduce((a, b) => a + (b - mean) ** 2, 0) / (numbers.length - 1);
  return {
    ok: true,
    tool: 'math_stats',
    output: {
      count: numbers.length,
      sum,
      min: sorted[0],
      max: sorted[sorted.length - 1],
      mean,
      median: median(sorted),
      stddev: Math.sqrt(variance),
    },
  };
}

async function toolRandomNumber(args: Record<string, unknown>): Promise<ToolResult> {
  const min = typeof args.min === 'number' ? args.min : 0;
  const max = typeof args.max === 'number' ? args.max : 1;
  const integer = args.integer === true;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
    return { ok: false, tool: 'random_number', error: 'min must be <= max' };
  }
  if (integer) {
    const range = Math.floor(max) - Math.ceil(min) + 1;
    const value = Math.ceil(min) + Math.floor(cryptoRandom() * range);
    return { ok: true, tool: 'random_number', output: { value } };
  }
  return { ok: true, tool: 'random_number', output: { value: min + cryptoRandom() * (max - min) } };
}

async function toolRandomString(args: Record<string, unknown>): Promise<ToolResult> {
  const length = clampInt(typeof args.length === 'number' ? args.length : 16, 1, 256);
  let charset = typeof args.charset === 'string' && args.charset.length > 0 ? args.charset : '';
  if (!charset) {
    const lower = args.lower !== false;
    const upper = args.upper !== false;
    const digits = args.digits !== false;
    const symbols = args.symbols === true;
    if (lower) charset += 'abcdefghijklmnopqrstuvwxyz';
    if (upper) charset += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    if (digits) charset += '0123456789';
    if (symbols) charset += '!@#$%^&*()-_=+[]{};:,.<>?';
  }
  if (!charset) charset = DEFAULT_CHARSET;
  const buf = new Uint32Array(length);
  crypto.getRandomValues(buf);
  let value = '';
  for (let i = 0; i < length; i++) value += charset[buf[i]! % charset.length];
  return { ok: true, tool: 'random_string', output: { value, length } };
}

async function toolParseUrl(args: Record<string, unknown>): Promise<ToolResult> {
  const url = typeof args.url === 'string' ? args.url : '';
  if (!url) return { ok: false, tool: 'parse_url', error: 'url is required' };
  try {
    const u = new URL(url);
    const searchParams: Record<string, string> = {};
    u.searchParams.forEach((v, k) => {
      searchParams[k] = v;
    });
    return {
      ok: true,
      tool: 'parse_url',
      output: {
        protocol: u.protocol,
        username: u.username,
        password: u.password,
        host: u.host,
        hostname: u.hostname,
        port: u.port,
        pathname: u.pathname,
        search: u.search,
        hash: u.hash,
        searchParams,
      },
    };
  } catch {
    return { ok: false, tool: 'parse_url', error: 'Invalid URL' };
  }
}

type ToolHandler = (args: Record<string, unknown>, env?: Env) => Promise<ToolResult>;

export const TOOL_REGISTRY: Record<string, ToolHandler> = {
  calc: toolCalc,
  fetch_url: toolFetchUrl,
  http_request: toolHttpRequest,
  get_time: toolGetTime,
  summarize: toolSummarize,
  search: toolSearch,
  extract: toolExtract,
  extract_text: toolExtractText,
  extract_links: toolExtractLinks,
  uuid: toolUuid,
  sha256: toolSha256,
  sha1: toolSha1,
  sha512: toolSha512,
  base64_encode: toolBase64Encode,
  base64_decode: toolBase64Decode,
  hex_encode: toolHexEncode,
  hex_decode: toolHexDecode,
  url_encode: toolUrlEncode,
  url_decode: toolUrlDecode,
  json_parse: toolJsonParse,
  text_stats: toolTextStats,
  regex_match: toolRegexMatch,
  csv_parse: toolCsvParse,
  math_stats: toolMathStats,
  random_number: toolRandomNumber,
  random_string: toolRandomString,
  parse_url: toolParseUrl,
};

export async function callTool(
  tool: string,
  args: Record<string, unknown>,
  env?: Env
): Promise<ToolResult> {
  const handler = TOOL_REGISTRY[tool];
  if (!handler) {
    return { ok: false, tool, error: `Unknown tool: ${tool}` };
  }
  return handler(args, env);
}
