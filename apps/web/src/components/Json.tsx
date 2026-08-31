export function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <span className="text-ink-3 italic">null</span>;
  }
  let text: string;
  try {
    text = JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  return <pre className="text-xs font-mono whitespace-pre-wrap break-words text-ink-2">{text}</pre>;
}
