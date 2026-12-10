import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSampleBookPdfBuffer } from './samplePdf.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const IS_VERCEL = Boolean(process.env.VERCEL);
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

async function readBooksDb() {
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

function writeBooksDb(books) {
  const payload = JSON.stringify(books, null, 2);
  writeQueue = writeQueue.then(async () => {
    await ensureStorage();
    const tmpPath = `${BOOKS_DB_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmpPath, payload, 'utf8');
    await fsp.rename(tmpPath, BOOKS_DB_PATH);
  });
  return writeQueue;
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
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,64}$/.test(id);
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
  if (!isValidId(id)) return null;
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

// Static assets & vendor bundles (served by Express locally; by Vercel CDN in prod)
app.use('/vendor/pdfjs', express.static(path.join(PUBLIC_DIR, 'vendor/pdfjs')));
app.use('/vendor/page-flip', express.static(path.join(PUBLIC_DIR, 'vendor/page-flip')));
app.use(express.static(PUBLIC_DIR));
app.use('/studio', express.static(PUBLIC_DIR));
app.use('/book', express.static(PUBLIC_DIR));

app.get('/api/health', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json({ ok: true, isVercel: IS_VERCEL });
});

app.get('/api/books', async (_req, res, next) => {
  try {
    const books = await readBooksDb();
    books.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ books });
  } catch (err) {
    next(err);
  }
});

app.post('/api/books/sample', async (_req, res, next) => {
  try {
    await ensureStorage();
    const id = generateBookId('The Architecture of the Turned Page');
    const pdfBuffer = createSampleBookPdfBuffer();
    const targetPath = resolvePdfPath(id);
    await fsp.writeFile(targetPath, pdfBuffer);

    const book = buildSampleBookMeta(id);
    const books = await readBooksDb();
    books.push(book);
    await writeBooksDb(books);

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
    const targetPath = resolvePdfPath(id);
    await fsp.rename(tempPath, targetPath);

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

    const books = await readBooksDb();
    books.push(book);
    await writeBooksDb(books);

    res.status(201).json({
      book,
      sharePath: `/book/${book.id}`,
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

    const books = await readBooksDb();
    let index = books.findIndex((b) => b.id === id);

    // Ensure sample flipbooks remain resolvable across ephemeral Vercel instances
    if (index === -1 && isSampleBookId(id)) {
      const sample = buildSampleBookMeta(id);
      books.push(sample);
      await writeBooksDb(books);
      index = books.length - 1;
    }

    if (index === -1) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    if (req.query.trackView === '1') {
      books[index].views = (books[index].views || 0) + 1;
      await writeBooksDb(books);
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

    const books = await readBooksDb();
    let index = books.findIndex((b) => b.id === id);
    if (index === -1 && isSampleBookId(id)) {
      books.push(buildSampleBookMeta(id));
      index = books.length - 1;
    }
    if (index === -1) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    const current = books[index];
    const updates = req.body || {};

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

    books[index] = current;
    await writeBooksDb(books);
    res.json({ book: current });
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

    const books = await readBooksDb();
    const index = books.findIndex((b) => b.id === id);
    if (index === -1) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }

    books.splice(index, 1);
    await writeBooksDb(books);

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
    const pdfPath = resolvePdfPath(id);
    const books = await readBooksDb();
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
    if (!isValidId(id)) {
      return res.status(404).json({ error: 'Flipbook not found.' });
    }
    const protocol = req.protocol || 'https';
    const host = req.get('host') || `localhost:${PORT}`;
    const targetUrl = `${protocol}://${host}/book/${id}`;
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
      const limitLabel = IS_VERCEL ? '4.4 MB on Vercel Serverless' : '100 MB';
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
