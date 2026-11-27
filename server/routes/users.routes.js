import { Router } from 'express';
import { getUsers, createUser, updateUser, deleteUser, sendInitialPassword, lookupStudent } from '../controllers/users.controller.js';
import { requireRole } from '../middlewares/auth.js';
import { studentLookupLimiter } from '../middlewares/rateLimiters.js';

const router = Router();
const staffOnly = requireRole('admin', 'docente');

router.get('/', getUsers);
router.post('/lookup', requireRole('admin', 'docente', 'tutor'), studentLookupLimiter, lookupStudent);
router.post('/', staffOnly, createUser);
router.put('/:id', staffOnly, updateUser);
router.post('/:id/send-initial-password', staffOnly, sendInitialPassword);
router.delete('/:id', staffOnly, deleteUser);

export default router;
