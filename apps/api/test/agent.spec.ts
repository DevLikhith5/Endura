import { describe, it, expect } from 'vitest';
import { extractJson } from '../src/agent/llm';
import { computeCostUsd } from '../src/agent/pricing';
import { buildInitialContext, appendToContext, toMessages } from '../src/agent/context';
import { callTool } from '../src/agent/tools';
import type { Plan } from '@endura/shared';

describe('extractJson', () => {
  it('parses a bare JSON object', () => {
    const plan = extractJson('{"next_action":"finish","reason":"done"}');
    expect(plan.next_action).toBe('finish');
    expect(plan.reason).toBe('done');
  });

  it('parses JSON wrapped in markdown fences', () => {
    const plan = extractJson('```json\n{"next_action":"finish","reason":"done"}\n```');
    expect(plan.next_action).toBe('finish');
  });

  it('parses a tool call with args', () => {
    const plan = extractJson(
      '{"next_action":"call_tool","tool":"calc","args":{"expr":"1+1"},"reason":"compute"}'
    );
    expect(plan.tool).toBe('calc');
    expect(plan.args).toEqual({ expr: '1+1' });
  });

  it('throws on non-JSON output', () => {
    expect(() => extractJson('i am not json')).toThrow();
  });
});

describe('computeCostUsd', () => {
  it('computes cost for a known model', () => {
    // gpt-4o-mini: $0.15 / 1M input tokens
    expect(computeCostUsd('gpt-4o-mini', 1_000_000, 0)).toBeCloseTo(0.15, 5);
  });

  it('returns zero for an unknown model', () => {
    expect(computeCostUsd('unknown-model', 1_000_000, 1_000_000)).toBe(0);
  });
});

describe('context', () => {
  it('builds an initial context', () => {
    const ctx = buildInitialContext('research X');
    expect(ctx.task).toBe('research X');
    expect(ctx.iteration).toBe(0);
    expect(ctx.entries[0]).toEqual({ role: 'system', content: 'Task: research X' });
  });

  it('appends plan and tool result entries', () => {
    const ctx = buildInitialContext('task');
    const plan: Plan = { next_action: 'call_tool', tool: 'calc', reason: 'nope' };
    const updated = appendToContext(ctx, plan, { ok: true, output: { result: 42 } });
    expect(updated.iteration).toBe(1);
    expect(updated.entries).toHaveLength(3);
    expect(updated.entries[1]?.role).toBe('assistant');
    expect(updated.entries[2]?.role).toBe('tool');
  });

  it('maps context to messages', () => {
    const ctx = buildInitialContext('task');
    const messages = toMessages(ctx);
    expect(messages).toEqual([{ role: 'user', content: 'Task: task' }]);
  });
});

describe('callTool', () => {
  it('evaluates arithmetic', async () => {
    const res = await callTool('calc', { expr: '2*(3+4)' });
    expect(res.ok).toBe(true);
    expect(res.output).toEqual({ result: 14 });
  });

  it('rejects invalid arithmetic', async () => {
    const res = await callTool('calc', { expr: '1/0' });
    expect(res.ok).toBe(false);
  });

  it('supports exponentiation with ^ and **', async () => {
    const caret = await callTool('calc', { expr: '2^10' });
    expect(caret.ok).toBe(true);
    expect(caret.output).toEqual({ result: 1024 });
    const stars = await callTool('calc', { expr: '2**10' });
    expect(stars.ok).toBe(true);
    expect(stars.output).toEqual({ result: 1024 });
  });

  it('evaluates math functions and constants', async () => {
    const sqrt = await callTool('calc', { expr: 'sqrt(16)' });
    expect(sqrt.ok).toBe(true);
    expect(sqrt.output).toEqual({ result: 4 });
    const ms = await callTool('calc', { expr: 'Math.sqrt(16)' });
    expect(ms.ok).toBe(true);
    expect(ms.output).toEqual({ result: 4 });
    const pi = await callTool('calc', { expr: 'pi*2' });
    expect(pi.ok).toBe(true);
    expect((pi.output as { result: number }).result).toBeCloseTo(6.28318, 4);
    const max = await callTool('calc', { expr: 'max(3, 7, 5)' });
    expect(max.ok).toBe(true);
    expect(max.output).toEqual({ result: 7 });
    const round = await callTool('calc', { expr: 'round(2.6)' });
    expect(round.ok).toBe(true);
    expect(round.output).toEqual({ result: 3 });
    const nested = await callTool('calc', { expr: 'sqrt(abs(-9))' });
    expect(nested.ok).toBe(true);
    expect(nested.output).toEqual({ result: 3 });
  });

  it('binds unary minus and exponentiation like JavaScript', async () => {
    const neg = await callTool('calc', { expr: '-2**2' });
    expect(neg.ok).toBe(true);
    expect(neg.output).toEqual({ result: -4 });
    const assoc = await callTool('calc', { expr: '2**3**2' });
    expect(assoc.ok).toBe(true);
    expect(assoc.output).toEqual({ result: 512 });
  });

  it('rejects invalid or unsafe expressions', async () => {
    const junk = await callTool('calc', { expr: 'hello world' });
    expect(junk.ok).toBe(false);
    const nan = await callTool('calc', { expr: 'sqrt(-1)' });
    expect(nan.ok).toBe(false);
    const unknownFn = await callTool('calc', { expr: 'evil(1)' });
    expect(unknownFn.ok).toBe(false);
    const code = await callTool('calc', { expr: 'process.exit(1)' });
    expect(code.ok).toBe(false);
  });

  it('summarizes text', async () => {
    const res = await callTool('summarize', {
      text: 'First sentence. Second sentence. Third sentence.',
    });
    expect(res.ok).toBe(true);
    expect(typeof res.output).toBe('object');
  });

  it('rejects an unknown tool', async () => {
    const res = await callTool('does_not_exist', {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Unknown tool/);
  });

  it('hashes with sha256, sha1 and sha512', async () => {
    const sha256 = await callTool('sha256', { text: 'hello' });
    expect(sha256.ok).toBe(true);
    expect(sha256.output).toEqual({
      hash: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    });
    const sha1 = await callTool('sha1', { text: 'hello' });
    expect(sha1.ok).toBe(true);
    expect(sha1.output).toEqual({ hash: 'aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d' });
    const sha512 = await callTool('sha512', { text: 'hello' });
    expect(sha512.ok).toBe(true);
    expect(typeof (sha512.output as Record<string, unknown>).hash).toBe('string');
  });

  it('base64 round-trips', async () => {
    const encoded = await callTool('base64_encode', { text: 'hello world' });
    expect(encoded.ok).toBe(true);
    expect((encoded.output as Record<string, unknown>).encoded).toBe('aGVsbG8gd29ybGQ=');
    const decoded = await callTool('base64_decode', { text: 'aGVsbG8gd29ybGQ=' });
    expect(decoded.ok).toBe(true);
    expect((decoded.output as Record<string, unknown>).decoded).toBe('hello world');
  });

  it('hex round-trips', async () => {
    const encoded = await callTool('hex_encode', { text: 'hi' });
    expect(encoded.ok).toBe(true);
    expect((encoded.output as Record<string, unknown>).encoded).toBe('6869');
    const decoded = await callTool('hex_decode', { text: '6869' });
    expect(decoded.ok).toBe(true);
    expect((decoded.output as Record<string, unknown>).decoded).toBe('hi');
  });

  it('url-encodes and decodes', async () => {
    const encoded = await callTool('url_encode', { text: 'a b&c' });
    expect((encoded.output as Record<string, unknown>).encoded).toBe('a%20b%26c');
    const decoded = await callTool('url_decode', { text: 'a%20b%26c' });
    expect((decoded.output as Record<string, unknown>).decoded).toBe('a b&c');
  });

  it('parses JSON', async () => {
    const good = await callTool('json_parse', { text: '{"a":1}' });
    expect(good.ok).toBe(true);
    expect((good.output as Record<string, unknown>).valid).toBe(true);
    const bad = await callTool('json_parse', { text: 'not json' });
    expect(bad.ok).toBe(true);
    expect((bad.output as Record<string, unknown>).valid).toBe(false);
  });

  it('computes text stats', async () => {
    const res = await callTool('text_stats', { text: 'Hello world. Goodbye world.' });
    expect(res.ok).toBe(true);
    const out = res.output as Record<string, unknown>;
    expect(out.words).toBe(4);
    expect(out.sentences).toBe(2);
  });

  it('finds regex matches', async () => {
    const res = await callTool('regex_match', { text: 'cat dog cat', pattern: 'cat' });
    expect(res.ok).toBe(true);
    expect(res.output).toEqual({ matches: ['cat', 'cat'], count: 2 });
  });

  it('rejects a bad regex pattern', async () => {
    const res = await callTool('regex_match', { text: 'abc', pattern: '([' });
    expect(res.ok).toBe(false);
  });

  it('parses CSV', async () => {
    const res = await callTool('csv_parse', { text: 'a,b,c\n1,2,3\n4,5,6' });
    expect(res.ok).toBe(true);
    expect((res.output as Record<string, unknown>).count).toBe(3);
  });

  it('computes math stats', async () => {
    const res = await callTool('math_stats', { numbers: [1, 2, 3, 4] });
    expect(res.ok).toBe(true);
    const out = res.output as Record<string, unknown>;
    expect(out.sum).toBe(10);
    expect(out.min).toBe(1);
    expect(out.max).toBe(4);
    expect(out.mean).toBe(2.5);
  });

  it('generates random numbers within range', async () => {
    const res = await callTool('random_number', { min: 5, max: 5, integer: true });
    expect(res.ok).toBe(true);
    expect(res.output).toEqual({ value: 5 });
  });

  it('generates random strings of requested length', async () => {
    const res = await callTool('random_string', { length: 12 });
    expect(res.ok).toBe(true);
    const out = res.output as Record<string, unknown>;
    expect((out.value as string).length).toBe(12);
  });

  it('parses a URL', async () => {
    const res = await callTool('parse_url', { url: 'https://user@example.com:8443/path?x=1#top' });
    expect(res.ok).toBe(true);
    const out = res.output as Record<string, unknown>;
    expect(out.protocol).toBe('https:');
    expect(out.hostname).toBe('example.com');
    expect(out.port).toBe('8443');
  });
});
