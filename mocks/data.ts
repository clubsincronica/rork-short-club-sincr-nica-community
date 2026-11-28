import {
  User,
  Service,
  Lodging,
  FoodProvider,
  ServiceCategory,
  CalendarEvent,
} from '@/types/user';
import { CLUB_NAME, CLUB_OWNER_EMAIL, CLUB_PROVIDER_ID } from '@/constants/club';

// ---------------------------------------------------------------------------
// Datos de ejemplo retirados (temporada 26/27)
//
// Los perfiles demo (Luna Moonwhisper, River Sage, Aurora Lightbringer) se
// eliminaron junto con sus anuncios y su actividad. El catálogo real de
// servicios, alojamientos y gastronomía se carga desde el backend.
//
// Estos arrays quedan vacíos para no romper los imports existentes.
// ---------------------------------------------------------------------------
export const mockUsers: User[] = [];
export const mockServices: Service[] = [];
export const mockLodging: Lodging[] = [];
export const mockFoodProviders: FoodProvider[] = [];
export const allMockUsers: User[] = [];

// ---------------------------------------------------------------------------
// Encuentros de temporada — Verano 26/27 · microCósmos (Mar del Plata)
//
// Pertenecen al Club Sincrónica (matias.cazeaux@gmail.com) y se pueden editar
// desde el calendario. Las fechas se generan siempre como próximas
// ocurrencias desde hoy (nunca en el pasado).
// ---------------------------------------------------------------------------
export const clubProvider: User = {
  id: CLUB_PROVIDER_ID,
  name: CLUB_NAME,
  email: CLUB_OWNER_EMAIL,
  bio: 'Club Sincrónica · Mar del Plata',
  location: 'Mar del Plata, Argentina',
  coordinates: { latitude: -38.02, longitude: -57.53 },
  specialties: ['microCósmos', 'Meditación', 'Yoga'],
  isServiceProvider: true,
  rating: 5,
  reviewCount: 0,
  joinedDate: '2026-11-01',
  verified: true,
};

const DAY_MS = 24 * 60 * 60 * 1000;

const FRIDAY = 5;
const SUNDAY = 0;
const WEDNESDAY = 3;

function isoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime() + days * DAY_MS);
  next.setHours(12, 0, 0, 0);
  return next;
}

/** Próxima fecha (a partir de mañana) que caiga en `weekday` (0=dom · 6=sáb). */
function nextWeekday(weekday: number): Date {
  let cursor = addDays(new Date(), 1);
  while (cursor.getDay() !== weekday) {
    cursor = addDays(cursor, 1);
  }
  return cursor;
}

// La temporada arranca un viernes; los domingos y miércoles cuelgan de esa misma
// semana para que el orden del calendario tenga sentido (vie → dom → mié).
const seasonAnchor = nextWeekday(FRIDAY);
const fridays = Array.from({ length: 6 }, (_, i) => addDays(seasonAnchor, i * 7));
const sundays = fridays.map((friday) => addDays(friday, 2));
const wednesdays = fridays.slice(0, 5).map((friday) => addDays(friday, 5));

const SEASON_LOCATION = 'Casa Sincrónica · Mar del Plata';

interface SeasonEventInput {
  id: string;
  title: string;
  description: string;
  category: ServiceCategory;
  date: Date;
  startTime: string;
  endTime: string;
  price: number;
  maxParticipants: number;
  currentParticipants: number;
  image?: string;
  tags: string[];
}

function seasonEvent(input: SeasonEventInput): CalendarEvent {
  return {
    id: input.id,
    providerId: CLUB_PROVIDER_ID,
    provider: clubProvider,
    title: input.title,
    description: input.description,
    category: input.category,
    startTime: input.startTime,
    endTime: input.endTime,
    date: isoDate(input.date),
    location: SEASON_LOCATION,
    isOnline: false,
    maxParticipants: input.maxParticipants,
    currentParticipants: input.currentParticipants,
    price: input.price,
    image: input.image,
    tags: input.tags,
    status: 'upcoming',
  };
}

export const seasonCalendarEvents: CalendarEvent[] = [
  // Viernes 21 h · microCósmos (evento premium, 10 auriculares)
  ...fridays.map((date, index) =>
    seasonEvent({
      id: `microcosmos-${index + 1}`,
      title: 'microCósmos · travesía sonora',
      description:
        'Navegación de la consciencia en 10 auriculares. Una luna del calendario, una travesía: te guiamos al oído por un paisaje sonoro en vivo, sin altavoces, sin pantallas.',
      category: 'meditation',
      date,
      startTime: '21:00',
      endTime: '22:30',
      price: 40000,
      maxParticipants: 10,
      currentParticipants: index === 0 ? 2 : index === 1 ? 4 : 1,
      image: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=400&h=300&fit=crop',
      tags: ['microCósmos', 'silent', '10 auriculares', 'travesía'],
    })
  ),

  // Domingos 7:30 h · Meditación del amanecer (puerta de entrada)
  ...sundays.map((date, index) =>
    seasonEvent({
      id: `amanecer-${index + 1}`,
      title: 'Meditación del amanecer',
      description:
        'Salimos al amanecer con auriculares y una guía suave. La forma más simple de entrar al microCósmos: respiración, silencio y el mar de fondo.',
      category: 'meditation',
      date,
      startTime: '07:30',
      endTime: '08:30',
      price: 12000,
      maxParticipants: 10,
      currentParticipants: index === 0 ? 3 : index === 1 ? 5 : 2,
      image: 'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=400&h=300&fit=crop',
      tags: ['amanecer', 'meditación', 'auriculares'],
    })
  ),

  // Miércoles 19 h · Yoga del Kin
  ...wednesdays.map((date, index) =>
    seasonEvent({
      id: `yoga-kin-${index + 1}`,
      title: 'Yoga del Kin',
      description:
        'Práctica suave guiada por el kin del día: la energía del calendario maya aplicada al cuerpo. Ideal si venís del trabajo y querés aterrizar.',
      category: 'yoga',
      date,
      startTime: '19:00',
      endTime: '20:15',
      price: 20000,
      maxParticipants: 12,
      currentParticipants: index === 0 ? 4 : index === 1 ? 7 : 3,
      image: 'https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?w=400&h=300&fit=crop',
      tags: ['yoga', 'kin', 'calendario maya'],
    })
  ),
];
