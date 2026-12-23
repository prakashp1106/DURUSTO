import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import { createMapplsRouter, getMapplsPublicStatus } from './server/mappls';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Strict production headers while keeping Firebase Google Sign-In popup & OSM tiles working
app.use(
  helmet({
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: isProd
      ? {
          directives: {
            defaultSrc: ["'self'"],
            baseUri: ["'self'"],
            objectSrc: ["'none'"],
            frameAncestors: ["'self'"],
            scriptSrc: [
              "'self'",
              "'unsafe-inline'",
              'https://apis.google.com',
              'https://www.gstatic.com',
              'https://www.googletagmanager.com',
              'https://sdk.mappls.com',
              'https://apis.mappls.com',
            ],
            styleSrc: [
              "'self'",
              "'unsafe-inline'",
              'https://fonts.googleapis.com',
              'https://sdk.mappls.com',
              'https://apis.mappls.com',
            ],
            fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://*.mappls.com'],
            imgSrc: [
              "'self'",
              'data:',
              'blob:',
              'https://*.googleusercontent.com',
              'https://*.tile.openstreetmap.org',
              'https://*.mappls.com',
              'https://*.mapmyindia.com',
              'https://res.cloudinary.com',
              'https://unpkg.com',
            ],
            workerSrc: ["'self'", 'blob:'],
            mediaSrc: ["'self'", 'blob:', 'https://res.cloudinary.com'],
            connectSrc: [
              "'self'",
              'https://*.googleapis.com',
              'https://*.firebaseio.com',
              'wss://*.firebaseio.com',
              'https://identitytoolkit.googleapis.com',
              'https://securetoken.googleapis.com',
              'https://firestore.googleapis.com',
              'https://api.cloudinary.com',
              'https://*.tile.openstreetmap.org',
              'https://*.mappls.com',
              'https://*.mapmyindia.com',
            ],
            frameSrc: [
              "'self'",
              'https://*.firebaseapp.com',
              'https://accounts.google.com',
            ],
          },
        }
      : false,
  })
);

// Explicit origin-allowlist CORS (no wildcard '*' on API endpoints)
function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const addOrigin = (raw?: string) => {
    if (!raw) return;
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((entry) => {
        try {
          origins.add(new URL(entry).origin);
        } catch {
          // ignore invalid placeholder strings like MY_APP_URL
        }
      });
  };
  addOrigin(process.env.APP_URL);
  addOrigin(process.env.RENDER_EXTERNAL_URL);
  addOrigin(process.env.CORS_ALLOWED_ORIGINS);
  if (!isProd) {
    origins.add(`http://localhost:${PORT}`);
    origins.add(`http://127.0.0.1:${PORT}`);
  }
  return origins;
}

const allowedOrigins = buildAllowedOrigins();

app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (!origin) {
    return next();
  }
  const hostOrigin = `${req.protocol}://${req.get('host')}`;
  if (origin === hostOrigin || allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  }
  return res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
});

app.use(express.json({ limit: '10mb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again shortly.' },
});
app.use('/api', apiLimiter);

const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI classification requests. Please wait a few minutes and try again.' },
});

const mediaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many media signature requests. Please wait briefly and try again.' },
});

const CATEGORIES_TAXONOMY = [
  { id: 'plumbing', phase: 1, name: 'Plumbing', subs: ['Water leakage', 'Tap and pipe repair', 'Drain blockage', 'Bathroom fittings', 'Kitchen fittings', 'Flush and shower repair', 'Water tank and motor repair', 'Pipeline-related problems'] },
  { id: 'electrical', phase: 1, name: 'Electrical', subs: ['Switch and socket repair', 'Wiring problems', 'Short circuits', 'Fan and light installation', 'MCB and electrical panel issues', 'Inverter and battery repair', 'Earthing problems'] },
  { id: 'ac-cooling', phase: 1, name: 'AC & Cooling', subs: ['AC servicing', 'Cooling problems', 'AC installation', 'Water leakage', 'Gas leakage diagnosis', 'Cooler repair', 'Ventilation problems'] },
  { id: 'home-appliances', phase: 1, name: 'Home Appliances', subs: ['Washing machine repair', 'Refrigerator repair', 'Microwave and oven repair', 'Dishwasher repair', 'RO and water purifier repair', 'Geyser repair', 'Mixer and grinder repair', 'Television repair'] },
  { id: 'carpentry', phase: 2, name: 'Carpentry & Furniture', subs: ['Door and window repair', 'Furniture assembly', 'Bed, table, and chair repair', 'Wardrobe and cupboard repair', 'Modular kitchen work', 'Lock and hinge repair'] },
  { id: 'painting', phase: 2, name: 'Painting & Wall Solutions', subs: ['Interior painting', 'Exterior painting', 'Wall cracks', 'Waterproofing', 'Dampness and seepage', 'Wallpaper', 'False ceiling'] },
  { id: 'cleaning-pest', phase: 2, name: 'Cleaning & Pest Control', subs: ['Deep home cleaning', 'Bathroom and kitchen cleaning', 'Sofa and carpet cleaning', 'Water tank cleaning', 'Cockroach control', 'Mosquito control', 'Termite control', 'Rodent control'] },
  { id: 'civil', phase: 2, name: 'Civil & Construction', subs: ['Tile installation and repair', 'Flooring', 'Plastering and brickwork', 'Bathroom renovation', 'Kitchen renovation', 'Grouting', 'Waterproofing', 'False ceiling work'] },
  { id: 'locksmith', phase: 3, name: 'Locksmith & Security', subs: ['Lock repair', 'Key duplication', 'Smart lock installation', 'Door alignment', 'CCTV installation', 'Video doorbell installation'] },
  { id: 'electronics-tech', phase: 3, name: 'Electronics & Technology', subs: ['Laptop repair', 'Desktop repair', 'Printer repair', 'Wi-Fi and router setup', 'Software assistance', 'Smart TV setup', 'Home theatre installation', 'Networking and cabling'] },
  { id: 'installation-handyman', phase: 3, name: 'Installation & Handyman', subs: ['TV wall mounting', 'Curtain and blind installation', 'Furniture installation', 'Appliance installation', 'Solar panel maintenance', 'General household fixing'] },
  { id: 'vehicle', phase: 4, name: 'Vehicle Services', subs: ['Car repair', 'Two-wheeler repair', 'Battery assistance', 'Puncture repair', 'Vehicle inspection', 'Car washing and detailing', 'Roadside assistance'] },
  { id: 'laundry', phase: 4, name: 'Laundry & Dry Cleaning', subs: ['Laundry', 'Ironing', 'Dry cleaning'] },
  { id: 'gardening', phase: 4, name: 'Gardening & Landscaping', subs: ['Gardening', 'Landscaping'] },
  { id: 'shifting', phase: 4, name: 'Home Shifting & Moving', subs: ['Home shifting', 'Packing and moving', 'Furniture shifting'] },
  { id: 'commercial', phase: 4, name: 'Commercial Services', subs: ['Shop maintenance', 'Office maintenance', 'Commercial electrical repairs', 'Commercial plumbing', 'Business equipment maintenance', 'General commercial handyman services'] },
];

const hasGeminiKey = () =>
  Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');

const hasCloudinary = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );

function getGeminiClient(): GoogleGenAI | null {
  if (!hasGeminiKey()) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Health check showing honest integration configuration flags (never secrets)
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    environment: isProd ? 'production' : 'development',
    integrations: {
      geminiConfigured: hasGeminiKey(),
      cloudinaryConfigured: hasCloudinary(),
      cloudinaryMode: hasCloudinary() ? 'SIGNATURE_READY' : 'LOCAL_PREVIEW_ONLY',
      mapplsBackendConfigured: getMapplsPublicStatus().configured,
      mapplsAuthMode: getMapplsPublicStatus().authMode,
      otpDelivery: 'DEMO_LOCAL_OTP',
      emailNotifications: 'NOT_CONFIGURED',
    },
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/mappls', createMapplsRouter());

const ClassifySchema = z.object({
  problemText: z.string().trim().min(3).max(2000),
  language: z.string().trim().min(2).max(12).optional().default('en'),
  followUpAnswers: z.array(z.string().max(400)).max(6).optional().default([]),
  imageBase64: z.string().max(6_000_000).optional(),
  imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
});

app.post('/api/ai/classify', aiLimiter, async (req, res) => {
  const parsed = ClassifySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Please describe your service issue in 3 to 2000 characters.',
      details: parsed.error.flatten(),
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'Gemini API key is not configured on the server. Use the clearly labeled demo fallback classifier to continue.',
      code: 'GEMINI_NOT_CONFIGURED',
    });
  }

  const { problemText, language, followUpAnswers, imageBase64, imageMimeType } = parsed.data;
  const taxonomyText = CATEGORIES_TAXONOMY.map(
    (c) => `- id: "${c.id}" | Phase ${c.phase} | ${c.name} | subcategories: ${c.subs.join(', ')}`
  ).join('\n');

  const systemInstruction = `You are DURUSTO's careful, honest service problem classifier.
Your job is to help everyday people identify the right service category without forcing technical jargon.
Never claim to provide a certified technical diagnosis.
If confidence is low or important details are missing, explicitly ask 2 to 3 short, practical follow-up questions.
Always choose categoryId strictly from this taxonomy:
${taxonomyText}
Respond strictly with JSON matching the requested schema. Respond in user language code "${language}" for human-readable explanation/summary/followUpQuestions while keeping categoryId as the exact English taxonomy id.`;

  const combinedText = followUpAnswers.length
    ? `Problem description: ${problemText}\nAdditional details provided: ${followUpAnswers.join('; ')}`
    : `Problem description: ${problemText}`;

  const inputBlocks: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }> = [];
  if (imageBase64 && imageMimeType) {
    inputBlocks.push({
      type: 'image',
      mime_type: imageMimeType,
      data: imageBase64,
    });
  }
  inputBlocks.push({ type: 'text', text: combinedText });

  try {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('GEMINI_TIMEOUT')), 20_000);
    });
    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-helium',
        input: inputBlocks.length === 1 ? combinedText : inputBlocks,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              categoryId: { type: 'string' },
              categoryName: { type: 'string' },
              subcategory: { type: 'string' },
              confidence: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'] },
              symptoms: { type: 'array', items: { type: 'string' } },
              reason: { type: 'string' },
              missingDetails: { type: 'array', items: { type: 'string' } },
              followUpQuestions: { type: 'array', items: { type: 'string' } },
              structuredSummary: { type: 'string' },
              safetyNote: { type: 'string' },
            },
            required: [
              'categoryId',
              'categoryName',
              'subcategory',
              'confidence',
              'symptoms',
              'reason',
              'followUpQuestions',
              'structuredSummary',
            ],
          },
        },
      }),
      timeoutPromise,
    ]).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return res.status(502).json({ code: 'GEMINI_EMPTY_RESPONSE', error: 'Gemini returned an empty response.' });
    }
    let parsedJson: Record<string, unknown>;
    try {
      parsedJson = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return res.status(502).json({
        code: 'GEMINI_INVALID_RESPONSE',
        error: 'Gemini returned an unreadable classification response. Please try again or use the demo fallback.',
      });
    }

    const validCat = CATEGORIES_TAXONOMY.find((c) => c.id === parsedJson.categoryId);
    const confidence =
      parsedJson.confidence === 'HIGH' || parsedJson.confidence === 'MEDIUM' || parsedJson.confidence === 'LOW'
        ? parsedJson.confidence
        : 'LOW';

    const result = {
      categoryId: validCat ? validCat.id : '',
      categoryName: validCat ? validCat.name : '',
      subcategory: typeof parsedJson.subcategory === 'string' ? parsedJson.subcategory.slice(0, 120) : '',
      confidence: validCat ? confidence : 'LOW',
      symptoms: Array.isArray(parsedJson.symptoms) ? parsedJson.symptoms.filter((s): s is string => typeof s === 'string').slice(0, 8) : [],
      reason: typeof parsedJson.reason === 'string' ? parsedJson.reason.slice(0, 600) : '',
      missingDetails: Array.isArray(parsedJson.missingDetails) ? parsedJson.missingDetails.filter((s): s is string => typeof s === 'string').slice(0, 6) : [],
      followUpQuestions: Array.isArray(parsedJson.followUpQuestions) ? parsedJson.followUpQuestions.filter((s): s is string => typeof s === 'string').slice(0, 4) : [],
      structuredSummary: typeof parsedJson.structuredSummary === 'string' ? parsedJson.structuredSummary.slice(0, 600) : '',
      safetyNote: typeof parsedJson.safetyNote === 'string' ? parsedJson.safetyNote.slice(0, 300) : undefined,
    };

    return res.json({
      source: 'GEMINI_BACKEND',
      model: 'gemini-helium',
      result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected Gemini API error';
    if (message === 'GEMINI_TIMEOUT') {
      console.error('Gemini classify timeout after 20s');
      return res.status(504).json({
        error: 'Gemini classification timed out. Please try again or use the clearly labeled demo fallback.',
        code: 'GEMINI_TIMEOUT',
      });
    }
    console.error('Gemini classify error: UPSTREAM_FAILURE');
    return res.status(502).json({
      error: 'Unable to classify this problem with Gemini right now. Please try again or use the clearly labeled demo fallback.',
      code: 'GEMINI_ERROR',
    });
  }
});

// Honest media upload route (Cloudinary when configured; never fabricates success)
const MediaMetaSchema = z.object({
  repairId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/, 'Invalid repair ID format.'),
  stage: z.enum(['BEFORE', 'AFTER', 'DISCOVERY']),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().regex(/^(video|image)\/[a-zA-Z0-9.+\-]+$/, 'Only image or video MIME types are allowed.'),
  durationSec: z.number().min(0).max(600).optional(),
  sizeBytes: z.number().min(0).max(100_000_000).optional(),
});

app.post('/api/media/upload-signature', mediaLimiter, (req, res) => {
  const parsed = MediaMetaSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid evidence metadata or unsupported media type.' });
  }
  if (!hasCloudinary()) {
    return res.status(503).json({
      configured: false,
      mode: 'LOCAL_PREVIEW_ONLY',
      message:
        'Cloudinary credentials are not configured on the server. Media stays as a local browser preview and is NOT durably uploaded to cloud storage.',
    });
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET || 'durusto_evidence';
  const safeRepairId = parsed.data.repairId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeRepairId) {
    return res.status(400).json({ error: 'Invalid repair ID.' });
  }
  const folder = `durusto/repairs/${safeRepairId}/${parsed.data.stage.toLowerCase()}`;
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}&upload_preset=${uploadPreset}`;
  const signature = crypto
    .createHash('sha1')
    .update(`${paramsToSign}${process.env.CLOUDINARY_API_SECRET}`)
    .digest('hex');

  return res.json({
    configured: true,
    mode: 'SIGNATURE_READY',
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    uploadPreset,
    folder,
    timestamp,
    signature,
  });
});

// OTP format verification acknowledgement (explicitly honest about demo SMS delivery)
const OtpSchema = z.object({
  entered: z.string().regex(/^\d{4}$/),
  expected: z.string().regex(/^\d{4}$/),
  purpose: z.enum(['START_SERVICE', 'COMPLETE_SERVICE']),
});

app.post('/api/otp/verify', (req, res) => {
  const parsed = OtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ verified: false, error: 'OTP must be a 4-digit numeric code.' });
  }
  const verified = parsed.data.entered === parsed.data.expected;
  return res.json({
    verified,
    mode: 'DEMO_LOCAL_OTP',
    note:
      parsed.data.purpose === 'COMPLETE_SERVICE'
        ? 'Completion OTP acknowledges handover only; it does not certify repair quality.'
        : 'Start OTP acknowledges arrival and service start.',
  });
});

// Return JSON 404 for unknown API paths (never serve SPA HTML for /api/*)
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Vite dev middleware or production static serving
async function startServer() {
  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, port: PORT, host: '0.0.0.0' },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexPath = path.join(distPath, 'index.html');
    if (!fs.existsSync(indexPath)) {
      console.error('Missing dist/index.html. Run "npm run build" before starting in production mode.');
      process.exit(1);
    }
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexPath);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`DURUSTO server listening on http://localhost:${PORT} (${isProd ? 'production' : 'development'})`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}; closing DURUSTO server gracefully...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start DURUSTO server:', err);
  process.exit(1);
});
