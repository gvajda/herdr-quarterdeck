// A board in the Obsidian Kanban plugin's format, as plain data: each heading is a lane, each
// top-level list item under it a card, whose indented lines are its body. Read only, so what
// isn't understood is left out of the view and never lost from the file.
const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^ {0,3}(?:[-*+]|\d+[.)])(?:[ \t]+(.*))?$/;
const CHECK = /^\[(.)\](?:[ \t]+|$)/;
// What can end a title: #tag (not only digits), @{date} or @[[date]], @@{time}.
const TRAILING = /(?:^|\s+)(?:#((?=[^\s#]*[^\s#\d])[\p{L}\p{N}_/-]+)|@(?:\{([^}]+)\}|\[\[([^\]]+)\]\])|@@\{([^}]+)\})\s*$/u;

// Whether a file's name matches one of `patterns`, where * is any text and ? one character.
export function matchesName(name, patterns) {
  return (Array.isArray(patterns) ? patterns : []).some(
    (pattern) =>
      typeof pattern === "string" &&
      new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "u").test(name),
  );
}

// Wikilinks read as their text: which file one means depends on the whole vault.
const plainLinks = (text) =>
  text.replace(/(`[^`]*`)|!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, code, page, alias) => code ?? alias ?? page);

// Obsidian shows every line of a card on its own line; Markdown needs two spaces for that.
function hardBreaks(lines) {
  let fenced = false;
  return lines
    .map((line) => {
      const edge = FENCE.test(line);
      if (edge) fenced = !fenced;
      return edge || fenced || !line.trim() ? line : `${line}  `;
    })
    .join("\n")
    .trimEnd();
}

function toCard({ line, check, lines }) {
  const [first, ...rest] = lines.flatMap((l, i) => (i ? [l] : l.split(/<br\s*\/?>/i)));
  let title = first.replace(/\s+\^[A-Za-z0-9-]+\s*$/, "");
  const chips = [];
  for (let m; (m = TRAILING.exec(title)); title = title.slice(0, m.index)) chips.unshift(m[1] ? `#${m[1]}` : (m[2] ?? m[3] ?? m[4]));
  const indent = /^(?:\t| {1,4})/.exec(rest.find((l) => l.trim()) ?? "")?.[0] ?? "";
  const body = rest.map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart()));
  while (body.length && !body.at(-1).trim()) body.pop();
  return { line, checked: check !== null && check !== " ", title: plainLinks(title.trim()), body: plainLinks(hardBreaks(body)), chips };
}

// -> [{ title, limit, done, archive, folded, cards: [{ line, checked, title, body, chips }] }]
export function parseBoard(text) {
  let lines = String(text ?? "").split(/\r?\n/);
  let collapsed = [];
  const settings = lines.findIndex((line) => line.startsWith("%% kanban:settings"));
  if (settings >= 0) {
    try {
      collapsed = JSON.parse(lines.slice(settings).find((line) => line.startsWith("{")))["list-collapse"] ?? [];
    } catch {}
    lines = lines.slice(0, settings);
  }
  let start = 0;
  if (lines[0]?.trim() === "---") start = lines.findIndex((line, i) => i > 0 && line.trim() === "---") + 1;
  const lanes = [];
  let raw = null; // The card being read.
  let fence = null;
  let rule = false; // The last line with text was a rule, which sets the archive apart.
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence)) fence = null;
      raw?.lines.push(line);
      continue;
    }
    if (!line.trim()) {
      raw?.lines.push("");
      continue;
    }
    const heading = HEADING.exec(line);
    const lane = lanes.at(-1);
    const wasRule = rule;
    rule = RULE.test(line);
    if (heading || rule) raw = null;
    if (heading) {
      const limit = /^(.*?)\s*\((\d+)\)$/.exec(heading[1]);
      const title = limit ? limit[1] : heading[1];
      lanes.push({ title, limit: limit ? Number(limit[2]) : 0, done: false, archive: wasRule && title === "Archive", raws: [] });
      continue;
    }
    if (rule) continue;
    const item = ITEM.exec(line);
    if (item && lane) {
      const content = item[1] ?? "";
      const check = CHECK.exec(content);
      raw = { line: i, check: check?.[1] ?? null, lines: [check ? content.slice(check[0].length) : content] };
      lane.raws.push(raw);
    } else if (raw) raw.lines.push(line);
    else if (lane && line.trim() === "**Complete**") lane.done = true;
    if (mark && raw) fence = mark;
  }
  return lanes.map(({ raws, ...lane }, i) => ({
    ...lane,
    folded: collapsed[i] === true || lane.done || lane.archive || /^done$/i.test(lane.title),
    cards: raws.map(toCard),
  }));
}
