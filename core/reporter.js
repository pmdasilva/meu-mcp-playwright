import fs from "node:fs/promises";
import path from "node:path";

export async function salvarScreenshot(page, filename, maskedSelectors = []) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await page.screenshot({
    path: filename,
    fullPage: true,
    mask: maskedSelectors.map(selector => page.locator(selector))
  });
  return filename;
}
