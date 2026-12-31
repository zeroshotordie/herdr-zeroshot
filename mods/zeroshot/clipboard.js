// Cross-platform clipboard screenshot capture for Cmd+V / Ctrl+V image pasting inside the modal.
// Saves pasted images as PNGs under appHome()/data/<slug>/pasted/ (outside mods/ so saving never
// triggers a Herdr mod hot-reload).

import { checking, exec, window as win } from "herdr";
import { psLiteral } from "./catalog.js";
import { ensureDir, pastedDir } from "./config.js";
import { sanitizeForNetwork } from "./rewrite-core.js";

const DEFAULT_PRUNE_DAYS = 7;

/**
 * Removes pasted screenshot PNGs once they are `maxAgeDays` old (default 7 days) so local storage
 * never grows unbounded. Safe no-op when directory does not exist or during `herdr-app check`.
 */
export async function pruneStalePastedImages(maxAgeDays = DEFAULT_PRUNE_DAYS) {
  if (checking()) return;
  const days = Math.max(1, Math.floor(Number(maxAgeDays) || DEFAULT_PRUNE_DAYS));
  const dir = pastedDir();
  const platform = win()?.platform ?? "macos";
  try {
    if (platform === "windows") {
      const ps = `$d = ${psLiteral(dir)}; if (Test-Path -LiteralPath $d) { Get-ChildItem -LiteralPath $d -Filter 'clip-*.png' -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-${days}) } | Remove-Item -Force -ErrorAction SilentlyContinue }`;
      await exec("powershell", ["-NoProfile", "-Command", ps], { timeout: 5000 }).catch(() => null);
    } else {
      // find counts whole days and "+n" means more than n of them: "+7" would keep a file until
      // it is 8 days old.
      await exec(
        "find",
        [dir, "-maxdepth", "1", "-type", "f", "-name", "clip-*.png", "-mtime", `+${days - 1}`, "-delete"],
        { timeout: 5000 },
      ).catch(() => null);
    }
  } catch {}
}

export async function grabClipboardImage() {
  if (checking()) return { ok: false, error: "Disabled during check" };
  const dir = pastedDir();
  await ensureDir(dir);
  pruneStalePastedImages(DEFAULT_PRUNE_DAYS).catch(() => null);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const filePath = `${dir}/clip-${stamp}.png`;
  const platform = win()?.platform ?? "macos";

  try {
    if (platform === "macos") {
      // Standard macOS AppleScript: writes PNG bytes if clipboard holds an image, exits 1 otherwise.
      const script = [
        "on run argv",
        "  set outPath to item 1 of argv",
        "  try",
        "    set imgData to the clipboard as «class PNGf»",
        "  on error",
        "    error number 1",
        "  end try",
        "  set fRef to open for access POSIX file outPath with write permission",
        "  set eof fRef to 0",
        "  write imgData to fRef",
        "  close access fRef",
        "end run",
      ].join("\n");
      const r = await exec("osascript", ["-e", script, filePath], { timeout: 6000 });
      if (r.code === 0) return { ok: true, path: filePath };
      return { ok: false, empty: true };
    }

    if (platform === "linux") {
      const r = await exec(
        "sh",
        [
          "-c",
          'if command -v wl-paste >/dev/null 2>&1 && wl-paste --list-types 2>/dev/null | grep -q "image/png"; then wl-paste --type image/png > "$1" && [ -s "$1" ] || { rm -f "$1"; exit 1; }; elif command -v xclip >/dev/null 2>&1 && xclip -selection clipboard -t TARGETS -o 2>/dev/null | grep -q "image/png"; then xclip -selection clipboard -t image/png -o > "$1" && [ -s "$1" ] || { rm -f "$1"; exit 1; }; else exit 1; fi',
          "_",
          filePath,
        ],
        { timeout: 6000 },
      );
      if (r.code === 0) return { ok: true, path: filePath };
      return { ok: false, empty: true };
    }

    if (platform === "windows") {
      const ps = `Add-Type -AssemblyName System.Windows.Forms; $img = [System.Windows.Forms.Clipboard]::GetImage(); if ($null -eq $img) { exit 1 }; $img.Save(${psLiteral(filePath)}, [System.Drawing.Imaging.ImageFormat]::Png)`;
      const r = await exec("powershell", ["-NoProfile", "-Command", ps], { timeout: 6000 });
      if (r.code === 0) return { ok: true, path: filePath };
      return { ok: false, empty: true };
    }

    return { ok: false, empty: true };
  } catch (err) {
    return { ok: false, error: sanitizeForNetwork(err?.message ?? err) };
  }
}
