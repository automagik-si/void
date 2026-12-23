/** Who is called in a text: `@` and a name, the longest one that fits. The page and the bridge read it alike. */
export type Call<T> = { at: number; end: number; who: T[] };
export function callsIn<T extends { names: string[] }>(text: string, all: T[]): Call<T>[] {
  const calls: Call<T>[] = [], low = text.toLowerCase();
  for (const { index } of text.matchAll(/(?<![\p{L}\p{N}_@])@(?=[^\s@])/gu)) {
    const said = (name: string) => name && low.startsWith(name.toLowerCase(), index + 1) && !/^[\p{L}\p{N}_-]/u.test(text.slice(index + 1 + name.length));
    const name = all.flatMap((a) => a.names).filter(said).sort((a, b) => b.length - a.length)[0]?.toLowerCase();
    if (name) calls.push({ at: index, end: index + 1 + name.length, who: all.filter((a) => a.names.some((n) => n.toLowerCase() === name)) });
  }
  return calls;
}
