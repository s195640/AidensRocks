const fs = require('fs').promises;
const path = require('path');

// The converted images in a journey's webp/ folder ("<n>_<uuid>.webp"), in
// upload order, as many as fit in maxBytes. One that doesn't fit is skipped,
// so a smaller one after it can still go. Returns { attachments (for
// nodemailer), notAttached (how many were left out) }.
async function pickEmailAttachments(webpDir, maxBytes) {
  const names = await fs.readdir(webpDir);
  const files = await Promise.all(
    names.map(async (name) => ({ name, size: (await fs.stat(path.join(webpDir, name))).size }))
  );
  const order = (name) => parseInt(name, 10) || Number.MAX_SAFE_INTEGER;
  files.sort((a, b) => order(a.name) - order(b.name) || a.name.localeCompare(b.name));

  const attachments = [];
  let used = 0;
  for (const file of files) {
    if (used + file.size > maxBytes) continue;
    used += file.size;
    attachments.push({ filename: file.name, path: path.join(webpDir, file.name) });
  }
  return { attachments, notAttached: files.length - attachments.length };
}

module.exports = pickEmailAttachments;
