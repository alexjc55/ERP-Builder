import { useLayoutEffect, useState } from "react";

// No document scripts, network resources, forms or navigation. Same-origin lets
// the parent populate the otherwise empty frame without serializing user HTML.
const frameSource = `<!doctype html><html><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<style>
html,body{margin:0;background:#eef2f7}
body{font-family:Arial,sans-serif}
body .docx-wrapper{padding:12px 0;background:transparent;gap:14px;width:max-content;min-width:100%}
body .docx-wrapper>section.docx{margin:0;box-shadow:0 1px 6px #25345330;flex:none}
body.preview .docx-wrapper>section.docx:not(:first-child){display:none}
body.preview .docx-wrapper{padding:0}
body.preview{overflow:hidden}
body .docx a{pointer-events:none}
body .docx table{max-width:100%;table-layout:fixed}
body .docx td{overflow-wrap:anywhere}
</style></head><body></body></html>`;

export function WordPreview({
  nodes,
  full,
  zoom,
  name,
}: {
  nodes: Node[];
  full: boolean;
  zoom: number;
  name: string;
}) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  useLayoutEffect(() => {
    const doc = frame?.contentDocument;
    if (!doc || !frame) return;
    doc.body.className = full ? "" : "preview";
    doc.body.replaceChildren(...nodes.map((n) => doc.importNode(n, true)));
    for (const a of doc.querySelectorAll("a")) a.removeAttribute("href");
    // Word uses logical left/right alignment in bidi paragraphs.
    for (const paragraph of doc.querySelectorAll("p")) {
      const style = paragraph.style;
      if (style.direction !== "rtl") continue;
      if (style.textAlign === "left") style.textAlign = "start";
      else if (style.textAlign === "right") style.textAlign = "end";
    }
    const pages = Array.from(doc.querySelectorAll<HTMLElement>("section.docx"));
    const wrapper = doc.querySelector<HTMLElement>(".docx-wrapper");
    if (!wrapper || !pages.length) return;
    const fit = () => {
      const width = Math.max(...pages.map((p) => p.offsetWidth), 1);
      // Google Docs exports can represent several printed pages as one tall section.
      const paperHeight = parseFloat(doc.defaultView!.getComputedStyle(pages[0]!).minHeight);
      const height = paperHeight > 0 ? paperHeight : Math.min(pages[0]!.offsetHeight, width * 1.42);
      const scale = full
        ? Math.min(1, (doc.documentElement.clientWidth - 20) / width) * zoom
        : Math.min(frame.clientWidth / width, frame.clientHeight / height);
      const level = Math.max(0.01, Math.floor(scale * 1000) / 1000);
      if (Number(wrapper.style.zoom) !== level) wrapper.style.zoom = String(level);
    };
    fit();
    let pending = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(fit);
    });
    observer.observe(frame);

    return () => {
      cancelAnimationFrame(pending);
      observer.disconnect();
    };
  }, [frame, nodes, full, zoom]);
  return (
    <iframe
      title={name}
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={frameSource}
      onLoad={(e) => setFrame(e.currentTarget)}
      tabIndex={full ? 0 : -1}
      className="block h-full w-full border-0"
    />
  );
}
