/** deflate-raw by the platform's own streams (`CompressionStream`), which work off the main thread. */
export async function deflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
}

/** Inflates to at most `most` bytes (a peer's or a corrupt store's few bytes can claim any number); RangeError on bad or oversized data. */
export async function inflate(data: Uint8Array, most: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (let read = await reader.read(); !read.done && bytes <= most; read = await reader.read()) {
      bytes += read.value.length;
      parts.push(read.value);
    }
  } catch (err) {
    throw new RangeError("bad deflate data", { cause: err });
  }
  if (bytes > most) {
    await reader.cancel();
    throw new RangeError("inflates past the cap");
  }
  const out = new Uint8Array(bytes);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
