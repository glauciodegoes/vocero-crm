"use strict";

const fs = require("node:fs");
const path = require("node:path");

const file = process.env.META_APP_SECRET_FILE;
if (file) {
  let fd;
  try {
    if (!path.isAbsolute(file) || process.env.META_APP_SECRET) throw new Error();
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > 4096 || (stat.mode & 0o077) !== 0) {
      throw new Error();
    }
    const secret = fs.readFileSync(fd, "utf8").replace(/\r?\n$/, "");
    if (!secret || secret.includes("\0")) throw new Error();
    // Imagem de producao anterior ao bootstrap por globalThis: o codigo
    // le META_APP_SECRET do ambiente. Preload roda antes do servidor.
    process.env.META_APP_SECRET = secret;
  } catch {
    process.stderr.write("[secret-bootstrap] META_APP_SECRET_FILE inválido; inicialização cancelada\n");
    process.exit(78);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
