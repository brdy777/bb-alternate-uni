"""Synthesize raw session planning data into the repository session format."""

from __future__ import annotations

import argparse
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import urlopen
from datetime import date


ROOT = Path(__file__).resolve().parents[1]
EPISODE_RE = re.compile(r"\bS([0-9]{1,2})E([0-9]{1,2})\b", re.IGNORECASE)
SEASON_LENGTHS = (6, 13, 13, 13, 16)
WRITER_RE = re.compile(
    r"^[ \t]*(?:(?:\[\d{1,2}:\d{2}(?:[ \t]+[AP]M)?\]|M\])[ \t]*)?"
    r"(?:<(?P<bracketed>[A-Za-z][A-Za-z0-9 ._-]{0,39})>"
    r"|(?P<plain>[A-Za-z][A-Za-z0-9 ._-]{0,39}):)[ \t]*",
    re.IGNORECASE | re.MULTILINE,
)
FRONTMATTER_TITLE_RE = re.compile(r"(?im)^title:[ \t]*(.+)$")
HEADING_RE = re.compile(r"(?m)^#{1,6}\s+(.+)$")
BLOCK_TAGS = {"p", "div", "li", "br", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section"}
HIDDEN_TAGS = {"script", "style", "template"}
METADATA_LABELS = {"author", "date", "episode", "episodes", "ideas", "notes", "source",
                   "status", "title", "topic", "writer", "writers"}


class TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.title = []
        self.in_title = False
        self.hidden = []

    def handle_starttag(self, tag, attrs):
        if tag in HIDDEN_TAGS:
            self.hidden.append(tag)
        if self.hidden:
            return
        if tag == "title":
            self.in_title = True
        if tag in BLOCK_TAGS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        if tag == "title":
            self.in_title = False
        if tag in BLOCK_TAGS and tag != "br":
            self.parts.append("\n")

    def handle_data(self, data):
        if self.hidden:
            return
        if self.in_title:
            self.title.append(data)
        else:
            self.parts.append(data)


def read_source(source: str) -> tuple[str, str | None]:
    if source == "-":
        return sys.stdin.read(), None
    parsed = urlparse(source)
    if parsed.scheme in {"http", "https"}:
        with urlopen(source, timeout=30) as response:
            content = response.read().decode(response.headers.get_content_charset() or "utf-8", "replace")
        return content, "public web page"

    path = Path(source).expanduser()
    if not path.is_absolute():
        path = (ROOT / path).resolve()
    if not path.is_file():
        raise FileNotFoundError(f"Source does not exist: {path}")
    with path.open(encoding="utf-8", newline="") as stream:
        return stream.read(), "local file"


def to_plain_text(raw: str) -> tuple[str, str | None]:
    stripped = raw.lstrip()
    if stripped.startswith("{") or stripped.startswith("["):
        try:
            value = json.loads(stripped)
            return json_to_text(value), None
        except json.JSONDecodeError:
            pass
    if re.search(r"<(?:html|body|main|article|section|h[1-6]|p|div)\b[^>]*>", stripped, re.I):
        parser = TextExtractor()
        parser.feed(raw)
        parser.close()
        text = "\n".join(" ".join(line.split()) for line in "".join(parser.parts).splitlines())
        text = re.sub(r"\n{3,}", "\n\n", text).strip()
        return text, " ".join("".join(parser.title).split()) or None
    return "\n".join(raw.splitlines()).strip(), None


def json_to_text(value, prefix: str = "") -> str:
    if isinstance(value, dict):
        lines = []
        for key, item in value.items():
            label = str(key).replace("_", " ").strip()
            if isinstance(item, (dict, list)):
                lines.append(f"{prefix}{label}:")
                lines.append(json_to_text(item, prefix + "  "))
            else:
                lines.append(f"{prefix}{label}: {item}")
        return "\n".join(lines)
    if isinstance(value, list):
        lines = []
        for item in value:
            if isinstance(item, (dict, list)):
                lines.append(json_to_text(item, prefix))
            else:
                lines.append(f"{prefix}- {item}")
        return "\n".join(lines)
    return f"{prefix}{value}"


def yaml_scalar(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def infer_title(text: str, fallback: str) -> str:
    match = FRONTMATTER_TITLE_RE.search(text)
    if match:
        title = match.group(1).strip()
        if title.startswith('"') and title.endswith('"'):
            try:
                return json.loads(title)
            except json.JSONDecodeError:
                pass
        if len(title) >= 2 and title[0] == title[-1] and title[0] in "'\"":
            return title[1:-1]
        if title:
            return title
    heading = HEADING_RE.search(text)
    if heading:
        title = heading.group(1).strip().strip("# ")
        if title and len(title) <= 120:
            return title
    first_line = next((line.strip(" -*#") for line in text.splitlines() if line.strip()), "")
    first_line = WRITER_RE.sub("", first_line, count=1)
    if first_line and len(first_line) <= 120:
        return first_line
    return fallback or "Imported Writing Session"


def infer_writers(text: str) -> list[str]:
    writers = []
    seen = set()
    for match in WRITER_RE.finditer(text):
        name = (match["bracketed"] or match["plain"]).strip()
        normalized = name.casefold()
        if normalized not in seen and normalized not in METADATA_LABELS | {"anonymous", "anonymous writer"}:
            writers.append(name)
            seen.add(normalized)
    return writers


def episode_code(match: re.Match[str]) -> str | None:
    season, episode = map(int, match.groups())
    if 1 <= season <= len(SEASON_LENGTHS) and 1 <= episode <= SEASON_LENGTHS[season - 1]:
        return f"S{season:02}E{episode:02}"
    return None


def infer_episodes(text: str) -> list[str]:
    return sorted({code for match in EPISODE_RE.finditer(text) if (code := episode_code(match))})


def normalize_riffs(text: str) -> str:
    lines = []
    previous_blank = False
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            if lines and not previous_blank:
                lines.append("")
            previous_blank = True
            continue
        previous_blank = False
        line = re.sub(r"^\[\d{1,2}:\d{2}(?:\s+[AP]M)?\]\s*", "", line, flags=re.I)
        line = re.sub(r"^\d{1,2}:\d{2}(?:\s+[AP]M)?\s*", "", line, flags=re.I)
        line = re.sub(r"^M\]", "", line)
        line = re.sub(r"^<([A-Za-z][A-Za-z0-9 ._-]{0,39})>\s*", r"\1: ", line)
        if line.startswith(("---", "```")):
            continue
        if line.startswith("#"):
            line = line.lstrip("#").strip()
        if not line.startswith(("-", "* ", "*", "> ", "|")):
            line = "- " + line
        elif line.startswith("*") and not line.startswith("* "):
            line = "- " + line[1:].strip()
        lines.append(line)
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines) or "- *(No raw notes provided)*"


def synthesize(
    text: str,
    *,
    date_value: str,
    topic: str = "",
    writers: list[str] | None = None,
    episodes: list[str] | None = None,
    source_label: str = "",
) -> str:
    plain, embedded_title = to_plain_text(text)
    title = " ".join(topic.split()) or embedded_title or infer_title(plain, "Imported Writing Session")
    detected_writers = infer_writers(plain)
    writer_list = [" ".join(writer.split()) for writer in writers or [] if writer.strip()]
    writer_list = writer_list or detected_writers or ["Anonymous Writer"]
    episode_list = infer_episodes(plain) if episodes is None else parse_csv_episodes(" ".join(episodes))

    normalized = normalize_riffs(plain)
    fence = "~" * max(3, 1 + max(map(len, re.findall(r"~+", text)), default=0))
    writer_yaml = "\n".join(f"  - {yaml_scalar(writer)}" for writer in writer_list)
    episode_yaml = "\n" + "\n".join(f"  - {episode}" for episode in episode_list) if episode_list else " []"
    episode_text = " · ".join(f"`{episode}`" for episode in episode_list) if episode_list else "*(General / Lore)*"
    source_label = " ".join(source_label.split())
    source_note = f"\n\n## Source Context\n\nSynthesized from {source_label}.\n" if source_label else ""

    return (
        f"---\n"
        f"date: {date_value}\n"
        f"title: {yaml_scalar(title)}\n"
        f"writers:\n{writer_yaml}\n"
        f"episodes:{episode_yaml}\n"
        f"status: raw\n"
        f"---\n\n"
        f"# {date_value} · {title}\n\n"
        f"**Writers in the room:** {', '.join(writer_list)}\n"
        f"**Episodes touched:** {episode_text}\n"
        f"{source_note}\n"
        f"## Warm-up / What We're Riffing On\n\n"
        f"{title}\n\n"
        f"## Raw Riffs & Ideas (No Filter!)\n\n"
        f"{normalized}\n\n"
        f"## Original input\n\n{fence}\n{text}\n{fence}\n\n"
        f"## Synthesized Takeaways\n\n"
        f"- Review the raw notes above for keeper ideas.\n"
        f"- Promote confirmed cast, lore, episode beats, or canon forks to the relevant repository section.\n\n"
        f"## Keepers to Slot Elsewhere (Post-Session Checklist)\n\n"
        f"- [ ] Slot episode beats into `episodes/`\n"
        f"- [ ] Update `lore/` or `decisions/` if needed\n"
    )


def slug(value: str) -> str:
    result = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return result[:48].rstrip("-") or "riff-session"


def parse_csv_episodes(value: str) -> list[str]:
    episodes = set()
    for raw in value.replace(",", " ").split():
        match = EPISODE_RE.fullmatch(raw)
        code = episode_code(match) if match else None
        if code is None:
            raise ValueError(f"Invalid Breaking Bad episode code: {raw}")
        episodes.add(code)
    return sorted(episodes)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", nargs="?", default="-", help="Local file, HTTP(S) URL, or - for stdin")
    parser.add_argument("--topic", default="", help="Override the synthesized session title")
    parser.add_argument("--writer", action="append", default=[], help="Writer name; repeat as needed")
    parser.add_argument("--episodes", default="", help="Comma-separated episode codes")
    parser.add_argument("--date", default=date.today().isoformat(), help="Session date (YYYY-MM-DD)")
    destination = parser.add_mutually_exclusive_group()
    destination.add_argument("--output", type=Path, help="Write to this path instead of stdout")
    destination.add_argument("--write", action="store_true", help="Write a new file in sessions/")
    args = parser.parse_args()

    try:
        args.date = date.fromisoformat(args.date).isoformat()
        episodes = parse_csv_episodes(args.episodes) if args.episodes.strip() else None
        raw, source_label = read_source(args.source)
        markdown = synthesize(
            raw,
            date_value=args.date,
            topic=args.topic,
            writers=args.writer or None,
            episodes=episodes,
            source_label=source_label or "standard input",
        )

        if args.write or args.output:
            if args.output:
                output = args.output
                if not output.is_absolute():
                    output = ROOT / output
            else:
                plain, embedded_title = to_plain_text(raw)
                title = args.topic.strip() or embedded_title or infer_title(plain, "Imported Writing Session")
                output = ROOT / "sessions" / f"{args.date}-{slug(title)}.md"
            output.parent.mkdir(parents=True, exist_ok=True)
            base = output
            counter = 1
            while True:
                try:
                    with output.open("x", encoding="utf-8", newline="") as stream:
                        stream.write(markdown)
                    break
                except FileExistsError:
                    if args.output:
                        raise
                    counter += 1
                    output = base.with_name(f"{base.stem}-{counter}.md")
            print(output.relative_to(ROOT) if output.is_relative_to(ROOT) else output)
        else:
            sys.stdout.write(markdown)
        return 0
    except (OSError, UnicodeDecodeError, ValueError) as error:
        parser.exit(1, f"error: {error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
