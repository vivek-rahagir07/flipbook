import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { put as blobPut, get as blobGet, list as blobList, del as blobDel, issueSignedToken } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken, handleUploadPresigned } from '@vercel/blob/client';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createSampleBookPdfBuffer } from './samplePdf.js';
import {
  fetchGoogleDriveFileMeta,
  hasGoogleDriveConfig,
  uploadPdfToGoogleDrive,
} from './googleDrive.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const IS_VERCEL = Boolean(process.env.VERCEL);
const HAS_BLOB_RW_TOKEN = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const HAS_BLOB = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const STORAGE_DIR = IS_VERCEL ? path.join('/tmp', 'folio-storage') : path.join(ROOT_DIR, 'storage');
const PDF_DIR = path.join(STORAGE_DIR, 'pdfs');
const TMP_DIR = path.join(STORAGE_DIR, 'tmp');
const BOOKS_DB_PATH = path.join(STORAGE_DIR, 'books.json');
const PORT = Number(process.env.PORT) || 3000;

let storageReadyPromise = null;
function ensureStorage() {
  if (!storageReadyPromise) {
    storageReadyPromise = Promise.all([
      fsp.mkdir(PDF_DIR, { recursive: true }),
      fsp.mkdir(TMP_DIR, { recursive: true }),
    ]);
  }
  return storageReadyPromise;
}

let writeQueue = Promise.resolve();

async function readLocalBooksDb() {
  await ensureStorage();
  try {
    const raw = await fsp.readFile(BOOKS_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

function writeLocalBooksDb(books) {
  const payload = JSON.stringify(books, null, 2);
  writeQueue = writeQueue.then(async () => {
    await ensureStorage();
    const tmpPath = `${BOOKS_DB_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmpPath, payload, 'utf8');
    await fsp.rename(tmpPath, BOOKS_DB_PATH);
  });
  return writeQueue;
}

// Blob-backed metadata & PDF helpers (supports both public and private Vercel Blob stores)
let detectedBlobAccess = null;

async function blobPutSmart(pathname, body, contentType) {
  const tryOrder = detectedBlobAccess === 'private' ? ['private', 'public'] : ['public', 'private'];
  let lastErr;
  for (const access of tryOrder) {
    try {
      const res = await blobPut(pathname, body, {
        access,
        contentType,
        allowOverwrite: true,
        addRandomSuffix: false,
      });
      detectedBlobAccess = access;
      return { ...res, access };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function blobGetSmart(urlOrPathname, accessHint, useCache = true) {
  const tryOrder = accessHint
    ? [accessHint, accessHint === 'public' ? 'private' : 'public']
    : detectedBlobAccess === 'private'
    ? ['private', 'public']
    : ['public', 'private'];

  for (const access of tryOrder) {
    try {
      const res = await blobGet(urlOrPathname, { access, useCache });
      if (res && res.statusCode === 200 && res.stream) {
        detectedBlobAccess = access;
        return { ...res, access };
      }
    } catch {
      // Try next access mode
    }
  }
  return null;
}

async function getBlobBook(id) {
  const result = await blobGetSmart(`meta/${id}.json`, undefined, false);
  if (result?.stream) {
    const text = await new Response(result.stream).text();
    return JSON.parse(text);
  }
  return null;
}

async function saveBlobBook(book) {
  await blobPutSmart(`meta/${book.id}.json`, JSON.stringify(book), 'application/json');
}

async function listBlobBooks() {
  const { blobs } = await blobList({ prefix: 'meta/', limit: 200 });
  const results = await Promise.all(
    blobs
      .filter((b) => b.pathname.endsWith('.json'))
      .map(async (b) => {
        try {
          const res = await blobGetSmart(b.url, undefined, false);
          if (!res?.stream) return null;
          const text = await new Response(res.stream).text();
          return JSON.parse(text);
        } catch {
          return null;
        }
      })
  );
  return results.filter(Boolean);
}

async function deleteBlobBook(id) {
  const targets = [];
  const metaList = await blobList({ prefix: `meta/${id}.json`, limit: 5 });
  for (const b of metaList.blobs) targets.push(b.url);
  const pdfList = await blobList({ prefix: `pdfs/${id}.pdf`, limit: 5 });
  for (const b of pdfList.blobs) targets.push(b.url);
  if (targets.length > 0) {
    await blobDel(targets);
  }
}

function slugifyTitle(input) {
  const cleaned = String(input || '')
    .replace(/\.pdf$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return cleaned || 'book';
}

function generateBookId(title) {
  const slug = slugifyTitle(title);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${slug}-${suffix}`;
}

function isValidId(id) {
  if (typeof id !== 'string') return false;
  if (/^gd-[A-Za-z0-9_-]{8,128}$/.test(id)) return true;
  return /^[a-z0-9][a-z0-9-]{1,64}$/.test(id);
}

function getGoogleDriveIdFromBookId(id) {
  if (typeof id === 'string' && /^gd-[A-Za-z0-9_-]{8,128}$/.test(id)) {
    return id.slice(3);
  }
  return null;
}

function isSampleBookId(id) {
  return id === 'sample-architecture-book' || /^the-architecture-of-the-turned-page-[a-f0-9]{6}$/.test(id);
}

function buildSampleBookMeta(id) {
  const buf = createSampleBookPdfBuffer();
  return {
    id,
    title: 'The Architecture of the Turned Page',
    author: 'Folio Press',
    originalFilename: 'the-architecture-of-the-turned-page.pdf',
    fileSize: buf.length,
    pageCount: 8,
    theme: 'parchment',
    hardCover: true,
    soundEnabled: true,
    createdAt: new Date().toISOString(),
    views: 0,
    isSample: true,
  };
}

function resolvePdfPath(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,64}$/.test(id)) return null;
  const resolved = path.resolve(PDF_DIR, `${id}.pdf`);
  if (!resolved.startsWith(PDF_DIR + path.sep)) return null;
  return resolved;
}

async function hasPdfHeader(filePath) {
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(5);
    const { bytesRead } = await fh.read(buf, 0, 5, 0);
    return bytesRead === 5 && buf.toString('ascii') === '%PDF-';
  } finally {
    await fh.close();
  }
}

function normalizeTheme(theme) {
  return ['parchment', 'studio', 'midnight'].includes(theme) ? theme : 'parchment';
}

// SSRF protection for /api/proxy-pdf
function isPrivateOrBlockedIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

function extractGoogleDriveId(parsed) {
  if (parsed.hostname === 'drive.google.com' || parsed.hostname === 'drive.usercontent.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([^/]+)/);
    if (fileMatch) return fileMatch[1];
    const idParam = parsed.searchParams.get('id');
    if (idParam) return idParam;
  }
  return null;
}

function normalizeExternalPdfUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  // Google Drive file links -> direct usercontent download URL (bypasses scan warning)
  const driveId = extractGoogleDriveId(parsed);
  if (driveId) {
    return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`;
  }

  // Google Docs / Slides share links -> direct PDF export
  if (parsed.hostname === 'docs.google.com') {
    const docMatch = parsed.pathname.match(/^\/(document|presentation)\/d\/([^/]+)/);
    if (docMatch) {
      const kind = docMatch[1];
      const docId = docMatch[2];
      return kind === 'document'
        ? `https://docs.google.com/document/d/${encodeURIComponent(docId)}/export?format=pdf`
        : `https://docs.google.com/presentation/d/${encodeURIComponent(docId)}/export/pdf`;
    }
  }

  // Dropbox share link -> direct download
  if (parsed.hostname.endsWith('dropbox.com')) {
    parsed.searchParams.set('dl', '1');
    return parsed.toString();
  }

  // GitHub blob page -> raw.githubusercontent.com
  if (parsed.hostname === 'github.com') {
    const ghMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
    if (ghMatch) {
      return `https://raw.githubusercontent.com/${ghMatch[1]}/${ghMatch[2]}/${ghMatch[3]}`;
    }
  }

  return parsed.toString();
}

async function assertPublicHost(urlStr) {
  const parsed = new URL(urlStr);
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Private hostnames are not allowed.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) throw new Error('Private IP addresses are not allowed.');
    return;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length) throw new Error('Could not resolve host.');
  for (const rec of records) {
    if (isPrivateOrBlockedIp(rec.address)) {
      throw new Error('Target resolves to a private IP address.');
    }
  }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: async (_req, _file, cb) => {
      try {
        await ensureStorage();
        cb(null, TMP_DIR);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, _file, cb) => {
      cb(null, `${crypto.randomBytes(8).toString('hex')}.pdf`);
    },
  }),
  limits: {
    fileSize: IS_VERCEL ? Math.floor(4.4 * 1024 * 1024) : 100 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const isPdfMime = file.mimetype === 'application/pdf' || file.mimetype === 'application/x-pdf';
    const isPdfExt = /\.pdf$/i.test(file.originalname || '');
    if (isPdfMime || isPdfExt) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are supported.'));
    }
  },
});

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

app.use('/vendor/pdfjs', express.static(path.join(PUBLIC_DIR, 'vendor/pdfjs')));
app.use('/vendor/page-flip', express.static(path.join(PUBLIC_DIR, 'vendor/page-flip')));
app.use(express.static(PUBLIC_DIR));
app.use('/studio', express.static(PUBLIC_DIR));
app.use('/book', express.static(PUBLIC_DIR));

app.get('/api/health', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json({
    ok: true,
    isVercel: IS_VERCEL,
    hasBlob: HAS_BLOB,
    hasBlobReadWriteToken: HAS_BLOB_RW_TOKEN,
    hasGoogleDrive: hasGoogleDriveConfig(),
  });
});

// Presigned client upload handler (works with BLOB_STORE_ID + VERCEL_OIDC_TOKEN + BLOB_WEBHOOK_PUBLIC_KEY)
app.post('/api/blob/presign', async (req, res, next) => {
  try {
    if (!HAS_BLOB) {
      return res.status(400).json({ error: 'Vercel Blob is not configured.' });
    }
    const jsonResponse = await handleUploadPresigned({
      body: req.body,
      request: req,
      getSignedToken: async (pathname) => {
        if (!/^pdfs\/[a-z0-9-]+\.pdf$/.test(pathname)) {
          throw new Error('Invalid upload pathname.');
        }
        const token = await issueSignedToken({
          pathname,
          operations: ['put'],
          allowedContentTypes: ['application/pdf'],
          maximumSizeInBytes: 100 * 1024 * 1024,
        });
        return {
          token,
          urlOptions: {
            allowOverwrite: true,
          },
        };
      },
    });
    res.json(jsonResponse);
  } catch (err) {
    next(err);
  }
});

// Direct client-to-Vercel-Blob token endpoint (when BLOB_READ_WRITE_TOKEN is also set)
app.post('/api/blob/token', async (req, res, next) => {
  try {
    if (!HAS_BLOB_RW_TOKEN) {
      return res.status(400).json({ error: 'BLOB_READ_WRITE_TOKEN is not configured.' });
    }
    const title = String(req.body?.title || 'book').trim();
    const id = generateBookId(title);
    const pathname = `pdfs/${id}.pdf`;

    const clientToken = await generateClientTokenFromReadWriteToken({
      pathname,
      allowedContentTypes: ['application/pdf'],
      maximumSizeInBytes: 100 * 1024 * 1024,
      allowOverwrite: true,
      addRandomSuffix: false,
    });

    res.json({ id, pathname, clientToken });
  } catch (err) {
    next(err);
  }
});

// Register metadata after a direct browser-to-Blob upload
app.post('/api/books/register', async (req, res, next) => {
  try {
    if (!HAS_BLOB) {
      return res.status(400).json({ error: 'Vercel Blob is not configured.' });
    }
    const { id, title, author, originalFilename, fileSize, theme, hardCover, pdfUrl, blobAccess } = req.body || {};
    if (!isValidId(id) || typeof pdfUrl !== 'string' || !pdfUrl.startsWith('https://')) {
      return res.status(400).json({ error: 'Invalid registration payload.' });
    }

    const book = {
      id,
      title: String(title || 'Untitled Book').trim().slice(0, 140) || 'Untitled Book',
      author: String(author || '').trim().slice(0, 100),
      originalFilename: String(originalFilename || `${id}.pdf`).slice(0, 180),
      fileSize: Number(fileSize) || 0,
      pageCount: null,
      theme: normalizeTheme(theme),
      hardCover: hardCover !== false,
      soundEnabled: true,
      pdfUrl,
      blobAccess: blobAccess === 'private' ? 'private' : 'public',
      createdAt: new Date().toISOString(),
      views: 0,
      isSample: false,
    };

    await saveBlobBook(book);
    res.status(201).json({ book, sharePath: `/book/${book.id}` });
  } catch (err) {
    next(err);
  }
});

async function streamRemotePdf(rawUrl, res, asAttachmentFilename = null) {
  const normalized = normalizeExternalPdfUrl(rawUrl);
  if (!normalized) {
    return res.status(400).json({ error: 'Please provide a valid http(s) Google Drive or PDF URL.' });
  }
  await assertPublicHost(normalized);

  const fetchRemote = async (targetUrl) => {
    await assertPublicHost(targetUrl);
    return fetch(targetUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
      headers: {
        Accept: 'application/pdf,*/*',
        'User-Agent': 'Mozilla/5.0 (compatible; FolioFlipbook/1.0)',
      },
    });
  };

  let upstream = await fetchRemote(normalized);
  if ((!upstream.ok || !upstream.body) && normalized.includes('drive.usercontent.google.com')) {
    const parsedNorm = new URL(normalized);
    const fallbackId = parsedNorm.searchParams.get('id');
    if (fallbackId) {
      upstream = await fetchRemote(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fallbackId)}`);
    }
  }
  if (!upstream.ok || !upstream.body) {
    return res.status(502).json({ error: `Remote server returned HTTP ${upstream.status}.` });
  }

  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    const htmlText = await upstream.text();
    const actionMatch = htmlText.match(/action="(https:\/\/drive\.usercontent\.google\.com\/download[^"]*)"/i);
    const idMatch = htmlText.match(/name="id"\s+value="([^"]+)"/i);
    const confirmMatch = htmlText.match(/name="confirm"\s+value="([^"]+)"/i);
    const uuidMatch = htmlText.match(/name="uuid"\s+value="([^"]+)"/i);

    if (actionMatch && idMatch) {
      const confirmUrl = new URL(actionMatch[1].replace(/&amp;/g, '&'));
      confirmUrl.searchParams.set('id', idMatch[1]);
      confirmUrl.searchParams.set('export', 'download');
      confirmUrl.searchParams.set('confirm', confirmMatch ? confirmMatch[1] : 't');
      if (uuidMatch) confirmUrl.searchParams.set('uuid', uuidMatch[1]);
      upstream = await fetchRemote(confirmUrl.toString());
      if (!upstream.ok || !upstream.body) {
        return res.status(502).json({ error: `Google Drive returned HTTP ${upstream.status}.` });
      }
    } else {
      const isDrive = normalized.includes('google.com');
      return res.status(403).json({
        error: isDrive
          ? 'This Google Drive file is private or not a PDF. In Google Drive, click Share → General access → "Anyone with the link" (Viewer).'
          : 'The URL returned a webpage instead of a PDF file. Make sure the link points directly to a public PDF.',
      });
    }
  }

  const contentLength = Number(upstream.headers.get('content-length') || 0);
  if (contentLength > 60 * 1024 * 1024) {
    return res.status(413).json({ error: 'Remote PDF exceeds the 60 MB proxy limit.' });
  }

  const reader = upstream.body.getReader();
  const firstRead = await reader.read();
  if (firstRead.done || !firstRead.value) {
    return res.status(502).json({ error: 'Remote server returned an empty response.' });
  }

  const headStr = Buffer.from(firstRead.value.subarray(0, 16)).toString('ascii');
  if (!headStr.includes('%PDF-')) {
    reader.cancel().catch(() => {});
    const isDrive = normalized.includes('google.com');
    return res.status(400).json({
      error: isDrive
        ? 'Could not read a PDF from this Google Drive link. Verify it is a PDF and shared as "Anyone with the link".'
        : 'The linked file does not appear to be a valid PDF document.',
    });
  }

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'public, max-age=1800');
  if (asAttachmentFilename) {
    res.setHeader('Content-Disposition', `attachment; filename="${asAttachmentFilename.replace(/["\r\n]/g, '')}"`);
  }
  if (contentLength > 0) {
    res.setHeader('Content-Length', String(contentLength));
  }

  res.write(Buffer.from(firstRead.value));
  const remainingStream = new Readable({
    async read() {
      try {
        const { done, value } = await reader.read();
        if (done) this.push(null);
        else this.push(Buffer.from(value));
      } catch (err) {
        this.destroy(err);
      }
    },
  });
  remainingStream.on('error', () => {
    if (!res.headersSent) res.status(502).end();
    else res.end();
  });
  res.on('close', () => {
    remainingStream.destroy();
    reader.cancel().catch(() => {});
  });
  remainingStream.pipe(res);
}

// Proxy external public PDF URLs (including Google Drive) with SSRF guard
app.get('/api/proxy-pdf', async (req, res) => {
  try {
    await streamRemotePdf(req.query.url, res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(400).json({ error: err.message || 'Could not fetch remote PDF.' });
    }
  }
});

app.get('/api/books', async (_req, res, next) => {
  try {
    const books = HAS_BLOB ? await listBlobBooks() : await readLocalBooksDb();
    books.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ books });
  } catch (err) {
    next(err);
  }
});

app.post('/api/books/sample', async (_req, res, next) => {
  try {
    const id = generateBookId('The Architecture of the Turned Page');
    const pdfBuffer = createSampleBookPdfBuffer();
    const book = buildSampleBookMeta(id);

    if (HAS_BLOB) {
      const pdfBlob = await blobPutSmart(`pdfs/${id}.pdf`, pdfBuffer, 'application/pdf');
      book.pdfUrl = pdfBlob.url;
      book.blobAccess = pdfBlob.access;
      await saveBlobBook(book);
    } else {
      await ensureStorage();
      const targetPath = resolvePdfPath(id);
      await fsp.writeFile(targetPath, pdfBuffer);
      const books = await readLocalBooksDb();
      books.push(book);
      await writeLocalBooksDb(books);
    }

    res.status(201).json({
      book,
      sharePath: `/book/${book.id}`,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/books', upload.single('file'), async (req, res, next) => {
  const tempPath = req.file?.path;
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a PDF file to upload.' });
    }

    const validPdf = await hasPdfHeader(tempPath);
    if (!validPdf) {
      await fsp.unlink(tempPath).catch(() => {});
      return res.status(400).json({ error: 'The uploaded file is not a valid PDF document.' });
    }

    const rawName = req.file.originalname || 'Untitled Book.pdf';
    const cleanDefaultTitle = rawName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Untitled Book';
    const title = String(req.body?.title || cleanDefaultTitle).trim().slice(0, 140);
    const author = String(req.body?.author || '').trim().slice(0, 100);
    const theme = normalizeTheme(req.body?.theme);
    const hardCover = req.body?.hardCover === 'false' ? false : true;
    const id = generateBookId(title);

    const book = {
      id,
      title,
      author,
      originalFilename: rawName,
      fileSize: req.file.size,
      pageCount: null,
      theme,
      hardCover,
      soundEnabled: true,
      createdAt: new Date().toISOString(),
      views: 0,
      isSample: false,
    };

    if (HAS_BLOB) {
      const pdfBytes = await fsp.readFile(tempPath);
      await fsp.unlink(tempPath).catch(() => {});
      const pdfBlob = await blobPutSmart(`pdfs/${id}.pdf`, pdfBytes, 'application/pdf');
      book.pdfUrl = pdfBlob.url;
      book.blobAccess = pdfBlob.access;
      await saveBlobBook(book);
    } else if (hasGoogleDriveConfig()) {
      const pdfBytes = await fsp.readFile(tempPath);
      await fsp.unlink(tempPath).catch(() => {});
      const driveInfo = await uploadPdfToGoogleDrive(pdfBytes, rawName, {
        title,
        author,
        theme,
        hardCover,
      });
      book.id = `gd-${driveInfo.fileId}`;
      book.driveFileId = driveInfo.fileId;
      book.pdfUrl = driveInfo.webViewLink;
      book.storageProvider = 'gdrive';
    } else {
      const targetPath = resolvePdfPath(id);
      await fsp.rename(tempPath, targetPath);
      const books = await readLocalBooksDb();
      books.push(book);
      await writeLocalBooksDb(books);
    }

    res.status(201).json({
      book,
      sharePath: `/book/${book.id}`,
      directPdfPath: `/api/books/${book.id}/pdf`,
    });
  } catch (err) {
    if (tempPath) {
      await fsp.unlink(tempPath).catch(() => {});
    }
    next(err);
  }
});

app.get('/api/books/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    const driveId = getGoogleDriveIdFromBookId(id);
    if (driveId) {
      const driveBook = await fetchGoogleDriveFileMeta(driveId);
      return res.json({ book: driveBook });
    }

    if (HAS_BLOB) {
      let book = await getBlobBook(id);
      if (!book && isSampleBookId(id)) {
        book = buildSampleBookMeta(id);
        await saveBlobBook(book);
      }
      if (!book) return res.status(404).json({ error: 'Flipbook not found.' });
      if (req.query.trackView === '1') {
        book.views = (book.views || 0) + 1;
        await saveBlobBook(book);
      }
      return res.json({ book });
    }

    const books = await readLocalBooksDb();
    let index = books.findIndex((b) => b.id === id);
    if (index === -1 && isSampleBookId(id)) {
      books.push(buildSampleBookMeta(id));
      await writeLocalBooksDb(books);
      index = books.length - 1;
    }
    if (index === -1) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    // Ensure non-sample PDF actually exists on local/tmp storage before claiming it's available
    if (!books[index].isSample) {
      const pdfPath = resolvePdfPath(id);
      if (!pdfPath || !fs.existsSync(pdfPath)) {
        return res.status(404).json({
          error: IS_VERCEL
            ? 'This flipbook was stored in temporary serverless memory and has expired. Connect Vercel Blob storage for permanent links.'
            : 'PDF file for this flipbook is missing.',
        });
      }
    }

    if (req.query.trackView === '1') {
      books[index].views = (books[index].views || 0) + 1;
      await writeLocalBooksDb(books);
    }

    res.json({ book: books[index] });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/books/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    const updates = req.body || {};
    const applyUpdates = (current) => {
      if (typeof updates.title === 'string' && updates.title.trim()) {
        current.title = updates.title.trim().slice(0, 140);
      }
      if (typeof updates.author === 'string') {
        current.author = updates.author.trim().slice(0, 100);
      }
      if (typeof updates.theme === 'string') {
        current.theme = normalizeTheme(updates.theme);
      }
      if (typeof updates.hardCover === 'boolean') {
        current.hardCover = updates.hardCover;
      }
      if (typeof updates.soundEnabled === 'boolean') {
        current.soundEnabled = updates.soundEnabled;
      }
      if (typeof updates.pageCount === 'number' && Number.isInteger(updates.pageCount) && updates.pageCount > 0) {
        current.pageCount = updates.pageCount;
      }
      return current;
    };

    if (HAS_BLOB) {
      let current = await getBlobBook(id);
      if (!current && isSampleBookId(id)) {
        current = buildSampleBookMeta(id);
      }
      if (!current) return res.status(404).json({ error: 'Flipbook not found.' });
      applyUpdates(current);
      await saveBlobBook(current);
      return res.json({ book: current });
    }

    const books = await readLocalBooksDb();
    let index = books.findIndex((b) => b.id === id);
    if (index === -1 && isSampleBookId(id)) {
      books.push(buildSampleBookMeta(id));
      index = books.length - 1;
    }
    if (index === -1) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    books[index] = applyUpdates(books[index]);
    await writeLocalBooksDb(books);
    res.json({ book: books[index] });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/books/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    if (getGoogleDriveIdFromBookId(id)) {
      return res.json({ deleted: true });
    }

    if (HAS_BLOB) {
      await deleteBlobBook(id);
      return res.json({ deleted: true });
    }

    const books = await readLocalBooksDb();
    const index = books.findIndex((b) => b.id === id);
    if (index === -1) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    books.splice(index, 1);
    await writeLocalBooksDb(books);

    const pdfPath = resolvePdfPath(id);
    if (pdfPath) {
      await fsp.unlink(pdfPath).catch(() => {});
    }

    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/books/:id/pdf', async (req, res, next) => {
  try {
    const { id } = req.params;

    const driveId = getGoogleDriveIdFromBookId(id);
    if (driveId) {
      return await streamRemotePdf(`https://drive.google.com/file/d/${driveId}/view`, res);
    }

    if (HAS_BLOB) {
      const book = await getBlobBook(id);
      const blobRes = await blobGetSmart(book?.pdfUrl || `pdfs/${id}.pdf`, book?.blobAccess);
      if (blobRes?.stream) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        if (blobRes.blob?.size) {
          res.setHeader('Content-Length', String(blobRes.blob.size));
        }
        const stream = Readable.fromWeb(blobRes.stream);
        stream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        res.on('close', () => stream.destroy());
        return stream.pipe(res);
      }
    }

    const pdfPath = resolvePdfPath(id);
    if (pdfPath && fs.existsSync(pdfPath)) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.sendFile(pdfPath);
    }

    if (isSampleBookId(id)) {
      const pdfBuffer = createSampleBookPdfBuffer();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(pdfBuffer);
    }

    return res.status(404).json({ error: 'PDF file not found.' });
  } catch (err) {
    next(err);
  }
});

app.get('/api/books/:id/download', async (req, res, next) => {
  try {
    const { id } = req.params;

    const driveId = getGoogleDriveIdFromBookId(id);
    if (driveId) {
      return await streamRemotePdf(`https://drive.google.com/file/d/${driveId}/view`, res, `${id}.pdf`);
    }

    if (HAS_BLOB) {
      const book = await getBlobBook(id);
      const blobRes = await blobGetSmart(book?.pdfUrl || `pdfs/${id}.pdf`, book?.blobAccess);
      if (blobRes?.stream) {
        const filename = (book?.originalFilename || `${id}.pdf`).replace(/["\r\n]/g, '');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        if (blobRes.blob?.size) {
          res.setHeader('Content-Length', String(blobRes.blob.size));
        }
        const stream = Readable.fromWeb(blobRes.stream);
        stream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        res.on('close', () => stream.destroy());
        return stream.pipe(res);
      }
    }

    const pdfPath = resolvePdfPath(id);
    const books = await readLocalBooksDb();
    const book = books.find((b) => b.id === id);
    const filename = (book?.originalFilename || `${id}.pdf`).replace(/["\r\n]/g, '');

    if (pdfPath && fs.existsSync(pdfPath)) {
      return res.download(pdfPath, filename);
    }

    if (isSampleBookId(id)) {
      const pdfBuffer = createSampleBookPdfBuffer();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(pdfBuffer);
    }

    return res.status(404).json({ error: 'PDF file not found.' });
  } catch (err) {
    next(err);
  }
});

app.get('/api/books/:id/qr', async (req, res, next) => {
  try {
    const { id } = req.params;
    const targetUrl =
      id === 'external' && typeof req.query.target === 'string'
        ? req.query.target
        : `${req.protocol || 'https'}://${req.get('host') || `localhost:${PORT}`}/book/${id}`;

    const pngBuffer = await QRCode.toBuffer(targetUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#1a1917', light: '#ffffff' },
    });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(pngBuffer);
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const limitLabel = IS_VERCEL ? '4.4 MB without Vercel Blob' : '100 MB';
      return res.status(413).json({ error: `PDF exceeds the ${limitLabel} upload limit.` });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err?.message === 'Only PDF files are supported.') {
    return res.status(400).json({ error: err.message });
  }
  console.error('Server error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

app.get('/studio/:id', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/book/:id', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'book.html'));
});

app.get('/library', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'library.html'));
});

app.get('*splat', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

export default app;
