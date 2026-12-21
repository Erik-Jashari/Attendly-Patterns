import { JUSTIFICATION_DOCUMENT, UserRole } from '@attendly/shared';
import { Router } from 'express';
import multer from 'multer';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { HttpError } from '../../common/http/error-handler.js';
import { createRateLimiter } from '../../common/http/rate-limit.js';
import { validateBody, validateQuery } from '../../common/http/validate.js';
import { JustificationSchemas } from './JustificationsController.js';

/** Multipart upload kept in memory (≤ 5 MB, one file); the service checks its real type. */
const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // browsers send file names as UTF-8 ("raporti mjekësor.pdf"), not latin1
  limits: { fileSize: JUSTIFICATION_DOCUMENT.maxBytes, files: 1, fields: 4, fieldSize: 8 * 1024 },
}).single('document');

/** multer's own errors (file too large, extra files) become a 400 with a clear message. */
function readUpload(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'Dokumenti duhet të jetë deri në 5 MB.' : 'Ngarkimi i dokumentit dështoi.';
      return next(new HttpError(400, message));
    }
    return next(err);
  });
}

export class JustificationsRoutes {
  /** @param {import('./JustificationsController.js').JustificationsController} controller */
  static create(controller) {
    const router = Router();
    const student = AuthGuard.requireRole(UserRole.STUDENT);
    const professor = AuthGuard.requireRole(UserRole.PROFESSOR);
    const studentOrProfessor = AuthGuard.requireRole(UserRole.STUDENT, UserRole.PROFESSOR);
    const submitLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, limit: 20, key: (req) => req.user.id });

    router.get('/mine', student, controller.mine);
    router.post('/', student, submitLimit, readUpload, validateBody(JustificationSchemas.submit), controller.submit);
    router.get('/', professor, validateQuery(JustificationSchemas.list), controller.list);
    router.post('/:id/approve', professor, validateBody(JustificationSchemas.approve), controller.approve);
    router.post('/:id/reject', professor, validateBody(JustificationSchemas.reject), controller.reject);
    router.get('/:id/document', studentOrProfessor, controller.document);
    return router;
  }
}
