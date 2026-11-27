import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { ChangePasswordModal } from './common/ChangePasswordModal';
import { MfaSetupModal, canUseMfa } from './common/MfaSetup';
import { User, Session, WebNotification, UserAvailability, StudentRequest } from '../types';
import { 
  triggerNotification, 
  TIME_SLOTS,
  getTodayDateStr,
  getDynamicPresetDates,
  getSurveyConfig,
  programLabel,
  getCustomPrograms,
  isSessionPast,
  isSessionActive,
  isRegistrationWindowClosed,
  MAX_WEEKLY_ACTIVE_BOOKINGS,
  getStudentActiveBookingsInWeek,
  getWeekKey,
  canStudentAccessSession,
} from '../data';
import { getSocket } from '../services/socket';
import { useDictionary } from '../hooks/useDictionary';
import { 
  Calendar, 
  Clock, 
  MapPin, 
  LogOut,
  KeyRound, 
  CheckCircle2, 
  Bell, 
  BookOpen, 
  Award, 
  Grid, 
  History, 
  Inbox,
  UserCheck,
  AlertCircle,
  FileText,
  Send,
  Check,
  Plus,
  X,
  Mail,
  CheckCheck,
  Star,
  MessageSquare,
  ThumbsUp,
  Sparkles,
  GraduationCap,
  Home,
  QrCode,
  User as UserIcon,
  ChevronDown,
  ChevronUp,
  HeartHandshake,
  Layers,
  ShieldCheck
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTutorialSeen, legacyTutorialSeen } from '../hooks/useTutorialSeen';
import { useAuth, getRoleHomePath } from '../context/AuthContext';
import { ThemeToggle } from './common/ThemeToggle';
import { NotificationModal } from './common/NotificationModal';
import { MonthCalendar } from './alumno/MonthCalendar';
import { AlumnoTutorialModal } from './alumno/AlumnoTutorialModal';

interface AlumnoDashboardProps {
  user?: User;
  onLogout?: () => void;
  onUpdateUser?: (user: User) => void;
}

// El escáner QR (html5-qrcode) se descarga recién al abrirlo
const MobileQRScannerModal = lazy(() => import('./common/MobileQRScannerModal').then(m => ({ default: m.MobileQRScannerModal })));

export default function AlumnoDashboard({ user: propUser, onLogout: propLogout, onUpdateUser: propUpdateUser }: AlumnoDashboardProps = {}) {
  const navigate = useNavigate();
  const auth = useAuth();
  const user = propUser || auth.currentUser;
  const onLogout = propLogout || auth.logout;
  const onUpdateUser = propUpdateUser || auth.updateUser;

  if (!user) return null;

  const [sessions, setSessions] = useState<Session[]>([]);
  const [notifications, setNotifications] = useState<WebNotification[]>([]);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  
  // Programas adicionales del Diccionario (pestañas propias)
  useDictionary();

  // Tab view controller with persistence across reloads
  // tutorias, psicoeducativo, my_bookings, history, inconvenientes
  const [activeSegment, setActiveSegment] = useState<'tutorias' | 'psicoeducativo' | 'comunidad' | 'my_bookings' | 'history' | 'inconvenientes' | (string & {})>(() => {
    const saved = localStorage.getItem('uft_alumno_active_segment');
    if (saved === 'disponibilidad') return 'tutorias';
    return (saved as string) || 'tutorias';
  });

  useEffect(() => {
    if (activeSegment) {
      localStorage.setItem('uft_alumno_active_segment', activeSegment);
    }
  }, [activeSegment]);
  
  // Date selector for schedules
  const [targetDate, setTargetDate] = useState<string>(getTodayDateStr());
  
  // Notification center toggle & timeframe filter
  const [showNotifInbox, setShowNotifInbox] = useState(false);
  const [notifTimeframe, setNotifTimeframe] = useState<'week' | 'all'>('week');
  const [bookingFeedback, setBookingFeedback] = useState<string | null>(null);
  // Todo aviso se cierra solo a los 6 s (los de error antes quedaban pegados)
  useEffect(() => {
    if (!bookingFeedback) return;
    const t = setTimeout(() => setBookingFeedback(null), 6000);
    return () => clearTimeout(t);
  }, [bookingFeedback]);
  const [isQRScannerOpen, setIsQRScannerOpen] = useState(false);
  const [showLogoutDropdown, setShowLogoutDropdown] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showMfa, setShowMfa] = useState(false);
  
  // Guided Tutorial Tour State
  const [isTutorialOpen, setIsTutorialOpen] = useState(false);
  const { hasSeen: hasSeenTutorial, markSeen: markTutorialSeen } = useTutorialSeen();

  // Mostrar el tutorial solo la primera vez que el estudiante entra al portal (registro en la BD)
  useEffect(() => {
    if (!user?.id || hasSeenTutorial('alumno')) return;
    if (legacyTutorialSeen(`uft_alumno_tutorial_shown_${user.id}`)) {
      markTutorialSeen('alumno');
      return;
    }
    const timer = setTimeout(() => setIsTutorialOpen(true), 700);
    return () => clearTimeout(timer);
  }, [user?.id, hasSeenTutorial, markTutorialSeen]);

  const handleCloseTutorial = () => {
    setIsTutorialOpen(false);
    markTutorialSeen('alumno');
  };

  const handleOpenTutorial = () => {
    setIsTutorialOpen(true);
  };

  // Availability & Requests States
  const [myAvailability, setMyAvailability] = useState<UserAvailability>({
    userId: user.id,
    role: 'alumno',
    days: [
      { day: 'Lunes', slots: [] },
      { day: 'Martes', slots: [] },
      { day: 'Miércoles', slots: [] },
      { day: 'Jueves', slots: [] },
      { day: 'Viernes', slots: [] },
      { day: 'Sábado', slots: [] },
      { day: 'Domingo', slots: [] }
    ],
    updatedAt: new Date().toISOString()
  });

  const [myRequests, setMyRequests] = useState<StudentRequest[]>([]);
  
  // Form hooks
  const [reqMessage, setReqMessage] = useState('');
  // Horarios propuestos: día -> módulos elegidos. Se envían como texto en `preferredTime`.
  const REQUEST_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const [reqSlots, setReqSlots] = useState<Record<string, string[]>>({});
  const [reqActiveDay, setReqActiveDay] = useState('Lunes');
  const [reqConflictSessionId, setReqConflictSessionId] = useState('');
  const toggleReqSlot = (day: string, slot: string) => {
    setReqSlots(prev => {
      const current = prev[day] || [];
      const next = current.includes(slot) ? current.filter(s => s !== slot) : [...current, slot];
      return { ...prev, [day]: next };
    });
  };
  const reqSelectedDays = REQUEST_DAYS.filter(day => (reqSlots[day] || []).length > 0);
  const reqPreferredTime = reqSelectedDays
    .map(day => `${day}: ${TIME_SLOTS.filter(slot => reqSlots[day].includes(slot)).join(', ')}`)
    .join(' | ');
  const [reqProgram, setReqProgram] = useState<'tutorias' | 'psicoeducativo'>('tutorias');
  // Área a la que pertenece una reserva: Tutorías, o el equipo psicoeducativo para talleres, comunidad y otros programas
  const bookingArea = (s: Session): 'tutorias' | 'psicoeducativo' => (s.program === 'tutorias' ? 'tutorias' : 'psicoeducativo');
  // Al cambiar de área se suelta la reserva elegida si era de la otra área (antes se podía mezclar)
  const selectReqProgram = (area: 'tutorias' | 'psicoeducativo') => {
    setReqProgram(area);
    setReqConflictSessionId(prev => {
      const chosen = sessions.find(s => s.id === prev);
      return chosen && bookingArea(chosen) !== area ? '' : prev;
    });
  };
  const [formFeedback, setFormFeedback] = useState<string | null>(null);

  // Feedback & Satisfaction state (Encuesta de Satisfacción de 12 preguntas)
  const [evaluatingSession, setEvaluatingSession] = useState<Session | null>(null);
  const [surveyAnswers, setSurveyAnswers] = useState<Record<number, number>>({});
  const [ratingComment, setRatingComment] = useState<string>('');
  const [ratingSuccessMsg, setRatingSuccessMsg] = useState<string | null>(null);
  const [isSubmittingRating, setIsSubmittingRating] = useState<boolean>(false);
  const [showSurveyInstructions, setShowSurveyInstructions] = useState<boolean>(false);
  // Campos extra de la encuesta de talleres psicoeducativos
  const [workshopExtra, setWorkshopExtra] = useState<{ mostUseful: string; additionalSupport: string; relatorPositive: string; relatorImprove: string }>({ mostUseful: '', additionalSupport: '', relatorPositive: '', relatorImprove: '' });
  const surveyCfg = getSurveyConfig(evaluatingSession || {});

  // Helper para abrir la encuesta con respuestas previas o iniciales
  const handleOpenEvaluationModal = (session: Session) => {
    const existing = session.ratings?.[user.id];
    const cfgQuestions = getSurveyConfig(session).questions;
    setEvaluatingSession(session);
    setWorkshopExtra({
      mostUseful: existing?.mostUseful || '',
      additionalSupport: existing?.additionalSupport || '',
      relatorPositive: existing?.relatorPositive || '',
      relatorImprove: existing?.relatorImprove || ''
    });
    setRatingSuccessMsg(null);
    setSurveyError(null);
    if (existing) {
      setRatingComment(existing.comment || '');
      if (existing.answers && Object.keys(existing.answers).length > 0) {
        setSurveyAnswers(existing.answers);
      } else {
        const initialMap: Record<number, number> = {};
        cfgQuestions.forEach(q => {
          initialMap[q.id] = existing.rating || 5;
        });
        setSurveyAnswers(initialMap);
      }
    } else {
      // Sin notas preseleccionadas: cada ítem lo elige el estudiante
      setSurveyAnswers({});
      setRatingComment('');
    }
  };

  const handleSetAnswer = (questionId: number, score: number) => {
    setSurveyAnswers(prev => ({
      ...prev,
      [questionId]: score
    }));
  };

  const handleSetAllAnswers = (score: number) => {
    const newAnswers: Record<number, number> = {};
    surveyCfg.questions.forEach(q => {
      newAnswers[q.id] = score;
    });
    setSurveyAnswers(newAnswers);
  };

  // Expandable syllabus state for history classes
  const [expandedHistorySyllabusIds, setExpandedHistorySyllabusIds] = useState<Record<string, boolean>>({});

  const toggleHistorySyllabus = (sessionId: string) => {
    setExpandedHistorySyllabusIds(prev => ({
      ...prev,
      [sessionId]: !prev[sessionId]
    }));
  };

  const [surveyError, setSurveyError] = useState<string | null>(null);
  const answeredCount = surveyCfg.questions.filter(q => surveyAnswers[q.id]).length;
  const answeredAverage = answeredCount
    ? surveyCfg.questions.reduce((acc, q) => acc + (surveyAnswers[q.id] || 0), 0) / answeredCount
    : 0;

  // Submit Satisfaction Evaluation
  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evaluatingSession) return;

    const totalQuestions = surveyCfg.questions.length;
    const unanswered = surveyCfg.questions.find(q => !surveyAnswers[q.id]);
    if (unanswered) {
      setSurveyError(`Falta responder ${totalQuestions - answeredCount} de ${totalQuestions} ítems.`);
      document.getElementById(`survey-item-${unanswered.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSurveyError(null);
    const sum = surveyCfg.questions.reduce((acc, q) => acc + surveyAnswers[q.id], 0);
    const calculatedAvg = Math.round((sum / totalQuestions) * 10) / 10;

    setIsSubmittingRating(true);
    const feedbackObj = {
      studentId: user.id,
      studentName: user.name,
      rating: calculatedAvg,
      // Solo los ítems de esta encuesta (una respuesta antigua podía traer otros)
      answers: Object.fromEntries(surveyCfg.questions.map(q => [q.id, surveyAnswers[q.id]])),
      comment: ratingComment.trim(),
      createdAt: new Date().toISOString(),
      surveyKind: surveyCfg.kind,
      ...(surveyCfg.kind !== 'habitos' ? {
        mostUseful: workshopExtra.mostUseful.trim(),
        additionalSupport: workshopExtra.additionalSupport,
        relatorPositive: workshopExtra.relatorPositive.trim(),
        relatorImprove: workshopExtra.relatorImprove.trim()
      } : {})
    };

    // Guardar la encuesta en MongoDB Atlas (solo el campo de este estudiante)
    const sessionId = evaluatingSession.id;
    try {
      const res = await fetch(`/api/sessions/${sessionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [`ratings.${user.id}`]: feedbackObj })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.error('Error guardando encuesta:', err);
      setIsSubmittingRating(false);
      alert('No se pudo guardar tu encuesta en el servidor. Intenta nuevamente.');
      return;
    }

    setSessions(prev => prev.map(s => s.id === sessionId
      ? { ...s, ratings: { ...(s.ratings || {}), [user.id]: feedbackObj } }
      : s
    ));

    setIsSubmittingRating(false);
    setRatingSuccessMsg(`¡Muchas gracias! Tu ${surveyCfg.title.toLowerCase()} ha sido registrada con éxito.`);
    setTimeout(() => {
      setEvaluatingSession(null);
      setRatingSuccessMsg(null);
      setRatingComment('');
      setSurveyAnswers({});
    }, 2000);
  };

  // Availability setup days
  const DAYS_OF_WEEK = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

  useEffect(() => {
    reloadData();

    // Sincronización en tiempo real vía WebSockets
    const socket = getSocket();
    const handleSessionsUpdate = (payload: any) => {
      if (payload?.session && payload.action === 'update') {
        setSessions(prev => {
          const updated = prev.map(s => s.id === payload.session.id ? payload.session : s);
          return updated;
        });
      } else if (payload?.session && payload.action === 'create') {
        setSessions(prev => {
          const updated = [payload.session, ...prev.filter(s => s.id !== payload.session.id)];
          return updated;
        });
      } else if (payload?.sessionId && payload.action === 'delete') {
        setSessions(prev => {
          const updated = prev.filter(s => s.id !== payload.sessionId);
          return updated;
        });
      } else {
        reloadData();
      }
    };

    // Varios eventos seguidos (ej. un comunicado masivo) se agrupan en una sola recarga
    let reloadTimer: ReturnType<typeof setTimeout> | undefined;
    const handleRealtimeUpdate = () => {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => reloadData(), 250);
    };

    // Las notificaciones dirigidas a otra persona no requieren recargar este panel
    const handleNotificationsUpdate = (payload: any) => {
      const toEmail = payload?.notification?.toEmail;
      if (toEmail && user.email && toEmail.toLowerCase() !== user.email.toLowerCase()) return;
      handleRealtimeUpdate();
    };

    socket.on('sessions:changed', handleSessionsUpdate);
    socket.on('student_requests:changed', handleRealtimeUpdate);
    socket.on('notifications:changed', handleNotificationsUpdate);
    socket.on('users:changed', handleRealtimeUpdate);
    socket.on('availabilities:changed', handleRealtimeUpdate);

    return () => {
      clearTimeout(reloadTimer);
      socket.off('sessions:changed', handleSessionsUpdate);
      socket.off('student_requests:changed', handleRealtimeUpdate);
      socket.off('notifications:changed', handleNotificationsUpdate);
      socket.off('users:changed', handleRealtimeUpdate);
      socket.off('availabilities:changed', handleRealtimeUpdate);
    };
  }, [user.email, user.id, user.name, user.career]);

  // Cada recarga lleva un número: si termina después de una recarga más nueva (o de una reserva/cancelación),
  // sus sesiones ya están viejas y se descartan. Sin esto, una respuesta lenta "desmarcaba" reservas.
  const reloadSeq = useRef(0);

  // Recarga todos los datos desde MongoDB Atlas (si una consulta falla se conserva el estado actual)
  const reloadData = async () => {
    const seq = ++reloadSeq.current;
    try {
      if (user.email) {
        const notifRes = await fetch(`/api/notifications?email=${encodeURIComponent(user.email)}`);
        if (notifRes.ok) {
          const notifsFromApi = await notifRes.json();
          if (Array.isArray(notifsFromApi)) {
            const sorted = notifsFromApi.sort((a: WebNotification, b: WebNotification) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
            setNotifications(sorted);
          }
        }
      }
    } catch (nErr) {
      console.error('Error cargando notificaciones:', nErr);
    }

    try {
      const uRes = await fetch('/api/users');
      if (uRes.ok) {
        const usersFromApi = await uRes.json();
        if (Array.isArray(usersFromApi)) setAllUsers(usersFromApi);
      }
    } catch (e) {
      console.error('Error cargando usuarios:', e);
    }

    try {
      const avRes = await fetch('/api/availabilities');
      if (avRes.ok) {
        const avsFromApi = await avRes.json();
        if (Array.isArray(avsFromApi)) {
          const existing = avsFromApi.find((a: UserAvailability) => a.userId === user.id);
          if (existing) setMyAvailability(existing);
        }
      }
    } catch (e) {
      console.error('Error cargando disponibilidad:', e);
    }

    try {
      const rRes = await fetch('/api/student-requests');
      if (rRes.ok) {
        const reqsFromApi = await rRes.json();
        if (Array.isArray(reqsFromApi)) {
          setMyRequests(reqsFromApi.filter((r: StudentRequest) => r.studentId === user.id));
        }
      }
    } catch (e) {
      console.error('Error cargando solicitudes:', e);
    }

    try {
      const res = await fetch('/api/sessions');
      if (res.ok) {
        const sessionsFromApi = await res.json();
        if (Array.isArray(sessionsFromApi) && seq === reloadSeq.current) setSessions(sessionsFromApi);
      }
    } catch (e) {
      console.error('Error cargando sesiones:', e);
    }
  };

  // Filter sessions that are open for registration on selected day
  const availableSchedules = sessions.filter(s => {
    const isProgramMatch = s.program === activeSegment;
    const isDateMatch = s.date === targetDate;

    // Las sesiones personalizadas (1 a 1) solo son visibles para el estudiante para quien fueron creadas
    if (!canStudentAccessSession(s, user.id, sessions)) return false;

    return isProgramMatch && isDateMatch;
  });

  // Los horarios ofrecidos de un mismo grupo (1 a 1) se muestran juntos en una sola tarjeta
  const scheduleCards = useMemo(() => {
    const cards: Session[][] = [];
    const byGroup = new Map<string, Session[]>();
    availableSchedules.forEach(s => {
      if (!s.offerGroupId) {
        cards.push([s]);
        return;
      }
      const group = byGroup.get(s.offerGroupId);
      if (group) {
        group.push(s);
      } else {
        const newGroup = [s];
        byGroup.set(s.offerGroupId, newGroup);
        cards.push(newGroup);
      }
    });
    return cards;
  }, [availableSchedules]);

  // Próximas sesiones disponibles en el programa activo para facilitar la navegación
  const upcomingProgramSessions = useMemo(() => {
    return sessions
      .filter(s => {
        if (s.program !== activeSegment) return false;
        if (s.isCompleted || isSessionPast(s)) return false;

        return canStudentAccessSession(s, user.id, sessions);
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.timeSlot.localeCompare(b.timeSlot));
  }, [sessions, activeSegment, user.id]);

  // Fechas únicas con sesiones programadas vigentes
  const upcomingProgramDates = useMemo(() => {
    return Array.from(new Set(upcomingProgramSessions.map(s => s.date)));
  }, [upcomingProgramSessions]);

  // Active bookings where student is registered and session is active (not past and not completed)
  const myActiveBookings = sessions.filter(s => 
    s.studentIds.includes(user.id) && 
    !s.isCompleted && 
    !isSessionPast(s) && 
    s.attendance?.[user.id] !== 'presente' && 
    s.attendance?.[user.id] !== 'ausente'
  );
  // Reservas del área elegida en "Avisar inconveniente"
  const reqAreaBookings = myActiveBookings.filter(s => bookingArea(s) === reqProgram);
  
  // Weekly active bookings for the current week (from Monday to Sunday)
  const currentWeekActiveBookings = sessions.filter(s => {
    if (!s.studentIds.includes(user.id)) return false;
    if (s.isCompleted || isSessionPast(s)) return false;
    if (s.attendance?.[user.id] === 'presente' || s.attendance?.[user.id] === 'ausente') return false;
    return getWeekKey(s.date) === getWeekKey(getTodayDateStr());
  });

  // Weekly active bookings for the selected target date's week
  const targetWeekActiveBookings = sessions.filter(s => {
    if (!s.studentIds.includes(user.id)) return false;
    if (s.isCompleted || isSessionPast(s)) return false;
    if (s.attendance?.[user.id] === 'presente' || s.attendance?.[user.id] === 'ausente') return false;
    return getWeekKey(s.date) === getWeekKey(targetDate);
  });

  // History of completed or past/archived classes
  const myHistory = sessions.filter(s => 
    s.studentIds.includes(user.id) && 
    (s.isCompleted || isSessionPast(s) || s.attendance?.[user.id] === 'presente' || s.attendance?.[user.id] === 'ausente')
  );

  // Enroll student in an group session / workshop
  const handleRegisterSlot = async (session: Session) => {
    // Check if already registered
    if (session.studentIds.includes(user.id)) {
      setBookingFeedback('Ya te encuentras registrado en este bloque horario.');
      return;
    }

    // Validación estricta para sesiones personalizadas / individuales (1 a 1)
    if (!canStudentAccessSession(session, user.id, sessions)) {
      setBookingFeedback('⚠️ Esta tutoría es de carácter personalizado y se encuentra asignada exclusivamente a otro estudiante.');
      return;
    }

    // Check if session has ended or is archived/completed
    if (isSessionPast(session) || session.isCompleted) {
      setBookingFeedback('⚠️ Esta tutoría ya ha finalizado y se encuentra archivada, por lo que no es posible inscribirse.');
      return;
    }

    // La inscripción se mantiene abierta hasta el inicio de la sesión
    if (isRegistrationWindowClosed(session.date, session.timeSlot)) {
      setBookingFeedback('⚠️ Plazo de inscripción cerrado: esta sesión ya comenzó. Puedes inscribirte hasta el momento en que inicia.');
      return;
    }

    // Check if full
    if (session.studentIds.length >= session.maxSpots) {
      setBookingFeedback('Este bloque de horario ya se encuentra lleno. Solicita una tutoría personalizada con el docente.');
      return;
    }

    // Regla Institucional Estricta: Un estudiante nunca puede superar 5 reservas activas en la misma semana
    // (Esta regla solo puede ser omitida cuando un docente/coordinador asigna una tutoría personalizada)
    const activeInWeek = getStudentActiveBookingsInWeek(sessions, user.id, session.date);
    if (activeInWeek.length >= MAX_WEEKLY_ACTIVE_BOOKINGS) {
      setBookingFeedback(`⚠️ Límite semanal alcanzado: No es posible tener más de ${MAX_WEEKLY_ACTIVE_BOOKINGS} reservas activas en una misma semana (tienes ${activeInWeek.length}/${MAX_WEEKLY_ACTIVE_BOOKINGS}). Si requieres apoyo adicional extraordinario, solicita una tutoría personalizada.`);
      return;
    }

    // Guardar la reserva en MongoDB Atlas. El servidor agrega solo a este alumno de forma atómica
    // y valida cupo, límite semanal y plazo (antes se enviaba la lista completa y dos reservas
    // simultáneas se pisaban entre sí).
    let savedSession: Session | undefined;
    try {
      const res = await fetch(`/api/sessions/${session.id}/enroll`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      savedSession = data?.session;
    } catch (err: any) {
      console.error('Error guardando reserva:', err);
      const serverMsg = err?.message && !String(err.message).startsWith('HTTP') ? err.message : '';
      setBookingFeedback(`⚠️ ${serverMsg || 'No se pudo guardar tu reserva en el servidor. Intenta nuevamente.'}`);
      reloadData();
      return;
    }

    reloadSeq.current++; // descarta recargas iniciadas antes de esta reserva
    if (savedSession) setSessions(prev => prev.map(s => s.id === session.id ? savedSession! : s));

    // Notificar al alumno de forma minimalista protegiendo datos sensibles
    const kindLabel = session.type?.includes('taller') ? 'el taller'
      : session.type?.startsWith('tutoria') ? 'la tutoría'
      : 'la actividad';
    const [yy, mm, dd] = (session.date || '').split('-').map(Number);
    const prettyDate = yy && mm && dd
      ? new Date(yy, mm - 1, dd).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })
      : session.date;
    const timeText = session.timeSlot ? ` a las ${session.timeSlot.split('-')[0].trim()}` : '';
    triggerNotification(
      user.email,
      user.name,
      `Reserva confirmada: ${session.title}`,
      `Tu cupo en ${kindLabel} "${session.title}" quedó reservado para el ${prettyDate}${timeText}. Revisa los detalles en la plataforma.`
    );

    setBookingFeedback("¡Inscripción confirmada! Te hemos enviado el comprobante a tu correo institucional.");
    reloadData();

    // Clear feedback
    setTimeout(() => {
      setBookingFeedback(null);
    }, 5000);
  };

  // Withdraw / Cancel booking
  const handleCancelBooking = async (sessionId: string) => {
    if (confirm('¿Estás seguro que deseas cancelar tu reserva para esta tutoría/taller?')) {
      const targetToCancel = sessions.find(s => s.id === sessionId);
      if (!targetToCancel) return;

      // Guardar la cancelación en MongoDB Atlas (el servidor quita solo a este alumno)
      let savedSession: Session | undefined;
      try {
        const res = await fetch(`/api/sessions/${sessionId}/enroll`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
        savedSession = data?.session;
      } catch (err) {
        console.error('Error cancelando reserva:', err);
        setBookingFeedback('⚠️ No se pudo cancelar tu reserva en el servidor. Intenta nuevamente.');
        return;
      }

      reloadSeq.current++; // descarta recargas iniciadas antes de esta cancelación
      if (savedSession) setSessions(prev => prev.map(s => s.id === sessionId ? savedSession! : s));

      // Notify cancel confirmation
      const targetSession = sessions.find(sm => sm.id === sessionId);
      if (targetSession) {
        triggerNotification(
          user.email,
          user.name,
          `Cancelación de Reserva: ${targetSession.title}`,
          `Has liberado tu cupo en "${targetSession.title}" del día ${targetSession.date}.`
        );
        setBookingFeedback(`Reserva cancelada: "${targetSession.title}" (${targetSession.date}). Tu cupo quedó liberado.`);
      }

      reloadData();
    }
  };

  const customProgramTabs = getCustomPrograms();
  const isCustomProgramSegment = customProgramTabs.some(p => p.key === activeSegment);
  const isProgramSegment = activeSegment === 'tutorias' || activeSegment === 'psicoeducativo' || activeSegment === 'comunidad' || isCustomProgramSegment;

  // Identidad visual de cada programa, para que el cambio entre uno y otro sea evidente aunque no haya sesiones
  const segmentInfo = activeSegment === 'comunidad'
    ? {
        icon: HeartHandshake,
        badge: 'Comunidad UFT',
        title: 'Actividades para la Comunidad',
        description: 'Actividades abiertas a toda la comunidad universitaria organizadas por Trayectoria Estudiantil.',
        listTitle: 'Actividades disponibles',
        emptyTitle: 'No hay actividades para la comunidad',
        emptyHint: 'Aún no hay actividades programadas. Revisa más adelante o atento a los comunicados.',
        banner: 'bg-purple-700 border-purple-700',
        badgeCls: 'bg-white/20 text-white',
        accentText: 'text-purple-700 dark:text-purple-300',
        emptyCard: 'border-purple-200 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/20',
        emptyIcon: 'bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300',
      }
    : activeSegment === 'psicoeducativo'
    ? {
        icon: BookOpen,
        badge: 'Apoyo Psicoeducativo',
        title: 'Talleres Psicoeducativos',
        description: 'Talleres de hábitos de estudio, manejo de la ansiedad y asesorías con el equipo psicoeducativo.',
        listTitle: 'Talleres disponibles',
        emptyTitle: 'No hay talleres psicoeducativos',
        emptyHint: 'Aún no hay talleres programados. Si necesitas apoyo, puedes pedir una asesoría individual desde "Inconvenientes".',
        banner: 'bg-teal-700 border-teal-700',
        badgeCls: 'bg-white/20 text-white',
        accentText: 'text-teal-700 dark:text-teal-300',
        emptyCard: 'border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20',
        emptyIcon: 'bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300',
      }
    : isCustomProgramSegment
    ? {
        icon: Layers,
        badge: 'Programa',
        title: programLabel(activeSegment),
        description: 'Actividades grupales de este programa de Trayectoria Estudiantil.',
        listTitle: 'Actividades disponibles',
        emptyTitle: 'No hay actividades',
        emptyHint: 'Aún no hay actividades programadas en este programa.',
        banner: 'bg-amber-700 border-amber-700',
        badgeCls: 'bg-white/20 text-white',
        accentText: 'text-amber-700 dark:text-amber-300',
        emptyCard: 'border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20',
        emptyIcon: 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300',
      }
    : {
        icon: Award,
        badge: 'Apoyo Académico',
        title: 'Tutorías Colectivas',
        description: 'Sesiones grupales por asignatura (Matemática, Programación, Derecho...) guiadas por un tutor par.',
        listTitle: 'Tutorías disponibles',
        emptyTitle: 'No hay tutorías colectivas',
        emptyHint: 'Aún no hay tutorías programadas. Si necesitas apoyo, puedes pedir una tutoría personalizada desde "Inconvenientes".',
        banner: 'bg-[#092c4c] border-[#092c4c]',
        badgeCls: 'bg-[#3a9ad9]/30 text-sky-100',
        accentText: 'text-[#092c4c] dark:text-sky-300',
        emptyCard: 'border-sky-200 dark:border-sky-900 bg-sky-50/40 dark:bg-sky-950/20',
        emptyIcon: 'bg-sky-100 dark:bg-sky-950 text-[#092c4c] dark:text-sky-300',
      };
  const SegmentIcon = segmentInfo.icon;

  // Tira de 5 días: parte hoy, pero si se eligió en el calendario una fecha fuera de esos días, la tira
  // se mueve para incluirla y marcarla (antes quedaba sin marcar y parecía que la fecha no cambiaba)
  const presetDates = useMemo(() => {
    const todayWindow = getDynamicPresetDates(5);
    if (todayWindow.includes(targetDate)) return todayWindow;
    const [y, m, d] = targetDate.split('-').map(Number);
    return Array.from({ length: 5 }, (_, i) => {
      const day = new Date(y, m - 1, d + i);
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    });
  }, [targetDate]);
  const [showMonthCalendar, setShowMonthCalendar] = useState(false);
  // Sesiones disponibles por fecha (para el calendario del mes) y fechas con reserva propia
  const monthCounts = useMemo(() => {
    const map: Record<string, number> = {};
    sessions.forEach(s => {
      if (s.program === activeSegment && !s.isCompleted && !isSessionPast(s) && canStudentAccessSession(s, user.id)) {
        map[s.date] = (map[s.date] || 0) + 1;
      }
    });
    return map;
  }, [sessions, activeSegment, user.id]);
  const bookedDates = useMemo(() => new Set(myActiveBookings.map(s => s.date)), [myActiveBookings]);
  const unreadCount = notifications.filter(n => !n.read).length;

  return (
    <div className="min-h-screen w-full bg-slate-50 dark:bg-slate-950 flex flex-col font-sans transition-colors duration-200" id="alumno-dashboard-wrapper">
      {/* Top Header Navigation Bar */}
      <header className="bg-[#092c4c] dark:bg-slate-900 text-white shadow-md sticky top-0 z-40 border-b border-[#153a5c] dark:border-slate-800 select-none">
        <div className="w-full px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between min-h-16 gap-x-3 gap-y-2 py-2">
            {/* Logo e Identidad Institucional */}
            <div className="order-1 flex items-center gap-3 shrink-0">
              <div className="bg-white p-1 rounded-lg flex items-center justify-center shadow-xs">
                <img src="/logo-uft.png" alt="UFT" className="h-6 w-auto object-contain" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-black tracking-tight leading-none text-white">
                  Trayectoria <span className="text-[#3a9ad9]">UFT</span>
                </span>
                <span className="text-[10px] text-slate-300 dark:text-slate-400 font-medium">
                  Portal Alumno
                </span>
              </div>
            </div>

            {/* Navegación Superior Principal: siempre visible. En pantallas angostas baja a una fila propia
                y los botones se reparten en varias líneas en vez de quedar ocultos. */}
            {/* En celular las pestañas que ya están en la barra inferior se ocultan; quedan Inconvenientes y los programas del Diccionario */}
            <nav id="alumno-desktop-nav-bar" className={`order-3 w-full ${customProgramTabs.length ? 'flex' : 'hidden md:flex'} flex-wrap items-center gap-1.5 lg:gap-2 2xl:order-2 2xl:w-auto 2xl:flex-1 2xl:min-w-0 2xl:justify-center`}>
              <button
                type="button"
                onClick={() => setActiveSegment('tutorias')}
                className={`hidden md:flex items-center gap-1.5 lg:gap-2 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-[13px] lg:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  activeSegment === 'tutorias'
                    ? 'bg-[#3a9ad9] text-[#092c4c] shadow-sm font-black'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Award className="h-4 w-4 lg:h-4.5 lg:w-4.5 shrink-0" />
                <span>Tutorías Colectivas</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSegment('psicoeducativo')}
                className={`hidden md:flex items-center gap-1.5 lg:gap-2 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-[13px] lg:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  activeSegment === 'psicoeducativo'
                    ? 'bg-[#3a9ad9] text-[#092c4c] shadow-sm font-black'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <BookOpen className="h-4 w-4 lg:h-4.5 lg:w-4.5 shrink-0" />
                <span>Talleres Psicoeducativos</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSegment('comunidad')}
                className={`hidden md:flex items-center gap-1.5 lg:gap-2 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-[13px] lg:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  activeSegment === 'comunidad'
                    ? 'bg-[#3a9ad9] text-[#092c4c] shadow-sm font-black'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <HeartHandshake className="h-4 w-4 lg:h-4.5 lg:w-4.5 shrink-0" />
                <span>Comunidad</span>
              </button>

              {customProgramTabs.map(p => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setActiveSegment(p.key)}
                  className={`flex items-center gap-1.5 lg:gap-2 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-[13px] lg:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                    activeSegment === p.key
                      ? 'bg-[#3a9ad9] text-[#092c4c] shadow-sm font-black'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Layers className="h-4 w-4 lg:h-4.5 lg:w-4.5 shrink-0" />
                  <span>{p.label}</span>
                </button>
              ))}

              <button
                type="button"
                onClick={() => setActiveSegment('my_bookings')}
                className={`hidden md:flex items-center gap-1.5 lg:gap-2 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-[13px] lg:text-sm font-bold transition-all cursor-pointer whitespace-nowrap relative ${
                  activeSegment === 'my_bookings'
                    ? 'bg-[#3a9ad9] text-[#092c4c] shadow-sm font-black'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Grid className="h-4 w-4 lg:h-4.5 lg:w-4.5 shrink-0" />
                <span>Mis Reservas</span>
                {myActiveBookings.length > 0 && (
                  <span className={`px-1.5 lg:px-2 py-0.2 rounded-full text-[10px] font-black ${
                    activeSegment === 'my_bookings' ? 'bg-[#092c4c] text-white' : 'bg-amber-500 text-white'
                  }`}>
                    {myActiveBookings.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveSegment('history')}
                className={`hidden md:flex items-center gap-1.5 lg:gap-2 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-[13px] lg:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  activeSegment === 'history'
                    ? 'bg-[#3a9ad9] text-[#092c4c] shadow-sm font-black'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <History className="h-4 w-4 lg:h-4.5 lg:w-4.5 shrink-0" />
                <span>Historial</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSegment('inconvenientes')}
                className={`hidden md:flex items-center gap-1.5 lg:gap-2 px-2.5 sm:px-3 lg:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-[13px] lg:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  activeSegment === 'inconvenientes'
                    ? 'bg-[#3a9ad9] text-[#092c4c] shadow-sm font-black'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <AlertCircle className="h-4 w-4 lg:h-4.5 lg:w-4.5 text-amber-300 shrink-0" />
                <span>Inconvenientes</span>
              </button>
            </nav>

            {/* Acciones Derecha (Bandeja, ThemeToggle, Perfil y Logout) */}
            <div id="alumno-header-actions-group" className="order-2 flex items-center gap-1.5 sm:gap-2 shrink-0 2xl:order-3">
              {/* Escáner QR solo en equipos táctiles: tablet aquí, celular como burbuja flotante. En escritorio no aparece */}
              <button
                type="button"
                onClick={() => setIsQRScannerOpen(true)}
                className="hidden md:pointer-coarse:flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#3a9ad9] hover:brightness-110 text-[#092c4c] text-xs font-extrabold transition-all cursor-pointer"
                title="Escanear Código QR de Asistencia"
              >
                <QrCode className="h-4 w-4" />
                <span>Escanear QR</span>
              </button>

              <button
                type="button"
                onClick={() => setShowNotifInbox(prev => !prev)}
                className={`relative p-2 rounded-xl transition-all cursor-pointer ${
                  showNotifInbox
                    ? 'bg-[#3a9ad9] text-[#092c4c]'
                    : 'bg-white/10 hover:bg-white/20 text-slate-200'
                }`}
                title="Bandeja de Correo y Comunicados"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-[#e28743] text-white px-1.5 py-0.2 rounded-full text-[9px] font-extrabold border-2 border-[#092c4c]">
                    {unreadCount}
                  </span>
                )}
              </button>

              <ThemeToggle />

              {/* Botón de Tutorial Replay (!) */}
              <button
                type="button"
                onClick={handleOpenTutorial}
                className="flex items-center justify-center w-8 h-8 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 text-amber-300 border border-amber-400/40 transition-all cursor-pointer shadow-xs hover:scale-105 active:scale-95 shrink-0"
                title="Ver Tutorial del Portal (!)"
                aria-label="Ver Tutorial del Portal"
                id="alumno-tutorial-replay-btn"
              >
                <span className="text-sm font-black leading-none font-mono">!</span>
              </button>

              {/* Perfil del Alumno con Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowLogoutDropdown(!showLogoutDropdown)}
                  className="flex items-center gap-2 bg-white/10 hover:bg-white/15 px-3 py-1.5 rounded-xl text-xs font-bold text-white transition cursor-pointer border border-white/10"
                >
                  <UserIcon className="h-3.5 w-3.5 text-[#3a9ad9]" />
                  <span className="max-w-[120px] truncate hidden sm:inline">{user.name}</span>
                  <ChevronDown className="h-3 w-3 text-slate-300" />
                </button>

                {showLogoutDropdown && (
                  <div className="bg-[#0a0a0a] border border-white/15 rounded-xl p-3 space-y-2.5 animate-fade-in text-xs absolute right-0 z-50 shadow-2xl top-[110%] w-60">
                    <div className="pb-2 border-b border-white/10 text-[11px] text-slate-300 space-y-0.5">
                      <p className="font-extrabold text-white truncate">{user.name}</p>
                      <p className="text-[10px] text-[#3a9ad9] truncate">{user.career || 'Estudiante UFT'}</p>
                      <p className="text-[9px] text-slate-400 font-mono mt-0.5 truncate">{user.rut ? `RUT: ${user.rut}` : user.email}</p>
                    </div>

                    {Array.isArray(user.roles) && user.roles.length > 1 && (
                      <div className="pb-2 border-b border-white/10 space-y-1.5">
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Cambiar de Portal</p>
                        <div className="space-y-1">
                          {user.roles.filter(r => r !== 'alumno').map(r => {
                            if (r === 'tutor') {
                              const userTutorTypes = Array.isArray(user.tutorTypes) && user.tutorTypes.length > 0
                                ? user.tutorTypes
                                : [user.tutorType || 'tutor_par'];
                              const hasBoth = userTutorTypes.includes('tutor_par') && userTutorTypes.includes('tutor_de_tutores');

                              if (hasBoth) {
                                return (
                                  <React.Fragment key="tutor_options">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShowLogoutDropdown(false);
                                        auth.login({ ...user, role: 'tutor', tutorType: 'tutor_par' });
                                        navigate('/tutor');
                                      }}
                                      className="w-full text-left px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 hover:text-white transition flex items-center justify-between text-[11px] font-semibold cursor-pointer border border-emerald-500/20"
                                    >
                                      <span>🧑‍🏫 Portal Tutor Par</span>
                                      <span className="text-[10px] text-emerald-400 font-bold">Ir &rarr;</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShowLogoutDropdown(false);
                                        auth.login({ ...user, role: 'tutor', tutorType: 'tutor_de_tutores' });
                                        navigate('/tutor');
                                      }}
                                      className="w-full text-left px-2.5 py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 hover:text-white transition flex items-center justify-between text-[11px] font-semibold cursor-pointer border border-indigo-500/20"
                                    >
                                      <span>🛡️ Portal Tutor de Tutores</span>
                                      <span className="text-[10px] text-indigo-400 font-bold">Ir &rarr;</span>
                                    </button>
                                  </React.Fragment>
                                );
                              }

                              const isLead = userTutorTypes.includes('tutor_de_tutores') || user.tutorType === 'tutor_de_tutores';
                              return (
                                <button
                                  key="tutor"
                                  type="button"
                                  onClick={() => {
                                    setShowLogoutDropdown(false);
                                    auth.login({ ...user, role: 'tutor', tutorType: isLead ? 'tutor_de_tutores' : 'tutor_par' });
                                    navigate('/tutor');
                                  }}
                                  className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 hover:text-white transition flex items-center justify-between text-[11px] font-semibold cursor-pointer"
                                >
                                  <span>{isLead ? '🛡️ Portal Tutor de Tutores' : '🧑‍🏫 Portal Tutor Par'}</span>
                                  <span className="text-[10px] text-[#3a9ad9] font-bold">Ir &rarr;</span>
                                </button>
                              );
                            }

                            return (
                              <button
                                key={r}
                                type="button"
                                onClick={() => {
                                  setShowLogoutDropdown(false);
                                  auth.login({ ...user, role: r });
                                  navigate(getRoleHomePath(r));
                                }}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 hover:text-white transition flex items-center justify-between text-[11px] font-semibold cursor-pointer"
                              >
                                <span>{r === 'docente' ? '👨‍🏫 Portal Docente' : '🛡️ Panel Administrador'}</span>
                                <span className="text-[10px] text-[#3a9ad9] font-bold">Ir &rarr;</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowLogoutDropdown(false);
                        setShowChangePassword(true);
                      }}
                      className="w-full mb-2 bg-white/10 hover:bg-white/20 text-white font-bold py-2 px-3 rounded-lg text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>Cambiar contraseña</span>
                    </button>

                    {canUseMfa(user) && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowLogoutDropdown(false);
                          setShowMfa(true);
                        }}
                        className="w-full mb-2 bg-white/10 hover:bg-white/20 text-white font-bold py-2 px-3 rounded-lg text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>Verificación en dos pasos</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowLogoutDropdown(false);
                        onLogout();
                      }}
                      className="w-full bg-red-650 hover:bg-red-700 text-white font-bold py-2 px-3 rounded-lg text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Cerrar Sesión</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Celular: QR como burbuja flotante bajo el perfil. Va dentro del header (sticky), así lo sigue al hacer scroll */}
        <button
          id="alumno-mobile-qr-section"
          type="button"
          onClick={() => setIsQRScannerOpen(true)}
          aria-label="Escanear QR de asistencia"
          title="Escanear Código QR de Asistencia"
          className="hidden max-md:pointer-coarse:flex absolute right-4 top-full mt-3 w-12 h-12 rounded-full items-center justify-center bg-[#3a9ad9] text-white shadow-lg shadow-sky-500/40 border-[3px] border-white dark:border-slate-900 active:scale-90 transition-transform cursor-pointer"
        >
          <QrCode className="w-6 h-6" />
        </button>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-slate-950 transition-colors duration-200" id="student-main-panel-workspace">

        {/* Content Section Wrapper */}
        <div className="flex-1 p-3 sm:p-6 md:p-8 pb-28 md:pb-8 max-w-4xl w-full mx-auto" id="alumno-main-dynamic-card-viewport">
        
        {/* Profile Info matching student card - Compact & responsive */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-800 p-4 sm:p-5 space-y-3.5 relative overflow-hidden transition-colors" id="student-main-profile-card">
          <div className="absolute top-0 right-0 bg-brand-celeste/20 text-brand-navy dark:text-sky-300 rounded-bl-xl px-2.5 py-0.5 sm:px-3 sm:py-1 text-[8px] sm:text-[9px] font-bold uppercase tracking-wider">
            PREGRADO UFT
          </div>

          <div className="pt-1">
            <div className="space-y-0.5 min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold uppercase text-slate-800 dark:text-white tracking-tight leading-tight truncate">
                {user.name}
              </h2>
              <p className="text-xs text-brand-celeste font-bold truncate">{user.career}</p>
              {user.rut && <p className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">RUT: {user.rut}</p>}
            </div>
          </div>

          {/* Booking Metrics */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div 
              onClick={() => setActiveSegment('my_bookings')}
              className="bg-slate-50 dark:bg-slate-800/60 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800 text-center cursor-pointer hover:border-brand-celeste transition-colors"
              title={`Tienes ${currentWeekActiveBookings.length} reservas activas esta semana (máximo ${MAX_WEEKLY_ACTIVE_BOOKINGS}).`}
            >
              <span className="text-[9px] sm:text-[10px] text-slate-400 dark:text-slate-400 font-semibold uppercase block">Reservas Semanales</span>
              <span className="text-base sm:text-lg font-bold text-brand-navy dark:text-sky-300 block mt-0.5">{currentWeekActiveBookings.length} / {MAX_WEEKLY_ACTIVE_BOOKINGS}</span>
            </div>
            <div 
              onClick={() => setActiveSegment('history')}
              className="bg-slate-50 dark:bg-slate-800/60 p-2.5 sm:p-3 rounded-xl border border-slate-100 dark:border-slate-800 text-center cursor-pointer hover:border-brand-celeste transition-colors"
            >
              <span className="text-[9px] sm:text-[10px] text-slate-400 dark:text-slate-400 font-semibold uppercase block">Asistencias</span>
              <span className="text-base sm:text-lg font-bold text-brand-navy dark:text-sky-300 block mt-0.5">{myHistory.length}</span>
            </div>
          </div>
        </div>

        {/* Dynamic Booking Screen Section */}
        <div className="mt-4 sm:mt-5 space-y-4" id="alumno-segment-body">
          
          {/* Aviso flotante de reservas y cancelaciones: siempre visible aunque se haya hecho scroll
              (antes estaba arriba de la página y al cancelar desde "Mis reservas" no se veía nada) */}
          {bookingFeedback && (() => {
            const isWarning = bookingFeedback.startsWith('⚠️');
            return (
              <div
                role="status"
                aria-live="polite"
                className={`fixed left-1/2 -translate-x-1/2 bottom-24 md:bottom-6 z-[60] w-[calc(100%-2rem)] max-w-md p-3.5 rounded-xl text-xs font-semibold shadow-xl animate-fade-in flex items-start gap-2 border ${
                  isWarning
                    ? 'bg-amber-50 dark:bg-amber-950 text-amber-900 dark:text-amber-100 border-amber-300 dark:border-amber-800'
                    : 'bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-100 border-emerald-300 dark:border-emerald-800'
                }`}
              >
                {isWarning
                  ? <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  : <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />}
                <span className="flex-1">{bookingFeedback.replace(/^⚠️\s*/, '')}</span>
                <button type="button" onClick={() => setBookingFeedback(null)} className="shrink-0 opacity-60 hover:opacity-100 cursor-pointer" aria-label="Cerrar aviso">
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })()}

          {/* Encabezado del programa activo (color, ícono y texto propios de cada uno) */}
          {isProgramSegment && (
            <div
              key={activeSegment}
              id="alumno-segment-banner"
              className={`rounded-2xl border p-4 sm:p-5 text-white flex items-center gap-3.5 shadow-sm animate-fade-in ${segmentInfo.banner}`}
            >
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <SegmentIcon className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="min-w-0">
                <span className={`inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full ${segmentInfo.badgeCls}`}>
                  {segmentInfo.badge}
                </span>
                <h2 className="text-base sm:text-lg font-extrabold leading-tight mt-1">{segmentInfo.title}</h2>
                <p className="text-[11px] sm:text-xs text-white/85 mt-0.5">{segmentInfo.description}</p>
              </div>
            </div>
          )}

          {/* Date Picker (Calendar selector widget shown above slot cards in reference gym mockup) */}
          {isProgramSegment && (
            <div id="alumno-date-picker-card" className="bg-white dark:bg-slate-900 rounded-xl shadow-xs border border-slate-100 dark:border-slate-800 p-3.5 sm:p-4 space-y-3 transition-colors">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    Selecciona una Fecha
                  </label>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    Navega por los días o abre el calendario del mes
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowMonthCalendar(v => !v)}
                  aria-expanded={showMonthCalendar}
                  className={`self-start sm:self-auto flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-bold transition cursor-pointer ${
                    showMonthCalendar
                      ? 'bg-[#092c4c] dark:bg-[#3a9ad9] border-[#092c4c] dark:border-[#3a9ad9] text-white dark:text-slate-900'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-[#092c4c] dark:text-sky-300 hover:border-[#3a9ad9]'
                  }`}
                >
                  <Calendar className="w-4 h-4" />
                  <span>{showMonthCalendar ? 'Ocultar calendario' : 'Ver calendario del mes'}</span>
                </button>
              </div>
              
              <div className="flex gap-1.5 sm:gap-2 overflow-x-auto pb-1 scrollbar-none">
                {presetDates.map(d => {
                  const dateObj = new Date(d + "T00:00:00");
                  const weekday = dateObj.toLocaleDateString('es-ES', { weekday: 'short' });
                  const day = dateObj.getDate();
                  const isCur = d === targetDate;
                  const countForDay = sessions.filter(
                    s => s.program === activeSegment && 
                         s.date === d && 
                         !s.isCompleted && 
                         !isSessionPast(s) &&
                         canStudentAccessSession(s, user.id)
                  ).length;

                  return (
                    <button
                      key={d}
                      onClick={() => setTargetDate(d)}
                      className={`flex-1 min-w-[58px] py-1.5 px-1 rounded-lg border text-center transition-all cursor-pointer relative ${
                        isCur
                          ? 'bg-[#092c4c] dark:bg-[#3a9ad9] border-[#092c4c] dark:border-[#3a9ad9] text-white dark:text-slate-900 font-bold shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-100 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold hover:border-brand-celeste'
                      }`}
                    >
                      <span className="block text-[8px] uppercase">{weekday}</span>
                      <span className="block text-xs sm:text-sm">{day}</span>
                      {countForDay > 0 && (
                        <span className={`inline-block text-[8px] font-extrabold px-1 rounded-full ${
                          isCur ? 'bg-[#3a9ad9] text-[#092c4c] dark:bg-[#092c4c] dark:text-white' : 'bg-blue-100 dark:bg-sky-950 text-[#092c4c] dark:text-sky-300'
                        }`}>
                          {countForDay} {countForDay === 1 ? 'sesión' : 'sesiones'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {showMonthCalendar ? (
                <MonthCalendar
                  selected={targetDate}
                  today={getTodayDateStr()}
                  onSelect={(d) => setTargetDate(d)}
                  counts={monthCounts}
                  booked={bookedDates}
                />
              ) : upcomingProgramDates.filter(d => !presetDates.includes(d)).length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMonthCalendar(true)}
                  className="w-full pt-2 border-t border-slate-100 dark:border-slate-800 text-left text-xs font-bold text-[#3a9ad9] hover:underline cursor-pointer"
                >
                  Hay más fechas con sesiones programadas: ver calendario del mes →
                </button>
              )}
            </div>
          )}

          {/* A. BOOK SCHEDULER VIEW (Tutorias General and Psycoeducational sessions) */}
            {isProgramSegment && (
            <div className="space-y-3">
              <div className="flex items-center justify-between pl-1.5 mt-2">
                <h3 className={`text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 ${segmentInfo.accentText}`}>
                  <SegmentIcon className="w-3.5 h-3.5" />
                  {segmentInfo.listTitle} ({targetDate})
                </h3>
                {scheduleCards.length > 0 && (
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full">
                    {scheduleCards.length} {scheduleCards.length === 1 ? 'disponible' : 'disponibles'}
                  </span>
                )}
              </div>

              {targetDate < getTodayDateStr() && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>La fecha seleccionada ({targetDate}) ya pasó. Las tutorías anteriores se encuentran archivadas y no admiten nuevas inscripciones.</span>
                </div>
              )}

              {availableSchedules.length === 0 ? (
                <div key={activeSegment} id="academic-visual-slots-grid" className={`p-8 sm:p-10 rounded-2xl border border-dashed text-center space-y-3 transition-colors animate-fade-in ${segmentInfo.emptyCard}`}>
                  <div className={`mx-auto w-12 h-12 rounded-2xl flex items-center justify-center ${segmentInfo.emptyIcon}`}>
                    <SegmentIcon className="h-6 w-6" />
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-200 font-bold">{segmentInfo.emptyTitle} el {targetDate}</p>
                  
                  {upcomingProgramDates.length > 0 ? (
                    <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                        Hay {activeSegment === 'comunidad' ? 'actividades programadas' : activeSegment === 'psicoeducativo' ? 'talleres programados' : 'tutorías programadas'} en las siguientes fechas. Selecciona una para inscribirte:
                      </p>
                      <div className="flex flex-wrap justify-center gap-2 pt-1">
                        {upcomingProgramDates.map(d => {
                          const dateObj = new Date(d + "T00:00:00");
                          const dayName = dateObj.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
                          const count = sessions.filter(
                            s => s.program === activeSegment && 
                                 s.date === d && 
                                 !s.isCompleted && 
                                 !isSessionPast(s) &&
                                 canStudentAccessSession(s, user.id, sessions)
                          ).length;
                          return (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setTargetDate(d)}
                              className="px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-sky-950/50 hover:bg-[#3a9ad9] hover:text-[#092c4c] text-[#092c4c] dark:text-sky-300 border border-blue-200 dark:border-sky-800 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                            >
                              <Calendar className="w-3.5 h-3.5" />
                              <span className="capitalize">{dayName}</span>
                              <span className="bg-[#092c4c] text-white dark:bg-[#3a9ad9] dark:text-slate-900 text-[9px] px-1.5 py-0.2 rounded-full font-extrabold">
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      {segmentInfo.emptyHint}
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" id="academic-visual-slots-grid">
                  {scheduleCards.map(card => {
                    if (card.length > 1) {
                      const first = card[0];
                      const groupTutor = first.tutorId ? allUsers.find(u => u.id === first.tutorId) : null;
                      const weekLimitReached = targetWeekActiveBookings.length >= MAX_WEEKLY_ACTIVE_BOOKINGS;
                      return (
                        <div
                          key={first.offerGroupId}
                          className="bg-white dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-800 hover:border-brand-celeste dark:hover:border-brand-celeste p-4 text-center transition-all flex flex-col justify-between space-y-2.5"
                        >
                          <div className="space-y-1">
                            <span className="text-[9px] font-extrabold uppercase tracking-wider text-brand-celeste block">
                              Sesión 1 a 1 · Elige un horario
                            </span>
                            <span className="text-[11px] text-[#092c4c] dark:text-sky-300 block font-bold leading-snug">
                              {first.title}
                            </span>
                            {first.subject && (
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-medium">
                                📚 {first.subject}
                              </span>
                            )}
                            {first.location && (
                              <span className="text-[9.5px] text-slate-400 dark:text-slate-500 block truncate font-medium">
                                📍 {first.location}
                              </span>
                            )}
                            {groupTutor && (
                              <div className="bg-indigo-50/70 dark:bg-indigo-950/40 px-2 py-1 rounded-md text-[10px] font-bold text-indigo-900 dark:text-indigo-200 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center gap-1 mt-1">
                                <GraduationCap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                                <span>Tutor: {groupTutor.name}</span>
                              </div>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            {card.map(option => {
                              const unavailable = isSessionPast(option) || !!option.isCompleted || isRegistrationWindowClosed(option.date, option.timeSlot) || weekLimitReached;
                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  disabled={unavailable}
                                  onClick={() => handleRegisterSlot(option)}
                                  title={unavailable ? 'Este horario ya no admite inscripciones.' : `Inscribirse a las ${option.timeSlot}`}
                                  className="px-2 py-2 rounded-lg border border-[#092c4c]/20 dark:border-sky-800 text-[10px] font-bold text-[#092c4c] dark:text-sky-300 hover:bg-[#092c4c] hover:text-white dark:hover:bg-brand-celeste dark:hover:text-[#092c4c] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#092c4c]"
                                >
                                  {option.timeSlot}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    }
                    const session = card[0];
                    const enrolledCount = session.studentIds.length;
                    const isRegistered = session.studentIds.includes(user.id);
                    const isFull = enrolledCount >= session.maxSpots;
                    const isPast = isSessionPast(session);
                    const isCompleted = !!session.isCompleted;
                    const isClosedDeadline = isRegistrationWindowClosed(session.date, session.timeSlot);
                    const tutorObj = session.tutorId ? allUsers.find(u => u.id === session.tutorId) : null;

                    return (
                      <div 
                        key={session.id} 
                        className={`bg-white dark:bg-slate-900 rounded-xl border p-4 text-center transition-all flex flex-col justify-between space-y-2.5 ${isRegistered ? 'border-brand-celeste ring-1 ring-brand-celeste/40 bg-blue-50/10 dark:bg-sky-950/20' : isPast || isCompleted ? 'border-slate-200 dark:border-slate-800 opacity-85' : 'border-slate-100 dark:border-slate-800 hover:border-brand-celeste dark:hover:border-brand-celeste'}`}
                      >
                        <div className="space-y-1">
                          <span className="text-xs font-extrabold text-slate-800 dark:text-white block">
                            {session.timeSlot}
                          </span>
                          <span className="text-[11px] text-[#092c4c] dark:text-sky-300 block font-bold mt-0.5 leading-snug">
                            {session.title}
                          </span>

                          {session.subject && (
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-medium">
                              📚 {session.subject}
                            </span>
                          )}

                          {session.location && (
                            <span className="text-[9.5px] text-slate-400 dark:text-slate-500 block truncate font-medium">
                              📍 {session.location}
                            </span>
                          )}

                          {tutorObj && (
                            <div className="bg-indigo-50/70 dark:bg-indigo-950/40 px-2 py-1 rounded-md text-[10px] font-bold text-indigo-900 dark:text-indigo-200 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center gap-1 mt-1">
                              <GraduationCap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                              <span>Tutor: {tutorObj.name}</span>
                            </div>
                          )}

                          <div className="flex items-center justify-center gap-1.5 mt-2 flex-wrap">
                            <span className="inline-block text-[9px] text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 font-semibold rounded px-2">
                              {enrolledCount}/{session.maxSpots} cupos
                            </span>
                            {(isPast || isCompleted) && (
                              <span className="inline-block text-[8px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 font-bold rounded px-1.5 border border-slate-200 dark:border-slate-700">
                                🔒 Archivada
                              </span>
                            )}
                            {!isPast && !isCompleted && isClosedDeadline && !isRegistered && (
                              <span className="inline-block text-[8px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 font-bold rounded px-1.5 border border-amber-200 dark:border-amber-800">
                                ⏱️ Inscripción cerrada
                              </span>
                            )}
                          </div>
                          {session.syllabus && (
                            <div className="mt-2 bg-indigo-50/70 dark:bg-indigo-950/40 p-1.5 rounded text-[9.5px] text-indigo-900 dark:text-indigo-200 border border-indigo-100 dark:border-indigo-900 text-left line-clamp-2" title={session.syllabus}>
                              <span className="font-bold">📋 Temario:</span> {session.syllabus}
                            </div>
                          )}
                        </div>

                        {isRegistered ? (
                          <div className="bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 rounded-lg text-[9px] font-bold py-1.5 flex items-center justify-center space-x-1 border border-emerald-100 dark:border-emerald-800">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>{isPast || isCompleted ? 'En Historial' : 'Reservado'}</span>
                          </div>
                        ) : (isPast || isCompleted) ? (
                          <div 
                            className="bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded-lg text-[9px] font-bold py-1.5 border border-slate-200 dark:border-slate-700 select-none cursor-not-allowed flex items-center justify-center space-x-1"
                            title="Esta tutoría ya finalizó y se encuentra archivada."
                          >
                            <span>Archivada / Finalizada</span>
                          </div>
                        ) : isFull ? (
                          <div className="bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-300 rounded-lg text-[9px] font-bold py-1.5 border border-red-100 dark:border-red-900 select-none">
                            Lleno
                          </div>
                        ) : isClosedDeadline ? (
                          <div 
                            className="bg-slate-100 dark:bg-slate-800 text-slate-400 rounded-lg text-[9px] font-bold py-1.5 border border-slate-200 dark:border-slate-700 select-none cursor-not-allowed"
                            title="La inscripción cerró porque la sesión ya comenzó."
                          >
                            Ya comenzó
                          </div>
                        ) : targetWeekActiveBookings.length >= MAX_WEEKLY_ACTIVE_BOOKINGS ? (
                          <div 
                            className="bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 rounded-lg text-[9px] font-bold py-1.5 border border-amber-200 dark:border-amber-800 select-none cursor-not-allowed text-center"
                            title={`Has alcanzado el límite institucional de ${MAX_WEEKLY_ACTIVE_BOOKINGS} reservas activas para esta semana. Si requieres apoyo adicional extraordinario, solicita una tutoría personalizada.`}
                          >
                            Límite Semanal (5/5)
                          </div>
                        ) : (
                          <button
                            onClick={() => handleRegisterSlot(session)}
                            className="w-full bg-[#092c4c] dark:bg-brand-celeste hover:bg-slate-900 dark:hover:bg-sky-400 text-white dark:text-[#092c4c] font-bold text-[10px] py-2 rounded-lg cursor-pointer transition-colors uppercase tracking-wide shadow-xs"
                          >
                            Inscribirse
                          </button>
                        )}

                        {/* Motivo visible cuando no se puede inscribir (antes solo estaba en el tooltip, que en el celular no se ve) */}
                        {!isRegistered && (() => {
                          const reason = (isPast || isCompleted)
                            ? 'Esta sesión ya terminó.'
                            : isFull
                            ? `No quedan cupos (${enrolledCount}/${session.maxSpots}).`
                            : isClosedDeadline
                            ? 'La inscripción cerró porque la sesión ya comenzó.'
                            : targetWeekActiveBookings.length >= MAX_WEEKLY_ACTIVE_BOOKINGS
                            ? `Ya tienes ${MAX_WEEKLY_ACTIVE_BOOKINGS} reservas activas esta semana. Cancela una en "Mis reservas" para inscribirte.`
                            : null;
                          return reason ? (
                            <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400 text-center">{reason}</p>
                          ) : null;
                        })()}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* B. MY RESERVED ACTIVE SESSIONS VIEW */}
          {activeSegment === 'my_bookings' && (
            <div id="alumno-my-bookings-container" className="space-y-3">
              <h3 className="text-xs font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-wider pl-1.5">
                Mis Tutorías y Talleres Reservados
              </h3>

              {myActiveBookings.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 p-8 sm:p-10 rounded-2xl border border-slate-100 dark:border-slate-800 text-center space-y-2 transition-colors">
                  <Clock className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                  <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">No tienes reservas activas</h4>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500">Usa el menú arriba para elegir el programa de interés e inscribirte.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {myActiveBookings.map(s => {
                    const tutorObj = s.tutorId ? allUsers.find(t => t.id === s.tutorId) : null;
                    return (
                      <div key={s.id} className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3 transition-colors">
                        <div className="flex justify-between items-start">
                          <div>
                            <span className="text-[11px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-wider block">
                              {programLabel(s.program)}
                            </span>
                            <h4 className="text-sm sm:text-base font-bold text-slate-800 dark:text-white leading-snug mt-0.5">{s.title}</h4>
                          </div>

                          <span className="bg-blue-50 dark:bg-sky-950/60 text-brand-navy dark:text-sky-300 rounded font-mono font-bold text-xs px-2 py-0.5 whitespace-nowrap">
                            {s.date}
                          </span>
                        </div>

                        <div className="text-xs text-slate-500 dark:text-slate-400 space-y-0.5 pt-1 border-t border-slate-50 dark:border-slate-800">
                          <p className="flex items-center space-x-1.5">
                            <Clock className="h-3.5 w-3.5 text-slate-400 inline mr-1" />
                            <span>Horario: {s.timeSlot}</span>
                          </p>
                          <p className="flex items-center space-x-1.5">
                            <MapPin className="h-3.5 w-3.5 text-slate-400 inline mr-1" />
                            <span>Ubicación: {s.location}</span>
                          </p>
                          {tutorObj && (
                            <div className="bg-indigo-50/70 dark:bg-indigo-950/40 p-2 rounded-lg border border-indigo-100/80 dark:border-indigo-900 space-y-0.5">
                              <p className="flex items-center space-x-1.5 text-indigo-900 dark:text-indigo-200 font-bold">
                                <UserCheck className="h-3.5 w-3.5 text-indigo-600 inline mr-1 shrink-0" />
                                <span>Tutor(a) asignado(a): {tutorObj.name}</span>
                              </p>
                              <p className="text-xs text-indigo-700 dark:text-indigo-400 font-medium pl-4">
                                🎓 {tutorObj.career || 'Tutor Par UFT'}
                              </p>
                            </div>
                          )}
                          {s.syllabus && (
                            <div className="bg-emerald-50/80 dark:bg-emerald-950/30 p-2.5 rounded-lg border border-emerald-200/80 dark:border-emerald-800 mt-1.5 space-y-1">
                              <span className="text-xs font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1 uppercase tracking-wider">
                                📋 Cronograma y Temas a Trabajar:
                              </span>
                              <p className="text-[11px] text-emerald-850 dark:text-emerald-200 font-normal whitespace-pre-line leading-relaxed pl-1">
                                {s.syllabus}
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="pt-2 flex justify-end">
                          <button
                            onClick={() => handleCancelBooking(s.id)}
                            className="bg-red-50 dark:bg-red-950/40 hover:bg-red-600 hover:text-white text-red-600 dark:text-red-400 text-[10px] px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer"
                          >
                            Cancelar Inscripción
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* C. STUDENT HISTORY / RECORD AND HOURS REGISTERED + SATISFACTION EVALUATION */}
          {activeSegment === 'history' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 dark:text-white">
                    Historial de Asistencia y Encuesta de Satisfacción
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Revisa tus asistencias y califica la calidad de las tutorías y talleres a los que asististe.
                  </p>
                </div>
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-full self-start sm:self-auto">
                  {myHistory.length} {myHistory.length === 1 ? 'registro' : 'registros'}
                </span>
              </div>

              {myHistory.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 p-8 sm:p-10 rounded-2xl border border-slate-100 dark:border-slate-800 text-center space-y-2 transition-colors">
                  <History className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                  <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">No hay inasistencias ni registros marcados</h4>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500">
                    Una vez que asistas a tus reservas, el tutor o docente marcará tu presente en el sistema y podrás evaluarlo.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {myHistory.map(s => {
                    const stStatus = s.attendance?.[user.id] || 'pendiente';
                    const feedback = s.ratings?.[user.id];
                    const isPresent = stStatus === 'presente';
                    const tutorObj = s.tutorId ? allUsers.find(u => u.id === s.tutorId) : null;

                    return (
                      <div key={s.id} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs hover:shadow-sm transition-all space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap mb-1">
                              <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase ${
                                isPresent 
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800' 
                                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-100 dark:border-amber-800'
                              }`}>
                                {isPresent ? '✓ Asistencia Confirmada' : 'Ausente / No Registrado'}
                              </span>
                              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                                {programLabel(s.program)}
                              </span>
                            </div>

                            <h4 className="text-sm font-bold text-[#092c4c] dark:text-white leading-snug">{s.title}</h4>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                              📅 {s.date} • ⏰ {s.timeSlot} • 📍 {s.location}
                            </p>
                            {tutorObj && (
                              <p className="text-[11px] text-[#1e40af] dark:text-sky-400 font-semibold mt-0.5 flex items-center gap-1">
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Tutor(a): {tutorObj.name}</span>
                              </p>
                            )}
                          </div>

                          {/* Satisfaction Badge / Rating Button */}
                          <div className="self-start sm:self-auto shrink-0">
                            {feedback ? (
                              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 rounded-xl p-2.5 text-right space-y-1">
                                <div className="flex items-center justify-end gap-1">
                                  {[1, 2, 3, 4, 5].map(starNum => (
                                    <Star
                                      key={starNum}
                                      className={`w-3.5 h-3.5 ${
                                        starNum <= Math.round(feedback.rating)
                                          ? 'text-amber-400 fill-amber-400'
                                          : 'text-slate-300 dark:text-slate-600'
                                      }`}
                                    />
                                  ))}
                                  <span className="text-xs font-bold text-amber-900 dark:text-amber-300 ml-1">
                                    {Number(feedback.rating).toFixed(1)}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEvaluationModal(s)}
                                  className="text-[10px] text-amber-700 dark:text-amber-400 hover:text-amber-900 underline font-bold cursor-pointer block"
                                >
                                  Modificar mi evaluación ({getSurveyConfig(s).questions.length} preguntas)
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenEvaluationModal(s)}
                                className="px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-xl shadow-xs hover:shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                              >
                                <Star className="w-3.5 h-3.5 fill-white" />
                                <span>Responder Encuesta ({getSurveyConfig(s).questions.length} preguntas)</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Cronograma / Temario Desplegable */}
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => toggleHistorySyllabus(s.id)}
                            className="w-full flex items-center justify-between px-3.5 py-2 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100/80 dark:hover:bg-slate-800 rounded-xl border border-slate-200/70 dark:border-slate-700 transition text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none"
                          >
                            <div className="flex items-center gap-2">
                              <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                              <span className="font-bold text-[#092c4c] dark:text-slate-200">Cronograma y Temario</span>
                              {s.syllabus && s.syllabus.trim().length > 0 ? (
                                <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                  Disponible
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400">
                                  Sin temario cargado
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                              <span>{expandedHistorySyllabusIds[s.id] ? 'Ocultar' : 'Ver temario'}</span>
                              {expandedHistorySyllabusIds[s.id] ? (
                                <ChevronUp className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </div>
                          </button>

                          {expandedHistorySyllabusIds[s.id] && (
                            <div className="mt-2 p-3.5 bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-150 dark:border-indigo-900 rounded-xl space-y-1.5 animate-fade-in text-xs">
                              <div className="flex items-center gap-1.5 text-indigo-950 dark:text-indigo-200 font-bold text-[11px]">
                                <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                                <span>Plan de Trabajo y Contenidos de la Clase:</span>
                              </div>
                              {s.syllabus && s.syllabus.trim().length > 0 ? (
                                <p className="text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed italic bg-white dark:bg-slate-900 p-3 rounded-lg border border-indigo-100 dark:border-indigo-950 text-[11px]">
                                  "{s.syllabus}"
                                </p>
                              ) : (
                                <p className="text-slate-500 dark:text-slate-400 italic bg-white/60 dark:bg-slate-900/60 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px]">
                                  El tutor no ingresó un temario o cronograma específico para esta sesión.
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* If feedback was provided, display student comment */}
                        {feedback && feedback.comment && (
                          <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-100 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                            <div className="flex items-center gap-1.5 text-slate-400 dark:text-slate-500 text-[10px] font-bold uppercase">
                              <MessageSquare className="w-3 h-3" />
                              <span>Tu comentario:</span>
                            </div>
                            <p className="italic text-slate-600 dark:text-slate-300 break-words whitespace-pre-wrap">
                              "{feedback.comment}"
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* D. STUDENT INCONVENIENTES & MESSAGES SECTOR */}
          {activeSegment === 'inconvenientes' && (
            <div className="space-y-4">
              <div id="alumno-inconvenientes-form-container" className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-100 dark:border-slate-800 shadow-xs space-y-4 transition-colors">
                <div className="flex items-center space-x-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <AlertCircle className="h-5 w-5 text-amber-500 shrink-0" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-800 dark:text-white">Avisar Inconveniente Horario o Clase Especial</h3>
                    <p className="text-[10px] text-slate-400 dark:text-slate-400">Si un bloque predeterminado de tutoría/taller presenta tope académico con tus ramos de pregrado, envía un aviso formal para planificar una sesión de apoyo flexible individual.</p>
                  </div>
                </div>

                {formFeedback && (
                  <div className={`p-3 rounded-xl text-xs font-semibold animate-fade-in flex items-center space-x-1.5 border ${
                    formFeedback.startsWith('No se pudo')
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-150 dark:border-emerald-800'
                  }`}>
                    {formFeedback.startsWith('No se pudo')
                      ? <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                      : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                    <span>{formFeedback}</span>
                  </div>
                )}

                <form onSubmit={async (e) => {
                  e.preventDefault();
                  if (!reqMessage.trim()) return;
                  const conflictSession = reqAreaBookings.find(s => s.id === reqConflictSessionId);
                  if (reqConflictSessionId && !conflictSession) {
                    setFormFeedback('No se pudo enviar: la reserva elegida no corresponde al área seleccionada.');
                    setTimeout(() => setFormFeedback(null), 5000);
                    return;
                  }
                  const conflictLabel = conflictSession
                    ? `${conflictSession.title} (${conflictSession.date}, ${conflictSession.timeSlot})`
                    : '';
                  if (!reqPreferredTime) {
                    setFormFeedback('No se pudo enviar: selecciona al menos un día y módulo en tus horarios propuestos.');
                    setTimeout(() => setFormFeedback(null), 5000);
                    return;
                  }
                  
                  const newReq: StudentRequest = {
                    id: 'req_' + Date.now(),
                    studentId: user.id,
                    studentName: user.name,
                    studentCareer: user.career || 'Estudiante',
                    program: reqProgram,
                    message: reqMessage,
                    preferredTime: reqPreferredTime,
                    ...(conflictSession ? {
                      conflictSessionId: conflictSession.id,
                      conflictSessionLabel: conflictLabel
                    } : {}),
                    status: 'pendiente',
                    createdAt: new Date().toISOString()
                  };

                  // Guardar en MongoDB Atlas antes de notificar
                  try {
                    const res = await fetch('/api/student-requests', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(newReq)
                    });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                  } catch (err) {
                    console.error('Error guardando solicitud:', err);
                    setFormFeedback('No se pudo enviar tu aviso al servidor. Intenta nuevamente.');
                    setTimeout(() => setFormFeedback(null), 5000);
                    return;
                  }

                  // 1. Notificar al Alumno confirmando la recepción
                  triggerNotification(
                    user.email,
                    user.name,
                    `Envío de Inconveniente: Solicitud de Clase Flexible`,
                    `Estimado/a ${user.name}, confirmamos la recepción de tu mensaje a coordinación. Tu aviso para el programa de ${reqProgram === 'tutorias' ? 'Tutorías Colectivas' : 'Talleres Psicoeducativos'} ha sido enviado para asignación de horario flexible. Te notificaremos por correo cuando se confirme.`
                  );

                  // 2. Notificar por correo a TODOS los Docentes Coordinadores registrados
                  const allDocentes = allUsers.filter(u => u && (u.role === 'docente' || (Array.isArray(u.roles) && u.roles.includes('docente'))) && u.email);
                  const progLabel = reqProgram === 'tutorias' ? 'Programa de Tutorías Académicas' : 'Programa de Apoyo Psicoeducativo';
                  const docenteSubject = `[Trayectoria UFT] Nueva Solicitud de Tope Horario / Inconveniente: ${user.name}`;

                  allDocentes.forEach((docente) => {
                    const docenteHtml = `
                      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; padding: 30px 15px; min-height: 100%;">
                        <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.06); border: 1px solid #e2e8f0;">
                          <tr>
                            <td style="background: #092c4c; padding: 30px 25px; text-align: center;">
                              <h1 style="margin: 0; color: #ffffff; font-size: 20px; font-weight: 800; letter-spacing: -0.5px;">Trayectoria <span style="color: #3a9ad9;">UFT.</span></h1>
                              <p style="margin: 4px 0 0 0; color: #94a3b8; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 2px;">Coordinación Docente</p>
                            </td>
                          </tr>
                          <tr>
                            <td style="padding: 35px 30px 20px 30px;">
                              <div style="text-align: center; margin-bottom: 25px;">
                                <span style="background-color: #fef3c7; color: #92400e; border: 1px solid #fde68a; font-weight: 700; font-size: 12px; padding: 6px 14px; border-radius: 9999px; display: inline-block; letter-spacing: 0.5px;">
                                  ⚠️ Nueva Solicitud de Flexibilidad / Tope Horario
                                </span>
                              </div>

                              <h2 style="color: #0f172a; font-size: 18px; font-weight: 700; margin: 0 0 12px 0;">
                                Estimados Docentes y Coordinadores,
                              </h2>
                              <p style="color: #475569; font-size: 14px; line-height: 1.6; margin: 0 0 25px 0;">
                                El estudiante <strong>${user.name}</strong> ha presentado un aviso formal por inconveniente / tope de horario y solicita la coordinación de un horario flexible individual.
                              </p>

                              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 25px;">
                                <h3 style="margin: 0 0 14px 0; color: #092c4c; font-size: 15px; font-weight: 700; border-bottom: 1px solid #cbd5e1; padding-bottom: 8px;">
                                  Ficha de la Solicitud
                                </h3>
                                <p style="margin: 6px 0; color: #475569; font-size: 13px;"><strong>Estudiante:</strong> ${user.name}</p>
                                <p style="margin: 6px 0; color: #475569; font-size: 13px;"><strong>RUT:</strong> ${user.rut}</p>
                                <p style="margin: 6px 0; color: #475569; font-size: 13px;"><strong>Carrera:</strong> ${user.career || 'Estudiante'}</p>
                                <p style="margin: 6px 0; color: #475569; font-size: 13px;"><strong>Correo Alumno:</strong> ${user.email}</p>
                                <p style="margin: 6px 0; color: #475569; font-size: 13px;"><strong>Programa Solicitado:</strong> ${progLabel}</p>
                                <p style="margin: 6px 0; color: #475569; font-size: 13px;"><strong>Disponibilidad Propuesta por Alumno:</strong> <span style="color: #0284c7; font-weight: 700;">${reqPreferredTime}</span></p>
                                ${conflictLabel ? `<p style="margin: 6px 0; color: #475569; font-size: 13px;"><strong>Reserva con inconveniente:</strong> <span style="color: #b45309; font-weight: 700;">${conflictLabel}</span> (se liberará su cupo al resolver)</p>` : ''}
                              </div>

                              <div style="background-color: #f1f5f9; border-left: 4px solid #3a9ad9; padding: 14px 16px; border-radius: 4px; margin-bottom: 25px;">
                                <p style="margin: 0 0 6px 0; color: #092c4c; font-size: 12px; font-weight: 700;">
                                  Mensaje / Motivo del Inconveniente:
                                </p>
                                <p style="margin: 0; color: #334155; font-size: 13px; line-height: 1.5; font-style: italic;">
                                  "${reqMessage}"
                                </p>
                              </div>

                              <p style="color: #64748b; font-size: 12px; line-height: 1.5; margin: 0;">
                                Puedes revisar y gestionar esta solicitud directamente desde tu panel docente en la pestaña <strong>Horarios Flexibles</strong> &gt; <strong>Bandeja de Inconvenientes</strong>.
                              </p>
                            </td>
                          </tr>
                          <tr>
                            <td style="background-color: #f8fafc; padding: 20px 30px; text-align: center; border-top: 1px solid #e2e8f0;">
                              <p style="margin: 0; color: #64748b; font-size: 11px;">Centro de Apoyo al Aprendizaje y Trayectoria Estudiantil • Universidad Finis Terrae</p>
                            </td>
                          </tr>
                        </table>
                      </div>
                    `;

                    const docentePlain = `Estimados Docentes y Coordinadores,\n\nEl estudiante ${user.name} (${user.rut}, ${user.career}) ha presentado una solicitud de tope horario para el ${progLabel}.\n\nDisponibilidad propuesta: ${reqPreferredTime}\n${conflictLabel ? `Reserva con inconveniente: ${conflictLabel} (se liberará su cupo al resolver)\n` : ''}Motivo: "${reqMessage}"\nCorreo estudiante: ${user.email}\n\nPueden gestionar esta solicitud desde el panel docente de Trayectoria UFT.`;

                    triggerNotification(
                      docente.email,
                      docente.name,
                      docenteSubject,
                      docentePlain,
                      docenteHtml
                    );
                  });

                  setReqMessage('');
                  setReqSlots({});
                  setReqConflictSessionId('');
                  setFormFeedback(`¡Aviso enviado exitosamente! Se ha notificado por correo a todos los docentes coordinadores (${allDocentes.length} docentes) para gestionar tu solicitud.`);
                  reloadData();
                  setTimeout(() => setFormFeedback(null), 5000);
                }} className="space-y-4">
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 mb-1 rounded">Área Académica a Notificar</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        aria-pressed={reqProgram === 'tutorias'}
                        onClick={() => selectReqProgram('tutorias')}
                        className={`cursor-pointer py-2 px-3 rounded-xl border text-xs font-bold text-center transition-colors ${reqProgram === 'tutorias' ? 'bg-[#092c4c] dark:bg-brand-celeste text-white dark:text-[#092c4c] border-[#092c4c] dark:border-brand-celeste' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
                      >
                        Programa de Tutorías UFT
                      </button>
                      <button
                        type="button"
                        aria-pressed={reqProgram === 'psicoeducativo'}
                        onClick={() => selectReqProgram('psicoeducativo')}
                        className={`cursor-pointer py-2 px-3 rounded-xl border text-xs font-bold text-center transition-colors ${reqProgram === 'psicoeducativo' ? 'bg-[#3a9ad9] text-[#092c4c] border-[#3a9ad9]' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
                      >
                        Apoyo / Taller Psicoeducativo
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {reqProgram === 'tutorias'
                        ? 'Tu aviso llegará a la coordinación de Tutorías, que te propondrá una tutoría en otro horario.'
                        : 'Tu aviso llegará al equipo Psicoeducativo (talleres, asesorías y actividades), que te propondrá otro horario.'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">¿En cuál de tus reservas tienes el inconveniente?</label>
                    {reqAreaBookings.length === 0 ? (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 p-3 rounded-xl border border-dashed border-slate-200 dark:border-slate-700">
                        No tienes reservas activas en esta área. Puedes enviar el aviso igualmente para pedir un horario.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {[{ id: '', title: 'No es por una reserva: solo necesito otro horario', date: '', timeSlot: '' }, ...reqAreaBookings].map(s => {
                          const isChosen = reqConflictSessionId === s.id;
                          return (
                            <button
                              key={s.id || 'none'}
                              type="button"
                              onClick={() => setReqConflictSessionId(s.id)}
                              aria-pressed={isChosen}
                              className={`w-full text-left p-2.5 rounded-xl border text-xs transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                                isChosen
                                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 text-slate-900 dark:text-amber-100'
                                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#3a9ad9]'
                              }`}
                            >
                              <span className="min-w-0">
                                <span className="font-bold block truncate">{s.title}</span>
                                {s.id ? (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">{s.date} • {s.timeSlot}</span>
                                ) : (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Úsalo si no puedes asistir a ningún horario publicado y quieres pedir uno nuevo.</span>
                                )}
                              </span>
                              {isChosen && <CheckCircle2 className="h-4 w-4 text-amber-600 shrink-0" />}
                            </button>
                          );
                        })}
                        {reqConflictSessionId && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                            Cuando coordinación resuelva tu aviso, dejarás de estar inscrito en esta reserva.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">Escribe tu Mensaje de Inconveniente</label>
                    <textarea
                      required
                      placeholder="Ej: Tengo tope con el horario de matemática los martes. Solicito realizar la tutoría en un horario alternativo individual debido a que asisto a laboratorio obligatorio."
                      value={reqMessage}
                      onChange={(e) => setReqMessage(e.target.value)}
                      className="w-full text-xs p-3 border border-slate-200 dark:border-slate-700 rounded-xl focus:border-[#3a9ad9] focus:outline-none h-20 resize-none font-medium bg-slate-50/50 dark:bg-slate-800 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">Tus Horarios Propuestos (Flexibilidad)</label>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">Elige un día y marca los módulos en que podrías asistir. Puedes marcar varios días.</p>

                    {/* 1. Día */}
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                      {REQUEST_DAYS.map(day => {
                        const count = (reqSlots[day] || []).length;
                        const isActive = reqActiveDay === day;
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => setReqActiveDay(day)}
                            className={`relative py-2 px-2 rounded-xl border text-xs font-bold text-center transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-[#092c4c] dark:bg-brand-celeste text-white dark:text-[#092c4c] border-[#092c4c] dark:border-brand-celeste'
                                : count > 0
                                ? 'bg-sky-50 dark:bg-sky-950/40 text-[#092c4c] dark:text-sky-200 border-[#3a9ad9]'
                                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                            }`}
                          >
                            {day}
                            {count > 0 && (
                              <span className="absolute -top-1.5 -right-1.5 bg-[#3a9ad9] text-white rounded-full w-4.5 h-4.5 min-w-[18px] text-[10px] font-extrabold flex items-center justify-center">
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* 2. Módulos del día elegido */}
                    <div className="mt-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/60">
                      <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 block mb-2">Módulos del {reqActiveDay}</span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {TIME_SLOTS.map(slot => {
                          const isChosen = (reqSlots[reqActiveDay] || []).includes(slot);
                          return (
                            <button
                              key={slot}
                              type="button"
                              onClick={() => toggleReqSlot(reqActiveDay, slot)}
                              aria-pressed={isChosen}
                              className={`py-2.5 px-2 rounded-lg border text-xs font-mono font-bold text-center transition-colors cursor-pointer ${
                                isChosen
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#3a9ad9]'
                              }`}
                            >
                              {isChosen ? '✓ ' : ''}{slot}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 3. Resumen de lo elegido */}
                    {reqSelectedDays.length === 0 ? (
                      <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300 font-semibold">Aún no has seleccionado ningún horario.</p>
                    ) : (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">Tu propuesta</span>
                          <button
                            type="button"
                            onClick={() => setReqSlots({})}
                            className="text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            Limpiar todo
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {reqSelectedDays.flatMap(day =>
                            TIME_SLOTS.filter(slot => reqSlots[day].includes(slot)).map(slot => (
                              <button
                                key={`${day}-${slot}`}
                                type="button"
                                onClick={() => toggleReqSlot(day, slot)}
                                title="Quitar este horario"
                                className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold cursor-pointer hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700"
                              >
                                {day} <span className="font-mono">{slot}</span> ✕
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="w-full bg-[#092c4c] dark:bg-brand-celeste hover:bg-slate-900 dark:hover:bg-sky-400 text-white dark:text-[#092c4c] font-bold text-xs py-2.5 rounded-xl cursor-pointer transition-colors flex items-center justify-center space-x-2 shadow-xs"
                  >
                    <Send className="h-4 w-4 text-[#3a9ad9] dark:text-[#092c4c]" />
                    <span>Enviar Notificación al Docente</span>
                  </button>
                </form>
              </div>

              {/* Request log / Registro de clases individualizadas */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-100 dark:border-slate-800 shadow-xs space-y-4 transition-colors">
                <h4 className="text-xs font-bold text-[#092c4c] dark:text-white uppercase tracking-wider">Tus Reportes de Coincidencias y Clases Programadas</h4>
                
                {myRequests.length === 0 ? (
                  <p className="text-center text-xs text-slate-400 dark:text-slate-500 py-6">No has enviado avisos sobre inconvenientes.</p>
                ) : (
                  <div className="space-y-3">
                    {myRequests.map(r => {
                      const linkedSession = r.assignedSessionId 
                        ? sessions.find(s => s.id === r.assignedSessionId) 
                        : null;

                      return (
                        <div key={r.id} className="border border-slate-100 dark:border-slate-800 rounded-xl p-4 bg-slate-50/20 dark:bg-slate-800/40 space-y-2">
                          <div className="flex justify-between items-start">
                            <span className={`px-2 py-0.5 rounded text-[8px] font-extrabold uppercase tracking-widest ${r.program === 'tutorias' ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-100 dark:border-indigo-900' : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-100 dark:border-amber-900'}`}>
                              {programLabel(r.program, 'short')}
                            </span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${r.status === 'resuelto' ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300' : 'bg-yellow-100 dark:bg-yellow-950/70 text-yellow-800 dark:text-yellow-300'}`}>
                              {r.status === 'resuelto' ? 'Clase Efectuada / Asignada' : 'Aviso Pendiente de Revisión'}
                            </span>
                          </div>

                          <p className="text-xs text-slate-700 dark:text-slate-200 italic font-medium">"{r.message}"</p>
                          <p className="text-[10px] text-slate-400 dark:text-slate-500 font-bold">Horario propuesto: <strong className="text-slate-600 dark:text-slate-300">{r.preferredTime}</strong></p>
                          {r.conflictSessionLabel && (
                            <p className="text-[10px] text-slate-400 dark:text-slate-500 font-bold">
                              Reserva con inconveniente: <strong className="text-slate-600 dark:text-slate-300">{r.conflictSessionLabel}</strong>
                              {r.status === 'resuelto' ? ' (cupo liberado)' : ' (se liberará al resolver)'}
                            </p>
                          )}

                          {r.status === 'resuelto' && linkedSession && (
                            <div className="mt-2.5 pt-2.5 border-t border-dashed border-emerald-200 dark:border-emerald-800 bg-emerald-50/25 dark:bg-emerald-950/30 p-3 rounded-lg border border-emerald-100 dark:border-emerald-800 space-y-1">
                              <span className="text-[9px] uppercase font-extrabold text-[#059669] dark:text-emerald-400 block">Registro Oficial Clase Efectuada / Coordinada:</span>
                              <h5 className="text-xs font-bold text-slate-800 dark:text-white">{linkedSession.title}</h5>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-4">
                                <span>Fecha: <strong className="text-slate-700 dark:text-slate-200">{linkedSession.date}</strong></span>
                                <span>Módulo: <strong className="text-slate-700 dark:text-slate-200">{linkedSession.timeSlot}</strong></span>
                                <span>Espacio: <strong className="text-slate-700 dark:text-slate-200">{linkedSession.location}</strong></span>
                              </div>
                              <span className="inline-block mt-1.5 text-[9px] bg-emerald-600 text-white font-bold px-2 py-0.5 rounded uppercase">
                                Registro de Clase Completo
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

        </div>
        
      </div>

        {/* Status Bar / Footer matching mockup */}
        <footer className="h-10 bg-[#061e34] dark:bg-slate-950 border-t border-white/10 flex items-center justify-between px-6 md:pl-8 md:pr-24 text-[10px] text-slate-300 dark:text-slate-400 font-bold uppercase tracking-wider mt-auto shrink-0 select-none transition-colors">
          <div>Portal del Estudiante | Trayectoria Estudiantil UFT</div>
          <div className="flex gap-4">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#10b981]"></span>
              UFT Conectado
            </span>
            <span className="hidden sm:inline">Notaría Instantánea Estudiantil</span>
            <span className="font-mono normal-case tracking-normal text-slate-400/80">v {__APP_VERSION__}</span>
          </div>
        </footer>
      </main>

      {/* Modal / Panel Flotante de Bandeja de Correo y Comunicados */}
      <NotificationModal
        isOpen={showNotifInbox}
        onClose={() => setShowNotifInbox(false)}
        userEmail={user.email}
        notifications={notifications}
        setNotifications={setNotifications}
        title="Bandeja de Mensajes y Comunicados"
        subtitle="Avisos oficiales y notificaciones del sistema institucional"
        senderLabel="Centro de Apoyo UFT"
      />

      {/* MODAL DE EVALUACIÓN DE SATISFACCIÓN (12 PREGUNTAS - RESPONSIVO & DARK MODE) */}
      {evaluatingSession && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/70 backdrop-blur-xs animate-fade-in overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full max-h-[94vh] sm:max-h-[90vh] flex flex-col overflow-hidden my-auto animate-scale-up">
            {/* Header del Modal */}
            <div className="bg-[#092c4c] text-white p-4 sm:p-5 relative shrink-0">
              <div className="flex items-center gap-3 pr-8">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-amber-400/20 text-amber-300 flex items-center justify-center font-bold shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold tracking-tight truncate">{surveyCfg.title}</h3>
                  <p className="text-[11px] sm:text-xs text-slate-300 truncate">{surveyCfg.subtitle} ({surveyCfg.questions.length} ítems{surveyCfg.kind !== 'habitos' ? ' + preguntas abiertas' : ''})</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEvaluatingSession(null);
                  setRatingSuccessMsg(null);
                }}
                className="absolute top-4 right-4 text-slate-300 hover:text-white bg-white/10 hover:bg-white/20 p-1.5 rounded-xl transition-all cursor-pointer"
                title="Cerrar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Formulario con Scroll Interno Suave */}
            <form onSubmit={handleSubmitRating} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3.5 scrollbar-thin">
                {/* Información de la sesión evaluada */}
                <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200/80 dark:border-slate-700">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="space-y-0.5 min-w-0">
                      <span className="text-[10px] uppercase font-bold text-slate-400 dark:text-slate-400 tracking-wider block">Sesión Evaluada:</span>
                      <h4 className="text-xs sm:text-sm font-bold text-[#092c4c] dark:text-white leading-snug break-words">{evaluatingSession.title}</h4>
                      <div className="flex flex-wrap gap-2 text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 font-medium pt-0.5">
                        <span>📅 {evaluatingSession.date}</span>
                        <span>•</span>
                        <span>⏰ {evaluatingSession.timeSlot}</span>
                      </div>
                    </div>

                    {/* Promedio Calculado en Tiempo Real */}
                    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-3 py-1.5 text-center sm:text-right shrink-0 self-start sm:self-auto">
                      <span className="text-[9px] font-bold text-amber-800 dark:text-amber-300 uppercase block">Promedio Calculado</span>
                      <div className="flex items-center justify-center sm:justify-end gap-1">
                        <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                        <span className="text-xs sm:text-sm font-black text-amber-900 dark:text-amber-200">
                          {answeredCount ? answeredAverage.toFixed(1) : '—'} / 5.0
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {ratingSuccessMsg ? (
                  <div className="p-6 sm:p-8 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl text-center space-y-2.5 animate-fade-in my-6">
                    <CheckCircle2 className="w-10 h-10 sm:w-12 sm:h-12 text-emerald-600 dark:text-emerald-400 mx-auto" />
                    <h4 className="text-sm sm:text-base font-bold text-emerald-900 dark:text-emerald-200">¡Evaluación Registrada con Éxito!</h4>
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{ratingSuccessMsg}</p>
                  </div>
                ) : (
                  <>
                    {/* Barra de Acciones Rápidas (Marcar todas con un clic) */}
                    <div className="bg-slate-100/80 dark:bg-slate-800/50 p-2.5 sm:p-3 rounded-2xl border border-slate-200/70 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#3a9ad9]" />
                        <span>Marcar todas con un clic:</span>
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {surveyCfg.scale.map((opt) => (
                          <button
                            key={opt.score}
                            type="button"
                            onClick={() => handleSetAllAnswers(opt.score)}
                            className="px-2 py-1 bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg text-[10px] font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer shadow-2xs"
                            title={`Marcar "${opt.label}" a todas las preguntas`}
                          >
                            {opt.score}. {opt.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Acordeón / Cuadro de Instrucciones */}
                    <div className="bg-sky-50/70 dark:bg-sky-950/30 rounded-2xl border border-sky-200/80 dark:border-sky-900/60 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-bold text-sky-950 dark:text-sky-200 flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-[#3a9ad9]" />
                          <span>Escala Oficial (Likert 1 a 5):</span>
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowSurveyInstructions(prev => !prev)}
                          className="text-[10px] text-[#3a9ad9] hover:underline font-bold cursor-pointer"
                        >
                          {showSurveyInstructions ? 'Ocultar guía' : 'Ver guía detallada'}
                        </button>
                      </div>
                      
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {surveyCfg.instructions}
                      </p>

                      {showSurveyInstructions && (
                        <div className="grid grid-cols-1 sm:grid-cols-5 gap-1.5 pt-1 animate-fade-in">
                          {surveyCfg.scale.map((opt) => (
                            <div key={opt.score} className="bg-white dark:bg-slate-800 px-2 py-1.5 rounded-lg border border-sky-100 dark:border-sky-950 text-[10px] shadow-2xs">
                              <p className="font-extrabold text-[#092c4c] dark:text-sky-300">{opt.label}</p>
                              <p className="text-slate-500 dark:text-slate-400 text-[9px] leading-tight mt-0.5">{opt.description}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Listado responsivo de preguntas */}
                    <div className="space-y-3">
                      {surveyCfg.questions.map((q) => {
                        const currentVal = surveyAnswers[q.id];
                        const currentOption = surveyCfg.scale.find(o => o.score === currentVal);

                        return (
                          <div
                            key={q.id}
                            id={`survey-item-${q.id}`}
                            className="bg-slate-50/90 dark:bg-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3 sm:p-4 space-y-2.5 transition-all"
                          >
                            <div className="space-y-1">
                              <span className="inline-block text-[9.5px] font-extrabold uppercase px-2 py-0.5 bg-blue-100 dark:bg-sky-950/70 text-[#092c4c] dark:text-sky-300 rounded-md">
                                Ítem {q.id} • {q.title}
                              </span>
                              <p className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 leading-snug">
                                {q.question}
                              </p>
                            </div>

                            {/* 5 Botones de selección adaptables a móviles y escritorio */}
                            <div className="grid grid-cols-5 gap-1 sm:gap-1.5 pt-0.5">
                              {surveyCfg.scale.map((opt) => {
                                const isSelected = currentVal === opt.score;
                                return (
                                  <button
                                    key={opt.score}
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => handleSetAnswer(q.id, opt.score)}
                                    className={`py-2 px-1 rounded-xl text-xs font-bold transition-all text-center cursor-pointer border flex flex-col items-center justify-center gap-0.5 ${
                                      isSelected
                                        ? 'bg-[#092c4c] dark:bg-[#3a9ad9] text-white dark:text-slate-900 border-[#092c4c] dark:border-[#3a9ad9] shadow-xs scale-[1.02]'
                                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#3a9ad9] dark:hover:border-[#3a9ad9]'
                                    }`}
                                  >
                                    <span className="font-extrabold text-xs sm:text-[13px]">{opt.score}</span>
                                    <span className="text-[9px] sm:text-[10px] font-medium hidden xs:inline sm:inline truncate max-w-full">
                                      {opt.shortLabel}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            {/* Detalle explicativo de la opción seleccionada */}
                            <div className="text-[10.5px] sm:text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/60 px-2.5 py-1 rounded-lg border border-slate-100 dark:border-slate-800 flex items-center gap-1.5 flex-wrap">
                              {currentOption ? (
                                <>
                                  <span className="font-semibold text-slate-500 dark:text-slate-400">Seleccionado:</span>
                                  <span className="font-extrabold text-[#092c4c] dark:text-sky-300">
                                    {currentOption?.label}
                                  </span>
                                  <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">•</span>
                                  <span className="italic text-slate-600 dark:text-slate-300">
                                    "{currentOption?.description}"
                                  </span>
                                </>
                              ) : (
                                <span className="font-semibold text-amber-700 dark:text-amber-300">Sin responder</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Preguntas abiertas de la encuesta de talleres */}
                    {surveyCfg.kind !== 'habitos' && (
                      <div className="space-y-3 pt-1">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Después {surveyCfg.kind === 'tutoria' ? 'de la tutoría' : 'del taller'}, ¿consideras que necesitas algún apoyo adicional?
                          </label>
                          <select
                            required
                            value={workshopExtra.additionalSupport}
                            onChange={(e) => setWorkshopExtra(prev => ({ ...prev, additionalSupport: e.target.value }))}
                            className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:border-[#3a9ad9] outline-none"
                          >
                            <option value="" disabled>Selecciona una opción</option>
                            {surveyCfg.supportOptions.map(o => <option key={o} value={o}>{o}</option>)}
                          </select>
                        </div>
                        {surveyCfg.openQuestions.map(q => (
                          <div key={q.key} className="space-y-1.5">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">{q.label}</label>
                            <textarea
                              rows={2}
                              required={q.key === 'mostUseful'}
                              value={workshopExtra[q.key]}
                              onChange={(e) => setWorkshopExtra(prev => ({ ...prev, [q.key]: e.target.value }))}
                              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:border-[#3a9ad9] focus:ring-2 focus:ring-[#3a9ad9]/20 outline-none transition-all"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Comentarios y Sugerencias */}
                    <div className="space-y-1.5 pt-1">
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                        {surveyCfg.commentLabel}
                      </label>
                      <textarea
                        rows={2}
                        value={ratingComment}
                        onChange={(e) => setRatingComment(e.target.value)}
                        placeholder="Escribe tus observaciones o temas que te gustaría reforzar..."
                        className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-3 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:border-[#3a9ad9] focus:ring-2 focus:ring-[#3a9ad9]/20 outline-none transition-all placeholder:text-slate-400"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Footer Fijo con Botones de Acción */}
              {!ratingSuccessMsg && surveyError && answeredCount < surveyCfg.questions.length && (
                <p role="alert" className="px-3.5 sm:px-5 py-2 text-xs font-bold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 shrink-0">
                  ⚠️ {surveyError}
                </p>
              )}

              {!ratingSuccessMsg && (
                <div className="flex items-center justify-between gap-2.5 p-3.5 sm:p-5 bg-slate-50 dark:bg-slate-950/80 border-t border-slate-200 dark:border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEvaluatingSession(null)}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingRating}
                    className="px-5 py-2.5 rounded-xl bg-[#092c4c] dark:bg-[#3a9ad9] hover:bg-[#153a5c] dark:hover:bg-sky-400 text-white dark:text-slate-900 text-xs font-bold transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    <span>{isSubmittingRating ? 'Guardando...' : `Enviar Evaluación (${surveyCfg.questions.length} Ítems)`}</span>
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Barra de Navegación Inferior para Celulares / Mobile Responsive */}
      <nav 
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-[#092c4c] dark:bg-slate-900 border-t border-[#153a5c] dark:border-slate-800 px-2 py-1.5 shadow-2xl flex items-center justify-around transform-gpu select-none"
        style={{ paddingBottom: 'max(0.6rem, env(safe-area-inset-bottom))' }}
      >
        {/* 1. Tutorías */}
        <button
          type="button"
          onClick={() => {
            setActiveSegment('tutorias');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            const mainElem = document.getElementById('student-main-panel-workspace');
            if (mainElem) mainElem.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center py-1 px-2 rounded-xl transition-all cursor-pointer flex-1 ${
            activeSegment === 'tutorias'
              ? 'text-brand-celeste font-bold'
              : 'text-slate-400 hover:text-white font-medium'
          }`}
        >
          <Award className={`w-4 h-4 mb-0.5 ${activeSegment === 'tutorias' ? 'text-brand-celeste' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-tight">Tutorías</span>
        </button>

        {/* 2. Talleres */}
        <button
          type="button"
          onClick={() => {
            setActiveSegment('psicoeducativo');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            const mainElem = document.getElementById('student-main-panel-workspace');
            if (mainElem) mainElem.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center py-1 px-2 rounded-xl transition-all cursor-pointer flex-1 ${
            activeSegment === 'psicoeducativo'
              ? 'text-brand-celeste font-bold'
              : 'text-slate-400 hover:text-white font-medium'
          }`}
        >
          <BookOpen className={`w-4 h-4 mb-0.5 ${activeSegment === 'psicoeducativo' ? 'text-brand-celeste' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-tight">Talleres</span>
        </button>

        {/* 2b. Comunidad */}
        <button
          type="button"
          onClick={() => {
            setActiveSegment('comunidad');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            const mainElem = document.getElementById('student-main-panel-workspace');
            if (mainElem) mainElem.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center py-1 px-2 rounded-xl transition-all cursor-pointer flex-1 ${
            activeSegment === 'comunidad'
              ? 'text-brand-celeste font-bold'
              : 'text-slate-400 hover:text-white font-medium'
          }`}
        >
          <HeartHandshake className={`w-4 h-4 mb-0.5 ${activeSegment === 'comunidad' ? 'text-brand-celeste' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-tight">Comunidad</span>
        </button>

        {/* 4. Mis Reservas */}
        <button
          type="button"
          onClick={() => {
            setActiveSegment('my_bookings');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            const mainElem = document.getElementById('student-main-panel-workspace');
            if (mainElem) mainElem.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center py-1 px-2 rounded-xl transition-all cursor-pointer flex-1 relative ${
            activeSegment === 'my_bookings'
              ? 'text-brand-celeste font-bold'
              : 'text-slate-400 hover:text-white font-medium'
          }`}
        >
          <div className="relative">
            <Grid className={`w-4 h-4 mb-0.5 ${activeSegment === 'my_bookings' ? 'text-brand-celeste' : 'text-slate-400'}`} />
            {myActiveBookings.length > 0 && (
              <span className="absolute -top-1 -right-2 bg-amber-500 text-white rounded-full w-3.5 h-3.5 text-[8px] font-bold flex items-center justify-center">
                {myActiveBookings.length}
              </span>
            )}
          </div>
          <span className="text-[10px] leading-tight">Reservas</span>
        </button>

        {/* 5. Historial */}
        <button
          type="button"
          onClick={() => {
            setActiveSegment('history');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            const mainElem = document.getElementById('student-main-panel-workspace');
            if (mainElem) mainElem.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center py-1 px-2 rounded-xl transition-all cursor-pointer flex-1 ${
            activeSegment === 'history'
              ? 'text-brand-celeste font-bold'
              : 'text-slate-400 hover:text-white font-medium'
          }`}
        >
          <History className={`w-4 h-4 mb-0.5 ${activeSegment === 'history' ? 'text-brand-celeste' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-tight">Historial</span>
        </button>
              {/* Inconvenientes (avisar un tope de horario) */}
        <button
          type="button"
          onClick={() => {
            setActiveSegment('inconvenientes');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            const mainElem = document.getElementById('student-main-panel-workspace');
            if (mainElem) mainElem.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`flex flex-col items-center justify-center py-1 px-2 rounded-xl transition-all cursor-pointer flex-1 ${
            activeSegment === 'inconvenientes'
              ? 'text-brand-celeste font-bold'
              : 'text-slate-400 hover:text-white font-medium'
          }`}
          title="Inconvenientes: avisar un tope de horario"
        >
          <AlertCircle className={`w-4 h-4 mb-0.5 ${activeSegment === 'inconvenientes' ? 'text-brand-celeste' : 'text-amber-300'}`} />
          <span className="text-[10px] leading-tight">Avisos</span>
        </button>
      </nav>

      {/* Modal de Escáner QR con Cámara para Celular */}
      {isQRScannerOpen && (
        <Suspense fallback={null}>
          <MobileQRScannerModal
            isOpen={isQRScannerOpen}
            onClose={() => setIsQRScannerOpen(false)}
            currentUser={user}
            onAttendanceRegistered={() => {
              reloadData();
            }}
          />
        </Suspense>
      )}

      {/* Modal de Tutorial Interactivo Guiado */}
      <AlumnoTutorialModal
        isOpen={isTutorialOpen}
        onClose={handleCloseTutorial}
        userName={user.name}
        onNavigateTab={(tab) => {
          setActiveSegment(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          const mainElem = document.getElementById('student-main-panel-workspace');
          if (mainElem) mainElem.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
      <ChangePasswordModal isOpen={showChangePassword} onClose={() => setShowChangePassword(false)} />
      <MfaSetupModal isOpen={showMfa} onClose={() => setShowMfa(false)} />
    </div>
  );
}
