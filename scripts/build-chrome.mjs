#!/usr/bin/env node
/*
 * Monta a versão Chrome (Manifest V3) em dist/chrome/ e o zip para a Chrome Web Store.
 *
 * Reaproveita os arquivos do Firefox (popup, textos, destaque na barra, leitura da
 * playlist) e acrescenta os da pasta chrome/. A versão vem do manifest.json da raiz.
 *
 *   node scripts/build-chrome.mjs           -> dist/chrome/ + dist/vod_unmuter_for_twitch-chrome-X.Y.Z.zip
 *   node scripts/build-chrome.mjs --no-zip  -> só a pasta
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'chrome');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function copy(rel, dest = rel) {
  const from = path.join(ROOT, rel);
  const to = path.join(OUT, dest);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

function write(rel, content) {
  const to = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, content);
}

export function build({ zip = true } = {}) {
  const version = JSON.parse(read('manifest.json')).version;

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  // Compartilhado com o Firefox
  copy('_locales');
  copy('src/playlist.js');
  copy('src/content.js');
  copy('src/content.css');
  copy('popup/popup.css');
  copy('popup/popup.js');
  copy('LICENSE');
  const popupHtml = read('popup/popup.html');
  const withCompat = popupHtml.replace(
    '<script src="../src/playlist.js"></script>',
    '<script src="../compat.js"></script>\n  <script src="../src/playlist.js"></script>'
  );
  if (withCompat === popupHtml) throw new Error('popup.html: não achei onde incluir o compat.js');
  write('popup/popup.html', withCompat);

  // Só do Chrome
  for (const f of ['background.js', 'bridge.js', 'compat.js', 'core.js']) copy(`chrome/${f}`, f);
  copy('chrome/icons', 'icons');

  const prelude = [read('src/playlist.js'), read('chrome/core.js'), read('chrome/worker-boot.js')].join('\n;\n');
  const inject = read('chrome/inject.js');
  if (!inject.includes('__TVU_WORKER_PRELUDE__;')) throw new Error('inject.js: marcador __TVU_WORKER_PRELUDE__ não encontrado');
  write('inject.js', inject.replace('__TVU_WORKER_PRELUDE__;', () => `${JSON.stringify(prelude)};`));

  const manifest = JSON.parse(read('chrome/manifest.json'));
  manifest.version = version;
  write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

  checkManifestFiles(manifest);

  let zipPath = null;
  if (zip) {
    zipPath = path.join(DIST, `vod_unmuter_for_twitch-chrome-${version}.zip`);
    fs.writeFileSync(zipPath, makeZip(OUT));
  }
  return { version, dir: OUT, zipPath };
}

/** Confere se todo arquivo citado no manifest existe na pasta gerada. */
function checkManifestFiles(manifest) {
  const files = new Set([manifest.background.service_worker, manifest.action.default_popup]);
  for (const icon of Object.values(manifest.icons)) files.add(icon);
  for (const icon of Object.values(manifest.action.default_icon)) files.add(icon);
  for (const cs of manifest.content_scripts) for (const f of [...(cs.js || []), ...(cs.css || [])]) files.add(f);
  const missing = [...files].filter((f) => !fs.existsSync(path.join(OUT, f)));
  if (missing.length) throw new Error(`Arquivos citados no manifest e ausentes: ${missing.join(', ')}`);
  for (const key of ['extName', 'extDescription']) {
    for (const locale of fs.readdirSync(path.join(OUT, '_locales'))) {
      const msgs = JSON.parse(fs.readFileSync(path.join(OUT, '_locales', locale, 'messages.json'), 'utf8'));
      if (!msgs[key]) throw new Error(`_locales/${locale}: falta a mensagem ${key}`);
    }
  }
}

/* ------------------------------------------------------------------ zip */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
    });
}

/** Zip simples (deflate), sem dependências. Datas fixas para o arquivo sair sempre igual. */
function makeZip(dir) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const DOS_TIME = 0;
  const DOS_DATE = (1 << 5) | 1; // 1980-01-01

  for (const name of listFiles(dir)) {
    const data = fs.readFileSync(path.join(dir, name));
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nomes em UTF-8
    local.writeUInt16LE(8, 8);      // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, deflated);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + deflated.length;
  }

  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8);
  end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = build({ zip: !process.argv.includes('--no-zip') });
  console.log(`Versão Chrome ${result.version} pronta em ${path.relative(ROOT, result.dir)}/`);
  if (result.zipPath) console.log(`Zip: ${path.relative(ROOT, result.zipPath)}`);
}
