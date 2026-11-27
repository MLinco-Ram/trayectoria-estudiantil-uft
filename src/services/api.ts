import { User, PendingUser, TutorType, Session, IssueReport, WebNotification, UserAvailability, StudentRequest, SmtpSettings, BroadcastScope, Room, DictionaryEntry } from '../types';

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errorMsg = data?.error || `Error ${res.status}: ${res.statusText}`;
    throw new Error(errorMsg);
  }
  return data as T;
}

// --- AUTENTICACIÓN ---
export const mfaApi = {
  status: async () => handleResponse<{ enabled: boolean }>(await fetch('/api/mfa')),
  setup: async () => handleResponse<{ secret: string; otpauthUri: string }>(await fetch('/api/mfa/setup', { method: 'POST' })),
  enable: async (code: string) => handleResponse<{ enabled: boolean }>(await fetch('/api/mfa/enable', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })),
  disable: async (code: string) => handleResponse<{ enabled: boolean }>(await fetch('/api/mfa/disable', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })),
};

export const authApi = {
  login: async (credentials: { rut: string; password?: string }) => {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    return handleResponse<User>(res);
  },

  forgotPassword: async (payload: { identifier: string }) => {
    const res = await fetch('/api/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse<{ success: boolean; message: string }>(res);
  },

  verifyResetToken: async (token: string) => {
    const res = await fetch(`/api/verify-reset-token?token=${encodeURIComponent(token)}`);
    return handleResponse<{ valid: boolean; error?: string }>(res);
  },

  markTutorialSeen: async (key: string) => {
    const res = await fetch('/api/me/tutorials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    return handleResponse<{ tutorialsSeen: string[] }>(res);
  },

  changePassword: async (payload: { currentPassword: string; newPassword: string }) => {
    const res = await fetch('/api/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse<User>(res);
  },

  resetPassword: async (payload: { token: string; newPassword: string }) => {
    const res = await fetch('/api/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse<{ success: boolean; message: string }>(res);
  },
};

// --- USUARIOS ---
export const usersApi = {
  getUsers: async () => {
    const res = await fetch('/api/users');
    return handleResponse<User[]>(res);
  },

  // Busca un estudiante por correo o RUT completo (para agregar a quien llega sin inscribirse)
  lookupStudent: async (identifier: string) => {
    const res = await fetch('/api/users/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier }),
    });
    return handleResponse<User>(res);
  },

  sendInitialPassword: async (id: string) => {
    const res = await fetch(`/api/users/${encodeURIComponent(id)}/send-initial-password`, { method: 'POST' });
    return handleResponse<{ success: boolean; message: string }>(res);
  },

  createUser: async (user: Partial<User>) => {
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(user),
    });
    return handleResponse<User>(res);
  },

  updateUser: async (id: string, data: Partial<User>) => {
    const res = await fetch(`/api/users/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return handleResponse<{ success: boolean; user: User }>(res);
  },

  deleteUser: async (id: string) => {
    const res = await fetch(`/api/users/${id}`, {
      method: 'DELETE',
    });
    return handleResponse<{ success: boolean; message: string }>(res);
  },
};

// --- SESIONES ---
export const sessionsApi = {
  getSessions: async () => {
    const res = await fetch('/api/sessions');
    return handleResponse<Session[]>(res);
  },

  createSession: async (session: Session) => {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(session),
    });
    return handleResponse<Session>(res);
  },

  // Pasar lista: cada cambio toca solo a un estudiante, así no pisa reservas ni asistencias de otros
  markAttendance: async (id: string, marks: Record<string, 'presente' | 'ausente' | 'pendiente'>, extra: Partial<Session> = {}) => {
    const body = { ...extra, ...Object.fromEntries(Object.entries(marks).map(([studentId, status]) => [`attendance.${studentId}`, status])) };
    const res = await fetch(`/api/sessions/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return handleResponse<{ success: boolean }>(res);
  },

  addStudent: async (id: string, studentId: string, status: 'presente' | 'ausente' | 'pendiente') => {
    const res = await fetch(`/api/sessions/${id}/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId, status }),
    });
    return handleResponse<{ success: boolean; session: Session }>(res);
  },

  removeStudent: async (id: string, studentId: string) => {
    const res = await fetch(`/api/sessions/${id}/students/${encodeURIComponent(studentId)}`, { method: 'DELETE' });
    return handleResponse<{ success: boolean; session: Session }>(res);
  },

  updateSession: async (id: string, data: Partial<Session>) => {
    const res = await fetch(`/api/sessions/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return handleResponse<{ success: boolean; updated: Partial<Session> }>(res);
  },

  deleteSession: async (id: string) => {
    const res = await fetch(`/api/sessions/${id}`, {
      method: 'DELETE',
    });
    return handleResponse<{ success: boolean; message: string }>(res);
  },

  registerQRAttendance: async (sessionId: string, studentId: string, token?: string) => {
    const res = await fetch(`/api/sessions/${sessionId}/qr-attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId, token }),
    });
    return handleResponse<{ success: boolean; alreadyPresent?: boolean; session: Session; message: string }>(res);
  },
  registerPinAttendance: async (pin: string) => {
    const res = await fetch('/api/sessions/attendance-pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    return handleResponse<{ success: boolean; alreadyPresent?: boolean; session: Session; message: string }>(res);
  },
  getAttendancePin: async (sessionId: string) => {
    const res = await fetch(`/api/sessions/${sessionId}/attendance-pin`);
    return handleResponse<{ pin: string; qr: string; expiresInMs: number }>(res);
  },
};

// --- SALAS ---
export const roomsApi = {
  getRooms: async () => {
    const res = await fetch('/api/rooms');
    return handleResponse<Room[]>(res);
  },

  createRoom: async (code: string, description?: string) => {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, description }),
    });
    return handleResponse<Room>(res);
  },

  deleteRoom: async (id: string) => {
    const res = await fetch(`/api/rooms/${id}`, { method: 'DELETE' });
    return handleResponse<{ success: boolean }>(res);
  },
};

// --- DICCIONARIO (materias/áreas y programas adicionales) ---
export const dictionaryApi = {
  getEntries: async () => {
    const res = await fetch('/api/dictionary');
    return handleResponse<DictionaryEntry[]>(res);
  },

  createEntry: async (entry: { kind: 'subject' | 'program'; name: string; program?: string }) => {
    const res = await fetch('/api/dictionary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    return handleResponse<DictionaryEntry>(res);
  },

  deleteEntry: async (id: string) => {
    const res = await fetch(`/api/dictionary/${id}`, { method: 'DELETE' });
    return handleResponse<{ success: boolean }>(res);
  },
};

// --- DISPONIBILIDADES ---
export const availabilitiesApi = {
  getAvailabilities: async () => {
    const res = await fetch('/api/availabilities');
    return handleResponse<UserAvailability[]>(res);
  },

  saveAvailability: async (availability: UserAvailability) => {
    const res = await fetch('/api/availabilities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(availability),
    });
    return handleResponse<{ success: boolean; availability: UserAvailability }>(res);
  },
};

// --- REPORTES / INCIDENCIAS ---
export const reportsApi = {
  getReports: async () => {
    const res = await fetch('/api/reports');
    return handleResponse<IssueReport[]>(res);
  },

  createReport: async (report: IssueReport) => {
    const res = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    });
    return handleResponse<IssueReport>(res);
  },

  updateReport: async (id: string, data: Partial<IssueReport>) => {
    const res = await fetch(`/api/reports/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return handleResponse<{ success: boolean; updated: Partial<IssueReport> }>(res);
  },
};

// --- SOLICITUDES DE ESTUDIANTES (TOPES DE HORARIO) ---
export const studentRequestsApi = {
  getStudentRequests: async () => {
    const res = await fetch('/api/student-requests');
    return handleResponse<StudentRequest[]>(res);
  },

  createStudentRequest: async (request: StudentRequest) => {
    const res = await fetch('/api/student-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    return handleResponse<StudentRequest>(res);
  },

  updateStudentRequest: async (id: string, data: Partial<StudentRequest>) => {
    const res = await fetch(`/api/student-requests/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return handleResponse<{ success: boolean; updated: Partial<StudentRequest> }>(res);
  },
};

// --- NOTIFICACIONES ---
export const notificationsApi = {
  getNotifications: async (email?: string) => {
    const url = email ? `/api/notifications?email=${encodeURIComponent(email)}` : '/api/notifications';
    const res = await fetch(url);
    return handleResponse<WebNotification[]>(res);
  },

  createNotification: async (notification: Partial<WebNotification>) => {
    const res = await fetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(notification),
    });
    return handleResponse<WebNotification>(res);
  },

  markAsRead: async (id: string) => {
    const res = await fetch(`/api/notifications/${id}/read`, {
      method: 'PUT',
    });
    return handleResponse<{ success: boolean }>(res);
  },

  markAllAsRead: async (email?: string) => {
    const res = await fetch('/api/notifications/read-all', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    return handleResponse<{ success: boolean }>(res);
  },
};

// --- AJUSTES SMTP ---
export const settingsApi = {
  getSmtpSettings: async () => {
    const res = await fetch('/api/settings/smtp');
    return handleResponse<Partial<SmtpSettings> & { hasPassword?: boolean; configured?: boolean }>(res);
  },

  saveSmtpSettings: async (settings: Partial<SmtpSettings>) => {
    const res = await fetch('/api/settings/smtp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    return handleResponse<{ success: boolean; message: string }>(res);
  },

  testSmtp: async (testEmail: string) => {
    const res = await fetch('/api/settings/smtp/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ testEmail }),
    });
    return handleResponse<{ success: boolean; message: string; messageId?: string }>(res);
  },
};

// --- COMUNICADOS / BROADCAST ---
export const broadcastApi = {
  broadcastMessage: async (payload: {
    docenteName: string;
    scope: BroadcastScope;
    sessionId?: string;
    userId?: string;
    subject: string;
    message: string;
    priority?: 'normal' | 'alta' | 'urgente';
  }) => {
    const res = await fetch('/api/broadcast-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse<{
      success: boolean;
      sentCount: number;
      recipients: Array<{ name: string; role: string }>;
      message: string;
    }>(res);
  },
};

// --- CORREO GENERAL ---
export const emailApi = {
  sendEmail: async (payload: {
    to: string;
    toName?: string;
    subject: string;
    text: string;
    fromName?: string;
  }) => {
    const res = await fetch('/api/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse<{ success: boolean; messageId?: string; simulated?: boolean }>(res);
  },
};

// --- MANTENIMIENTO DEL SISTEMA Y RESET ACADÉMICO ---
export const systemApi = {
  resetAcademicData: async (targetCollections?: string[]) => {
    const res = await fetch('/api/system/reset-academic-data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetCollections, confirm: 'VACIAR' }),
    });
    return handleResponse<{
      success: boolean;
      message: string;
      deletedCounts: Record<string, number | string>;
      preservedCollections: string[];
      timestamp: string;
    }>(res);
  },
};


// --- USUARIOS PENDIENTES DE REGISTRO (solo admin) ---
const jsonPost = (url: string, method: string, body: unknown) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const pendingUsersApi = {
  list: async () => handleResponse<PendingUser[]>(await fetch('/api/pending-users')),
  import: async (rows: { name: string; rut: string; email: string; career?: string; role?: PendingUser['role']; tutorTypes?: TutorType[] }[]) =>
    handleResponse<{ added: number; skipped: { label: string; reason: string }[] }>(
      await jsonPost('/api/pending-users/import', 'POST', { rows })
    ),
  update: async (ids: string[], changes: Partial<Pick<PendingUser, 'role' | 'tutorTypes' | 'career' | 'name' | 'email'>>) =>
    handleResponse<{ updated: number }>(await jsonPost('/api/pending-users', 'PATCH', { ids, ...changes })),
  remove: async (ids: string[]) =>
    handleResponse<{ deleted: number }>(await jsonPost('/api/pending-users/delete', 'POST', { ids })),
  register: async (ids: string[]) =>
    handleResponse<{
      registered: { id: string; name: string; emailSent: boolean }[];
      failed: { id: string; name: string; reason: string }[];
    }>(await jsonPost('/api/pending-users/register', 'POST', { ids })),
};
