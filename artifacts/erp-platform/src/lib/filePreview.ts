export function previewKind(type: string | undefined, name: string) {
  const mime = type?.split(";")[0]?.toLowerCase();
  if (mime === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (mime?.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i.test(name)) return "image";
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || /\.docx$/i.test(name))
    return "docx";
  if (mime === "text/plain" || /\.(txt|csv|md|log|json|xml|tsv)$/i.test(name)) return "text";
  if (mime?.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(name)) return "video";
  if (mime?.startsWith("audio/") || /\.(mp3|wav|ogg|m4a)$/i.test(name)) return "audio";
  return "other";
}

// Project uploads may arrive as octet-stream. Never iframe arbitrary uploaded markup.
export async function asPdf(blob: Blob) {
  if ((await blob.slice(0, 5).text()) !== "%PDF-") throw new Error("Invalid PDF");
  return blob.slice(0, blob.size, "application/pdf");
}

export async function documentXml(blob: Blob) {
  const { default: JSZip } = await import("jszip");
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  // Limit the complete archive, including media and embedded fonts.
  const entries = Object.values(archive.files);
  const total = entries.reduce(
    (n, file) =>
      n + ((file as typeof file & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0),
    0,
  );
  if (entries.length > 2500 || total > 80 * 1024 * 1024) throw new Error("Large document");
  const document = archive.file("word/document.xml");
  if (!document) throw new Error("Missing document");
  return new Promise<string>((resolve, reject) => {
    // JSZip 3 exposes internalStream at runtime but omits it on JSZipObject.
    // Read incrementally so decompression stops at the preview size limit.
    const entry = document as typeof document & {
      internalStream(type: "string"): import("jszip").JSZipStreamHelper<string>;
    };
    const stream = entry.internalStream("string");
    let xml = "";
    stream
      .on("data", (chunk: string) => {
        if (xml.length + chunk.length > 5_000_000) {
          stream.pause();
          reject(new Error("Large document"));
          return;
        }
        xml += chunk;
      })
      .on("error", reject)
      .on("end", () => (/<!DOCTYPE/i.test(xml) ? reject(new Error("Invalid document")) : resolve(xml)))
      .resume();
  });
}

export async function previewText(blob: Blob) {
  return blob.slice(0, 2_000_000).text();
}

export async function wordPages(blob: Blob, signal: AbortSignal) {
  await documentXml(blob);
  signal.throwIfAborted();
  const { parseAsync, renderDocument } = await import("docx-preview");
  const options = {
    useBase64URL: true,
    renderAltChunks: false,
    renderHeaders: true,
    renderFooters: true,
    ignoreLastRenderedPageBreak: false,
    breakPages: true,
  };
  const parsed = await parseAsync(await blob.arrayBuffer(), options);
  signal.throwIfAborted();
  const nodes = await renderDocument(parsed, options);
  if (!nodes.some((n) => n instanceof Element && n.querySelector("section.docx")))
    throw new Error("Missing pages");
  return nodes;
}
