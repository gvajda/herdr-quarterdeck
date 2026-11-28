// Platform seam for every shell-out in this mod. Each platform's commands live in
// files/shell/<platform>.js as one object with the same methods (listing, cleanupListing,
// copyImage, fetchImage, removeCopies, openInEditor, openWithDefault, reveal, detectEditors, fileManager);
// this file only picks the object. To support a platform, add its file and its entry below.
// Herdr only says what this computer runs, so anything else gets macOS's commands.
import { BUSY, COPY_IMAGE } from "./shell/posix.js";
import { macos } from "./shell/macos.js";
import { windows, psQuote } from "./shell/windows.js";
import { linux, fileUri } from "./shell/linux.js";

export { BUSY, COPY_IMAGE, psQuote, fileUri };

const PLATFORMS = { macos, windows, linux };
const shellFor = (platform) => PLATFORMS[platform] ?? macos;

export const pickListing = (path, perFolder, platform) => shellFor(platform).listing(path, perFolder);
export const pickCleanupListing = (path, offset, platform) => shellFor(platform).cleanupListing(path, offset);
export const pickCopyImage = (src, cacheDir, start, ext, old, platform, retain = false) => shellFor(platform).copyImage(src, cacheDir, start, ext, old, retain);
export const pickFetchImage = (url, base, platform) => shellFor(platform).fetchImage(url, base);
export const pickRm = (paths, platform) => shellFor(platform).removeCopies(paths);
export const pickOpenInEditor = (editor, path, platform) => shellFor(platform).openInEditor(editor, path);
export const pickOpenWithDefault = (path, platform) => shellFor(platform).openWithDefault(path);
export const pickReveal = (path, platform) => shellFor(platform).reveal(path);
// Only Windows builds its file index with one command; other platforms walk the tree with listings.
export const pickIndex = (root, depth, bytes) => windows.index(root, depth, bytes);
export const pickDetectEditors = (baseEditors, extra, platform) => shellFor(platform).detectEditors([...baseEditors, ...extra]);

// --- A file manager of the person's own (settings.fileManager) ---
// Its command, then the file or folder: for Show in, the item; for the folder menu, the folder. On any platform.
export const pickOwnFileManager = (own, path) => ({ program: own.command[0], args: [...own.command.slice(1), path] });

// `own`: the person's file manager, named or not; else the platform's.
const fileManagerName = (platform, own) => (own ? own.name || "file manager" : shellFor(platform).fileManager);
export const revealLabel = (platform, own) => `Show in ${fileManagerName(platform, own)}`;
export const openFolderLabel = (platform, own) => `Open in ${fileManagerName(platform, own)}`;
export const revealError = (platform, own) => {
  const name = fileManagerName(platform, own);
  return `show it in ${name === "file manager" ? "the file manager" : name}`;
};

// UTF-8 text as base64 (Herdr's script engine has no btoa or TextEncoder).
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function base64Utf8(text) {
  const bytes = [];
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (b === undefined ? "=" : B64[(n >> 6) & 63]) + (c === undefined ? "=" : B64[n & 63]);
  }
  return out;
}

// Herdr's writeTextFile writes only on this computer, so a file on another machine is saved by
// this script there, with the same promise: written only if it still holds what was read.
// $1 the file, $2 how many of the rest are the expected text (-1: the file must not exist yet),
// then the expected text and the new text as base64 pieces (one argument can't be large).
// Exit 3: the file changed. The new text replaces the file in one step, keeping its mode.
export const REMOTE_WRITE = `f=$1; n=$2; shift 2; t="$f.herdr-write.$$"
if [ "$n" -lt 0 ]; then [ -e "$f" ] && exit 3
else
  i=0; for a; do [ $i -lt $n ] && printf %s "$a"; i=$((i+1)); done | base64 -d > "$t.e" || { rm -f "$t.e"; exit 1; }
  cmp -s "$t.e" "$f"; same=$?; rm -f "$t.e"; [ $same -eq 0 ] || exit 3
fi
i=0; for a; do [ $i -ge $n ] && printf %s "$a"; i=$((i+1)); done | base64 -d > "$t" || { rm -f "$t"; exit 1; }
[ -e "$f" ] && chmod "$(stat -c %a "$f" 2>/dev/null || stat -f %Lp "$f")" "$t"
mv -f "$t" "$f"`;
const PIECE = 60000;
const pieces = (text) => {
  const b = base64Utf8(text);
  const out = [];
  for (let i = 0; i < b.length; i += PIECE) out.push(b.slice(i, i + PIECE));
  return out;
};
export function pickRemoteWrite(path, text, expected) {
  const old = expected === null ? [] : pieces(expected);
  return { program: "sh", args: ["-c", REMOTE_WRITE, "remote-write", path, String(expected === null ? -1 : old.length), ...old, ...pieces(text)] };
}
