"""Builds art/slow-current-explorer.html from the algorithmic-art viewer template,
art/explorer-body.html and the shared engine in src/lib/slow-current.js.

Run from rise-web/:  python3 art/build-explorer.py
"""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
template = Path.home() / "Documents/Prodjects/.claude/skills/algorithmic-art/templates/viewer.html"

src = template.read_text()
head = src[: src.index("<body>")]
head = head.replace("<title>Generative Art Viewer</title>", "<title>Slow Current · Rise hero explorer</title>")
head = head.replace(
    "</style>",
    """    .hint { font-size: 12px; color: var(--anthropic-mid-gray); line-height: 1.5; margin-top: 8px; }
        .button-row + .button-row { margin-top: 8px; }
        #canvas-container { max-width: 1280px; cursor: crosshair; }
    </style>""",
)

engine = (root / "src/lib/slow-current.js").read_text().replace("export ", "")
body = (root / "art/explorer-body.html").read_text().replace("/*__ENGINE__*/", engine)

out = root / "art/slow-current-explorer.html"
out.write_text(head + body)
print(f"wrote {out}")
