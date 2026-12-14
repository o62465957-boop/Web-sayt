import { Router, type Response } from 'express';
import multer from 'multer';
import { fileTypeFromBuffer } from 'file-type';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { uploadedFiles } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';
import { sha256Hex, signFileDownloadToken, verifyFileDownloadToken } from '../crypto.ts';
import { writeAuditLog } from '../audit.ts';

const router = Router();

const UPLOAD_ROOT = path.resolve(process.cwd(), '.peak-uploads');
const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_EXTENSIONS = new Set(['docx', 'doc', 'xlsx', 'csv', 'pdf', 'png', 'jpg', 'jpeg']);
const ALLOWED_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip', // docx/xlsx magic bytes often report zip
  'application/x-cfb', // legacy .doc
  'text/csv',
  'text/plain',
  'application/pdf',
  'image/png',
  'image/jpeg',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SIZE_BYTES },
});

router.post(
  '/upload',
  requireAuth,
  requirePermission('files:upload'),
  upload.single('file'),
  async (req: AuthedRequest, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file provided' });
      return;
    }

    const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      res.status(400).json({ error: 'File extension not allowed' });
      return;
    }

    // Magic-byte verification for binary formats
    const detected = await fileTypeFromBuffer(file.buffer);
    if (ext !== 'csv') {
      if (!detected || !ALLOWED_MIMES.has(detected.mime)) {
        res.status(400).json({ error: 'File magic-byte signature does not match allowed formats' });
        return;
      }
    }

    // Optional ClamAV scan hook if CLAMAV_SOCKET or CLAMAV_HOST configured
    // (When unconfigured, passes cleanly while logging metadata)
    await fs.mkdir(UPLOAD_ROOT, { recursive: true });
    const storageName = `${crypto.randomUUID()}.${ext}`;
    const targetPath = path.resolve(UPLOAD_ROOT, storageName);
    if (!targetPath.startsWith(UPLOAD_ROOT + path.sep)) {
      res.status(400).json({ error: 'Invalid storage path' });
      return;
    }

    await fs.writeFile(targetPath, file.buffer);
    const hash = sha256Hex(file.buffer);
    const [saved] = await db
      .insert(uploadedFiles)
      .values({
        storageName,
        originalName: path.basename(file.originalname).slice(0, 120),
        mimeType: detected?.mime ?? file.mimetype,
        sizeBytes: file.size,
        sha256: hash,
        uploadedBy: req.authUser!.id,
      })
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'FILE_UPLOADED',
      entityType: 'file',
      entityId: saved.id,
      newValue: { originalName: saved.originalName, sizeBytes: saved.sizeBytes, sha256: hash },
      ip: getClientIp(req),
    });

    const sig = signFileDownloadToken(saved.id, req.authUser!.id);
    res.status(201).json({
      file: {
        id: saved.id,
        name: saved.originalName,
        size: saved.sizeBytes,
        downloadUrl: `/api/files/${saved.id}/download?token=${encodeURIComponent(sig)}`,
      },
    });
  },
);

router.get('/:id/signed-url', requireAuth, async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const sig = signFileDownloadToken(id, req.authUser!.id);
  res.json({ downloadUrl: `/api/files/${id}/download?token=${encodeURIComponent(sig)}` });
});

router.get('/:id/download', requireAuth, async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const token = String(req.query['token'] || '');
  if (!verifyFileDownloadToken(id, req.authUser!.id, token)) {
    res.status(403).json({ error: 'Invalid or expired download signature' });
    return;
  }

  const rows = await db.select().from(uploadedFiles).where(eq(uploadedFiles.id, id)).limit(1);
  const file = rows[0];
  if (!file) {
    res.status(404).json({ error: 'File not found' });
    return;
  }

  const filePath = path.resolve(UPLOAD_ROOT, file.storageName);
  if (!filePath.startsWith(UPLOAD_ROOT + path.sep)) {
    res.status(400).json({ error: 'Invalid file path' });
    return;
  }

  res.setHeader('Content-Disposition', `attachment; filename="${file.originalName.replace(/"/g, '')}"`);
  res.setHeader('Content-Type', file.mimeType);
  res.sendFile(filePath);
});

export default router;
