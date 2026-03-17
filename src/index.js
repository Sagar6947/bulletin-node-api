import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';
import { generateVoice } from './geminiVoice.js';
import { renderVideo } from './videoRenderer.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use(cors({
  origin: ["http://localhost:5173", "https://bulletin-generator.vercel.app"],
  methods: ["GET", "POST"],
  credentials: true
}));
app.use(express.json({ limit: '50mb' }));

const UPLOADS_DIR = path.join(__dirname, '../uploads');
const OUTPUT_DIR  = path.join(__dirname, '../output');
[UPLOADS_DIR, OUTPUT_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

app.use('/uploads', express.static(UPLOADS_DIR));
app.use('/output',  express.static(OUTPUT_DIR));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename:    (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname)}`),
});
const upload = multer({ storage, limits: { fileSize: 200 * 1024 * 1024 } });

// ─── Upload endpoints ─────────────────────────────────────────────────────────

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  res.json({
    filename: req.file.filename,
    url: `${req.protocol}://${req.get("host")}/uploads/${req.file.filename}`,
    mimetype: req.file.mimetype,
  });
});

app.post('/api/upload-transition', upload.single('transitionFile'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  res.json({ filename: req.file.filename, url: `${req.protocol}://${req.get("host")}/uploads/${req.file.filename}` });
});

// ← NEW: Intro upload
app.post('/api/upload-intro', upload.single('introFile'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  res.json({ filename: req.file.filename, url: `${req.protocol}://${req.get("host")}/uploads/${req.file.filename}` });
});

// ← NEW: Outro upload
app.post('/api/upload-outro', upload.single('outroFile'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  res.json({ filename: req.file.filename, url: `${req.protocol}://${req.get("host")}/uploads/${req.file.filename}` });
});

// ─── Voice generation ─────────────────────────────────────────────────────────

app.post('/api/generate-voice', async (req, res) => {
  const { text, voiceName = 'Aoede', segmentId } = req.body;
  if (!text) return res.status(400).json({ error: 'Text required' });
  try {
    const audioFilename = `voice_${segmentId || uuidv4()}.wav`;
    const audioPath     = path.join(UPLOADS_DIR, audioFilename);
    await generateVoice(text, voiceName, audioPath);
    res.json({ audioUrl: `${req.protocol}://${req.get('host')}/uploads/${audioFilename}` });
  } catch (err) {
    console.error('Voice generation error:', err);
    res.status(500).json({ error: err.message || 'Voice generation failed' });
  }
});

// ─── Render ───────────────────────────────────────────────────────────────────

app.post('/api/render', async (req, res) => {
  const {
    channelLogo, dateLocation, deskLabel, website,
    introFile,       // ← NEW
    outroFile,       // ← NEW
    transitionFile,
    segments,
  } = req.body;

  if (!segments?.length) return res.status(400).json({ error: 'At least one segment required' });

  const jobId = uuidv4();
  res.json({ jobId, status: 'started' });

  renderVideo({
    jobId, channelLogo, dateLocation, deskLabel, website,
    introFile:      introFile      || null,
    outroFile:      outroFile      || null,
    transitionFile: transitionFile || null,
    segments,
    uploadsDir: UPLOADS_DIR,
    outputDir:  OUTPUT_DIR,
  }).catch(err => {
    console.error('Render error:', err);
    fs.writeFileSync(path.join(OUTPUT_DIR, `${jobId}.error`), err.message || 'Render failed');
  });
});

// ─── Status + Download ────────────────────────────────────────────────────────

app.get('/api/render/:jobId/status', (req, res) => {
  const { jobId }  = req.params;
  const outputFile = path.join(OUTPUT_DIR, `${jobId}.mp4`);
  const errorFile  = path.join(OUTPUT_DIR, `${jobId}.error`);
  const baseUrl    = `${req.protocol}://${req.get('host')}`;

  if (fs.existsSync(errorFile)) return res.json({ status: 'error', error: fs.readFileSync(errorFile, 'utf8') });
  if (fs.existsSync(outputFile)) return res.json({ status: 'done', url: `${baseUrl}/output/${jobId}.mp4` });
  res.json({ status: 'processing' });
});

app.get('/api/download/:jobId', (req, res) => {
  const outputFile = path.join(OUTPUT_DIR, `${req.params.jobId}.mp4`);
  if (!fs.existsSync(outputFile)) return res.status(404).json({ error: 'File not found' });
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Content-Disposition', `attachment; filename="bulletin_${req.params.jobId}.mp4"`);
  res.setHeader('Content-Length', fs.statSync(outputFile).size);
  const stream = fs.createReadStream(outputFile);
  stream.pipe(res);
  stream.on('error', () => res.status(500).end());
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`🎬 Bulletin Generator Backend running on port ${PORT}`));