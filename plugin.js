// Inline SVG attachment renderer: draws an attached .svg file inline instead of a file card.
//
// The SVG is fetched, checked to be an <svg> document, and shown through an
// <img> from a blob URL. An SVG drawn as an image runs no scripts and loads
// nothing external, so a sender can't run code or track readers with it.
// Anything that fails (too big, not SVG, offline) falls back to the host's
// ordinary file card.

export const inject = ["react", "conversation"];

const MAX_BYTES = 5 * 1024 * 1024;
const SVG_NAME = /\.svgz?$/i;
const SVG_MIME = /^image\/svg\+xml\b/i;

function isSvg(attachment) {
  if (!attachment || attachment.kind === "video" || attachment.kind === "audio") return false;
  const name = attachment.name || nameFromUrl(attachment.url);
  return SVG_MIME.test(attachment.mime || "") || SVG_NAME.test(name);
}

function nameFromUrl(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
  } catch {
    return "";
  }
}

class NotSvg extends Error {}

/** The response's text, refused past MAX_BYTES as it arrives. */
async function readCapped(response) {
  if (Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    throw new NotSvg("too large");
  }
  const reader = response.body?.getReader();
  if (!reader) return response.text();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new NotSvg("too large");
    }
    chunks.push(value);
  }
  return new Blob(chunks).text();
}

/** Parses the text and returns its intrinsic size, or throws NotSvg. */
function inspect(text) {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg" || doc.getElementsByTagName("parsererror").length)
    throw new NotSvg("not svg");
  const num = (v) => {
    const n = parseFloat(v || "");
    return Number.isFinite(n) && n > 0 && !/%$/.test(v) ? n : undefined;
  };
  const box = (root.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const vbW = box.length === 4 && box[2] > 0 ? box[2] : undefined;
  const vbH = box.length === 4 && box[3] > 0 ? box[3] : undefined;
  let width = num(root.getAttribute("width")) ?? vbW;
  let height = num(root.getAttribute("height")) ?? vbH;
  if (width && !height && vbW && vbH) height = (width * vbH) / vbW;
  if (height && !width && vbW && vbH) width = (height * vbW) / vbH;
  return { width, height };
}

export function apply(ctx) {
  const React = ctx.react;
  const h = React.createElement;
  const ui = ctx.reflect.get("ui");

  function SvgAttachment(props) {
    const { attachment, source, placement, FileCard, onRemove } = props;
    const [state, setState] = React.useState({ status: "loading" });
    const [open, setOpen] = React.useState(false);
    const [backdrop, setBackdrop] = React.useState("light");
    const name = attachment.name || nameFromUrl(attachment.url) || "image.svg";

    React.useEffect(() => {
      const controller = new AbortController();
      let url;
      setState({ status: "loading" });
      fetch(source, { signal: controller.signal })
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return readCapped(response);
        })
        .then((text) => {
          const size = inspect(text);
          url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
          if (controller.signal.aborted) return;
          setState({ status: "ready", url, ...size });
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setState({ status: "failed", reason: error instanceof NotSvg ? error.message : "unavailable" });
        });
      return () => {
        controller.abort();
        if (url) URL.revokeObjectURL(url);
      };
    }, [source]);

    const fileCard = FileCard
      ? h(FileCard, {
          attachment,
          source,
          typeLabel: "SVG",
          onOpenLink: (u) => (props.open ? props.open(u) : false),
        })
      : null;

    if (state.status === "failed") return fileCard || h("span", null, name);

    const composer = placement === "composer";
    const background =
      backdrop === "light"
        ? "#ffffff"
        : backdrop === "dark"
          ? "#1f1f1f"
          : "repeating-conic-gradient(var(--color-border, #ccc) 0% 25%, transparent 0% 50%) 50% / 16px 16px";

    const image = (style) =>
      state.status === "ready"
        ? h("img", {
            src: state.url,
            alt: name,
            draggable: false,
            style: { display: "block", maxWidth: "100%", height: "auto", ...style },
          })
        : h("div", {
            "aria-busy": true,
            style: { width: 160, height: 120, borderRadius: 8, background: "var(--color-surface-muted, rgba(127,127,127,.12))" },
          });

    // A bare intrinsic size keeps tiny icons from blowing up and huge ones in bounds.
    const inlineWidth = state.width ? Math.min(state.width, composer ? 96 : 480) : composer ? 96 : 320;

    const tile = h(
      "button",
      {
        type: "button",
        title: composer ? name : `${name} — click to enlarge`,
        onClick: composer ? undefined : () => setOpen(true),
        style: {
          all: "unset",
          cursor: composer ? "default" : "zoom-in",
          display: "inline-block",
          maxWidth: "100%",
          padding: composer ? 4 : 8,
          borderRadius: 10,
          background,
          border: "1px solid var(--color-border, rgba(127,127,127,.25))",
          boxSizing: "border-box",
        },
      },
      image({ width: inlineWidth, maxHeight: composer ? 96 : 360, objectFit: "contain" }),
    );

    const removeButton =
      composer && onRemove
        ? h(
            "button",
            {
              type: "button",
              "aria-label": `Remove ${name}`,
              onClick: onRemove,
              style: {
                position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: 10,
                border: "none", cursor: "pointer", fontSize: 12, lineHeight: "20px", padding: 0,
                background: "var(--color-text, #222)", color: "var(--color-background, #fff)",
              },
            },
            "×",
          )
        : null;

    const backdrops = ["light", "dark", "checker"].map((id) =>
      h(
        "button",
        {
          key: id,
          type: "button",
          "aria-pressed": backdrop === id,
          onClick: () => setBackdrop(id),
          style: {
            font: "inherit", fontSize: 12, padding: "2px 8px", borderRadius: 6, cursor: "pointer",
            border: "1px solid var(--color-border, rgba(127,127,127,.3))",
            background: backdrop === id ? "var(--color-surface-muted, rgba(127,127,127,.15))" : "transparent",
            color: "inherit",
          },
        },
        id === "light" ? "Light" : id === "dark" ? "Dark" : "Transparent",
      ),
    );

    const viewerBody = h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: "var(--space-2, 8px)" } },
      h("div", { style: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" } },
        ...backdrops,
        state.width && state.height
          ? h("span", { style: { fontSize: 12, opacity: 0.7, marginLeft: "auto" } },
              `${Math.round(state.width)} × ${Math.round(state.height)}`)
          : null,
      ),
      h("div", {
        style: {
          background, borderRadius: 10, padding: 12, overflow: "auto", maxHeight: "70vh",
          display: "flex", justifyContent: "center",
        },
      }, image({ width: "100%", maxHeight: "65vh", objectFit: "contain" })),
      fileCard,
    );

    const viewer =
      !composer && open
        ? ui && ui.Dialog
          ? h(ui.Dialog, { open, onOpenChange: setOpen, title: name, children: viewerBody })
          : h("div", {
              role: "dialog",
              "aria-label": name,
              onClick: (e) => e.target === e.currentTarget && setOpen(false),
              onKeyDown: (e) => e.key === "Escape" && setOpen(false),
              style: {
                position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,.6)",
                display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
              },
            }, h("div", { className: "ui-card", style: { padding: 16, maxWidth: "90vw", maxHeight: "90vh", overflow: "auto" } }, viewerBody))
        : null;

    return h(
      "div",
      { style: { position: "relative", display: "inline-flex", flexDirection: "column", gap: 4, maxWidth: "100%" } },
      tile,
      composer ? null : h("span", { style: { fontSize: 12, opacity: 0.7, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, name),
      removeButton,
      viewer,
    );
  }

  ctx.conversation.registerAttachment({
    id: "svg",
    title: "Inline SVG attachment renderer",
    matches: isSvg,
    order: -10,
    component: SvgAttachment,
  });
}
