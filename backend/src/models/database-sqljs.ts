
import initSqlJs, { Database } from 'sql.js';
import fs from 'fs';
import path from 'path';
import { CLUB_SUPERUSER_EMAILS } from '../config/club-admin';
import { publicImageUrl, imageEndpointPath, isDataUriImage } from '../services/image-url';
import { ensureServicesSchema, ensureEventsSchema } from '../db/schema-migrations';
import { expandRecurrenceDates, normalizeDaysOfWeek } from '../utils/recurrence';

// Helper function to convert row array to object (used by SQL.js)
function rowToObject(columns: string[], values: any[]): any {
  const obj: any = {};
  columns.forEach((col, i) => {
    obj[col] = values[i];
  });
  return obj;
}

// Use Postgres client if DATABASE_URL is provided
const usePostgres = !!process.env.DATABASE_URL;

const dbPath = process.env.DATABASE_PATH || path.join(__dirname, '../../clubsincronica.db');

let db: Database;
let SQL: any;

// If Postgres is enabled, use the Postgres client
let pgClient: any = null;
if (usePostgres) {
  // Lazy require to avoid dev-time issues when pg isn't used
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  pgClient = require('../db/postgres-client');
}

function locateSqlJsFile(file: string): string {
  return path.join(__dirname, '../../node_modules/sql.js/dist', file);
}

function saveDatabase() {
  if (!db) return;
  const data = db.export();
  fs.writeFileSync(dbPath, data);
}

// Initialize the database (either sql.js or Postgres)
export async function initializeDatabase() {
  try {
    if (usePostgres) {
      // Ensure Postgres connection works and create schema if needed
      console.log('Using Postgres database (DATABASE_URL detected)');
      // Create tables if they don't exist
      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT,
          name TEXT NOT NULL,
          avatar TEXT,
          bio TEXT,
          location TEXT,
          latitude DOUBLE PRECISION,
          longitude DOUBLE PRECISION,
          phone TEXT,
          website TEXT,
          interests TEXT,
          services TEXT,
          is_host INTEGER DEFAULT 0,
          role TEXT DEFAULT 'user',
          mp_access_token TEXT,
          mp_refresh_token TEXT,
          mp_token_expires_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      // Migration: Add role column if it doesn't exist
      try {
        await pgClient.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'user'`);
      } catch (e) {
        // Ignore error if column exists
        console.log('Role column check passed');
      }

      // Migration: Add MercadoPago OAuth token columns
      try {
        await pgClient.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS mp_access_token TEXT`);
        await pgClient.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS mp_refresh_token TEXT`);
        await pgClient.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS mp_token_expires_at TIMESTAMP`);
      } catch (e) {
        console.log('MP token columns check passed');
      }

      // Migration: `status` faltante en tablas creadas antes de que existiera la
      // columna. Los queries de services/lodging filtran por status y en Postgres
      // prod fallaban con: "column s.status does not exist" (HTTP 500 en la tab).
      // La columna solo existe si la tabla se creó después; por eso el ALTER.
      try {
        await pgClient.query(`ALTER TABLE services ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active'`);
        await pgClient.query(`ALTER TABLE lodging ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active'`);
        console.log('services/lodging status columns ensured');
      } catch (e) {
        console.log('services/lodging status columns check passed');
      }

      // Migration: columnas que el script `migrate-add-roles.ts` no crea.
      // Si la tabla se creó con ese script, `CREATE TABLE IF NOT EXISTS` no
      // las agrega y los INSERT fallan con "column ... does not exist".
      try {
        await pgClient.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS metadata TEXT`);
        await pgClient.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'ARS'`);
        console.log('transactions columns ensured');
      } catch (e) {
        console.log('transactions columns check passed');
      }

      // Migration: link de checkout de MercadoPago de la reserva.
      // Se guarda cuando el proveedor aprueba y generamos la preferencia,
      // para no crear preferencias duplicadas si se pide de nuevo.
      try {
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS checkout_url TEXT`);
        console.log('reservations.checkout_url ensured');
      } catch (e) {
        console.log('reservations.checkout_url check passed');
      }

      // Las cuentas del club se elevan a superuser para que la tab Admin
      // (stats, usuarios, % de ganancia) pueda usarse. Idempotente.
      try {
        const promoted = await pgClient.query(
          `UPDATE users SET role = 'superuser', updated_at = NOW()
           WHERE email = ANY($1) AND role IS DISTINCT FROM 'superuser'
           RETURNING email`,
          [CLUB_SUPERUSER_EMAILS]
        );
        if (promoted.rows?.length) {
          console.log(
            `Elevated to superuser: ${promoted.rows.map((r: any) => r.email).join(', ')}`
          );
        }
      } catch (e) {
        console.log('superuser promotion check passed');
      }

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS conversations (
          id SERIAL PRIMARY KEY,
          participant1_id INTEGER NOT NULL,
          participant2_id INTEGER NOT NULL,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS messages (
          id SERIAL PRIMARY KEY,
          conversation_id INTEGER NOT NULL,
          sender_id INTEGER NOT NULL,
          receiver_id INTEGER NOT NULL,
          text TEXT NOT NULL,
          read INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT NOW()
        )
      `);

      // Normalize legacy schemas where messages.read was created as BOOLEAN.
      // Conversation listing and unread counters expect numeric 0/1 values.
      try {
        const readColumnInfo = await pgClient.query(
          `SELECT data_type
           FROM information_schema.columns
           WHERE table_name = 'messages' AND column_name = 'read'
           LIMIT 1`
        );
        const readDataType = readColumnInfo?.[0]?.data_type;
        if (readDataType === 'boolean') {
          await pgClient.query(`
            ALTER TABLE messages
            ALTER COLUMN read TYPE INTEGER
            USING CASE WHEN read THEN 1 ELSE 0 END
          `);
          await pgClient.query(`ALTER TABLE messages ALTER COLUMN read SET DEFAULT 0`);
          console.log('Migrated messages.read from BOOLEAN to INTEGER for compatibility');
        }
      } catch (readColumnError) {
        console.warn('Could not verify/normalize messages.read column type:', readColumnError);
      }

      // Create indexes for better query performance
      await pgClient.query(`
        CREATE INDEX IF NOT EXISTS idx_messages_conversation 
        ON messages(conversation_id, created_at DESC)
      `);

      await pgClient.query(`
        CREATE INDEX IF NOT EXISTS idx_messages_receiver_unread 
        ON messages(receiver_id, read)
      `);

      await pgClient.query(`
        CREATE INDEX IF NOT EXISTS idx_conversations_participants 
        ON conversations(participant1_id, participant2_id)
      `);

      await pgClient.query(`
        CREATE INDEX IF NOT EXISTS idx_conversations_participant1 
        ON conversations(participant1_id)
      `);

      await pgClient.query(`
        CREATE INDEX IF NOT EXISTS idx_conversations_participant2 
        ON conversations(participant2_id)
      `);

      await pgClient.query(`
        CREATE INDEX IF NOT EXISTS idx_users_location 
        ON users(latitude, longitude) WHERE latitude IS NOT NULL AND longitude IS NOT NULL
      `);

      console.log('Postgres database initialized with indexes');

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS events (
          id SERIAL PRIMARY KEY,
          provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          description TEXT,
          category TEXT,
          start_time TEXT,
          end_time TEXT,
          date TEXT,
          location TEXT,
          is_online BOOLEAN DEFAULT false,
          max_participants INTEGER DEFAULT 0,
          current_participants INTEGER DEFAULT 0,
          price DECIMAL(10,2) DEFAULT 0,
          image TEXT,
          tags TEXT,
          status TEXT DEFAULT 'upcoming',
          latitude DECIMAL(10,7),
          longitude DECIMAL(10,7),
          meeting_point TEXT,
          include_location_in_email BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      // Migration: punto de encuentro + Google Maps (ver
      // `migrate-add-meeting-point.ts`). `CREATE TABLE IF NOT EXISTS` no
      // agrega columnas a una tabla ya existente.
      try {
        await pgClient.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS latitude DECIMAL(10,7)`);
        await pgClient.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS longitude DECIMAL(10,7)`);
        await pgClient.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS meeting_point TEXT`);
        await pgClient.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS include_location_in_email BOOLEAN DEFAULT true`);
        console.log('events: meeting point columns ensured');
      } catch (e) {
        console.log('events: meeting point columns check passed');
      }

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS products (
          id SERIAL PRIMARY KEY,
          provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          description TEXT,
          category TEXT,
          price DECIMAL(10,2) NOT NULL,
          images TEXT,
          tags TEXT,
          specifications TEXT,
          features TEXT,
          in_stock BOOLEAN DEFAULT true,
          stock_count INTEGER DEFAULT 0,
          shipping_info TEXT,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS services (
          id SERIAL PRIMARY KEY,
          provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          description TEXT,
          category TEXT,
          price DECIMAL(10,2) DEFAULT 0,
          duration INTEGER DEFAULT 0,
          location TEXT,
          is_online BOOLEAN DEFAULT false,
          rating DECIMAL(3,2) DEFAULT 0,
          review_count INTEGER DEFAULT 0,
          images TEXT,
          tags TEXT,
          status TEXT DEFAULT 'active',
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      // `CREATE TABLE IF NOT EXISTS` no agrega columnas a una tabla existente:
      // la de prod quedó con el esquema viejo y `createService` insertaba
      // `rating`/`review_count` -> 500 al crear un servicio. La migración es
      // idempotente, así que se puede llamar en cada arranque.
      await ensureServicesSchema((message) => console.log(message));

      // Recurrencia de eventos (2026-12-04): `is_recurring`,
      // `recurring_start_date`, `recurring_end_date`, `days_of_week` y
      // `parent_event_id`. Antes el front mandaba esos campos y la tabla no
      // los tenía -> se perdían en silencio.
      await ensureEventsSchema((message) => console.log(message));

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS lodging (
          id SERIAL PRIMARY KEY,
          host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          description TEXT,
          type TEXT,
          price_per_night DECIMAL(10,2) DEFAULT 0,
          location TEXT,
          max_guests INTEGER DEFAULT 1,
          rating DECIMAL(3,2) DEFAULT 0,
          review_count INTEGER DEFAULT 0,
          amenities TEXT,
          images TEXT,
          available_dates TEXT,
          status TEXT DEFAULT 'active',
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS bank_accounts (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          account_type TEXT NOT NULL,
          account_number TEXT NOT NULL,
          account_holder_name TEXT NOT NULL,
          bank_name TEXT,
          country_code TEXT NOT NULL,
          is_primary BOOLEAN DEFAULT false,
          percentage INTEGER DEFAULT 0,
          nickname TEXT,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      // Migration: `bank_accounts` se creó originalmente con el script
      // `migrate-add-roles.ts`, que NO incluía `percentage` ni `nickname`.
      // Como `CREATE TABLE IF NOT EXISTS` no agrega columnas a una tabla ya
      // existente, en prod faltaban y el alta de cuentas bancarias devolvía
      // HTTP 500 ("column percentage does not exist").
      try {
        await pgClient.query(`ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS percentage INTEGER DEFAULT 0`);
        await pgClient.query(`ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS nickname TEXT`);
        await pgClient.query(`ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS bank_name TEXT`);
        await pgClient.query(`ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS country_code TEXT DEFAULT 'AR'`);
        console.log('bank_accounts columns ensured');
      } catch (e) {
        console.log('bank_accounts columns check passed');
      }

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS transactions (
          id SERIAL PRIMARY KEY,
          booking_id INTEGER,
          total_amount DECIMAL(10,2) NOT NULL,
          app_fee_amount DECIMAL(10,2) NOT NULL,
          provider_amount DECIMAL(10,2) NOT NULL,
          provider_id INTEGER REFERENCES users(id),
          buyer_id INTEGER REFERENCES users(id),
          payment_provider TEXT NOT NULL,
          payment_id TEXT,
          status TEXT DEFAULT 'pending',
          currency TEXT DEFAULT 'ARS',
          metadata TEXT,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS reservations (
          id SERIAL PRIMARY KEY,
          event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
          service_id TEXT,
          product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
          lodging_id INTEGER REFERENCES lodging(id) ON DELETE SET NULL,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          status TEXT DEFAULT 'pending',
          number_of_spots INTEGER DEFAULT 1,
          total_price DECIMAL(10,2) NOT NULL,
          unit_price DECIMAL(10,2),
          payment_status TEXT DEFAULT 'pending',
          payment_method TEXT,
          notes TEXT,
          attended BOOLEAN DEFAULT false,
          checkout_url TEXT,
          item_type TEXT,
          item_title TEXT,
          item_date DATE,
          item_end_date DATE,
          item_time TEXT,
          item_location TEXT,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      // Migration: checkout unificado (eventos, servicios, productos y
      // alojamiento en la misma tabla `reservations`). `CREATE TABLE IF NOT
      // EXISTS` no agrega columnas a una tabla ya existente, así que las
      // aseguramos con ALTER idempotente al arrancar.
      try {
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS lodging_id INTEGER`);
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS unit_price DECIMAL(10,2)`);
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_type TEXT`);
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_title TEXT`);
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_date DATE`);
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_end_date DATE`);
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_time TEXT`);
        await pgClient.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_location TEXT`);
        console.log('reservations: unified checkout columns ensured');
      } catch (e) {
        console.log('reservations: unified checkout columns check passed');
      }

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS spaces (
          id SERIAL PRIMARY KEY,
          owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          description TEXT,
          location TEXT,
          images TEXT DEFAULT '[]',
          amenities TEXT DEFAULT '[]',
          calendar_mode TEXT DEFAULT 'unified',
          is_published BOOLEAN DEFAULT false,
          rating REAL DEFAULT 0,
          review_count INTEGER DEFAULT 0,
          tags TEXT DEFAULT '[]',
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS subspaces (
          id SERIAL PRIMARY KEY,
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          description TEXT,
          type TEXT DEFAULT 'other',
          capacity INTEGER DEFAULT 1,
          features TEXT DEFAULT '[]',
          images TEXT DEFAULT '[]',
          price_hour DECIMAL(10,2),
          price_day DECIMAL(10,2),
          price_week DECIMAL(10,2),
          price_month DECIMAL(10,2),
          billing_units TEXT DEFAULT '["hour"]',
          is_active BOOLEAN DEFAULT true,
          floor_label TEXT,
          calendar_mode TEXT DEFAULT 'unified',
          color TEXT,
          instant_book BOOLEAN DEFAULT false,
          business_hours TEXT DEFAULT '[]',
          slot_granularity INTEGER DEFAULT 30,
          min_advance INTEGER DEFAULT 120,
          max_duration INTEGER DEFAULT 8,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS space_bookings (
          id SERIAL PRIMARY KEY,
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          subspace_id INTEGER NOT NULL REFERENCES subspaces(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          guest_name TEXT,
          date DATE NOT NULL,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          billing_unit TEXT DEFAULT 'hour',
          quantity INTEGER DEFAULT 1,
          total_price DECIMAL(10,2) NOT NULL,
          status TEXT DEFAULT 'pending',
          mode TEXT DEFAULT 'instant',
          payment_status TEXT DEFAULT 'pending',
          payment_provider TEXT,
          payment_id TEXT,
          notes TEXT,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_space_bookings_subspace ON space_bookings(subspace_id, date)`);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS notifications (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          read BOOLEAN DEFAULT false,
          data TEXT,
          created_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_bank_accounts_user ON bank_accounts(user_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_transactions_payment ON transactions(payment_provider, payment_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_reservations_user ON reservations(user_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_reservations_provider ON reservations(provider_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_events_provider ON events(provider_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_products_provider ON products(provider_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_services_provider ON services(provider_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_lodging_host ON lodging(host_id)`);
      await pgClient.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, read)`);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS blocked_emails (
          id SERIAL PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          reason TEXT,
          created_at TIMESTAMP DEFAULT NOW()
        )
      `);

      await pgClient.query(`
        CREATE TABLE IF NOT EXISTS platform_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);

      // Seed default commission rate if not present
      await pgClient.query(`
        INSERT INTO platform_settings (key, value)
        VALUES ('commission_rate', '0.05')
        ON CONFLICT (key) DO NOTHING
      `);

      console.log('Postgres events, bank_accounts, transactions, reservations, notifications, blocked_emails, and platform_settings tables initialized');
    } else {
      // Use sql.js
      console.log('Using SQL.js database');
      SQL = await initSqlJs({ locateFile: (f: string) => locateSqlJsFile(f) });

      if (fs.existsSync(dbPath)) {
        const buffer = fs.readFileSync(dbPath);
        db = new SQL.Database(buffer);
        console.log('Loaded existing database from', dbPath);
      } else {
        db = new SQL.Database();
        console.log('Created new in-memory database');
        // Create tables
        db.run(`
          CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT,
            name TEXT NOT NULL,
            avatar TEXT,
            bio TEXT,
            location TEXT,
            latitude REAL,
            longitude REAL,
            phone TEXT,
            website TEXT,
            interests TEXT,
            services TEXT,
            is_host INTEGER DEFAULT 0,
            mp_access_token TEXT,
            mp_refresh_token TEXT,
            mp_token_expires_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`
          CREATE TABLE IF NOT EXISTS conversations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            participant1_id INTEGER NOT NULL,
            participant2_id INTEGER NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`
          CREATE TABLE IF NOT EXISTS bank_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            account_type TEXT NOT NULL,
            account_number TEXT NOT NULL,
            account_holder_name TEXT NOT NULL,
            bank_name TEXT,
            country_code TEXT NOT NULL,
            is_primary INTEGER DEFAULT 0,
            percentage INTEGER DEFAULT 0,
            nickname TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`
          CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            booking_id INTEGER,
            total_amount REAL NOT NULL,
            app_fee_amount REAL NOT NULL,
            provider_amount REAL NOT NULL,
            provider_id INTEGER,
            buyer_id INTEGER,
            payment_provider TEXT NOT NULL,
            payment_id TEXT,
            status TEXT DEFAULT 'pending',
            currency TEXT DEFAULT 'ARS',
            metadata TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`
          CREATE TABLE IF NOT EXISTS reservations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id INTEGER,
            service_id TEXT,
            user_id INTEGER NOT NULL,
            provider_id INTEGER NOT NULL,
            status TEXT DEFAULT 'pending',
            number_of_spots INTEGER DEFAULT 1,
            total_price REAL NOT NULL,
            payment_status TEXT DEFAULT 'pending',
            payment_method TEXT,
            notes TEXT,
            attended INTEGER DEFAULT 0,
            checkout_url TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`
          CREATE TABLE IF NOT EXISTS spaces (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT,
            location TEXT,
            images TEXT DEFAULT '[]',
            amenities TEXT DEFAULT '[]',
            calendar_mode TEXT DEFAULT 'unified',
            is_published INTEGER DEFAULT 0,
            rating REAL DEFAULT 0,
            review_count INTEGER DEFAULT 0,
            tags TEXT DEFAULT '[]',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`
          CREATE TABLE IF NOT EXISTS subspaces (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            space_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT,
            type TEXT DEFAULT 'other',
            capacity INTEGER DEFAULT 1,
            features TEXT DEFAULT '[]',
            images TEXT DEFAULT '[]',
            price_hour REAL,
            price_day REAL,
            price_week REAL,
            price_month REAL,
            billing_units TEXT DEFAULT '["hour"]',
            is_active INTEGER DEFAULT 1,
            floor_label TEXT,
            calendar_mode TEXT DEFAULT 'unified',
            color TEXT,
            instant_book INTEGER DEFAULT 0,
            business_hours TEXT DEFAULT '[]',
            slot_granularity INTEGER DEFAULT 30,
            min_advance INTEGER DEFAULT 120,
            max_duration INTEGER DEFAULT 8,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`
          CREATE TABLE IF NOT EXISTS space_bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            space_id INTEGER NOT NULL,
            subspace_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            guest_name TEXT,
            date TEXT NOT NULL,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            billing_unit TEXT DEFAULT 'hour',
            quantity INTEGER DEFAULT 1,
            total_price REAL NOT NULL,
            status TEXT DEFAULT 'pending',
            mode TEXT DEFAULT 'instant',
            payment_status TEXT DEFAULT 'pending',
            payment_provider TEXT,
            payment_id TEXT,
            notes TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        db.run(`CREATE INDEX IF NOT EXISTS idx_space_bookings_subspace ON space_bookings(subspace_id, date)`);

        db.run(`
          CREATE TABLE IF NOT EXISTS blocked_emails (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT UNIQUE NOT NULL,
            reason TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )
        `);

        // Create indexes for better query performance (SQLite)
        db.run(`CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at DESC)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_messages_receiver_unread ON messages(receiver_id, read)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_conversations_participants ON conversations(participant1_id, participant2_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_conversations_participant1 ON conversations(participant1_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_conversations_participant2 ON conversations(participant2_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_users_location ON users(latitude, longitude) WHERE latitude IS NOT NULL AND longitude IS NOT NULL`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_bank_accounts_user ON bank_accounts(user_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_transactions_payment ON transactions(payment_provider, payment_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_reservations_user ON reservations(user_id)`);

        console.log('SQLite database created with indexes');
        saveDatabase();
      }
    }
  } catch (error) {
    console.error('Failed to initialize database:', error);
    throw error;
  }
}

export const mergeDuplicateConversations = async () => {
  if (!usePostgres) return; // Only needed for production Postgres
  try {
    console.log('🔧 Checking for duplicate conversations...');
    const allConvs = await pgClient.query('SELECT * FROM conversations ORDER BY id ASC');
    const seen = new Map();
    let mergedCount = 0;
    
    for (const conv of allConvs) {
      const p1 = Math.min(conv.participant1_id, conv.participant2_id);
      const p2 = Math.max(conv.participant1_id, conv.participant2_id);
      const pairKey = `${p1}-${p2}`;
      
      if (seen.has(pairKey)) {
        const keepId = seen.get(pairKey);
        // Move messages to the kept conversation
        await pgClient.query('UPDATE messages SET conversation_id = $1 WHERE conversation_id = $2', [keepId, conv.id]);
        // Delete the duplicate conversation
        await pgClient.query('DELETE FROM conversations WHERE id = $1', [conv.id]);
        mergedCount++;
        console.log(`✅ Merged duplicate conversation ${conv.id} into ${keepId}`);
      } else {
        seen.set(pairKey, conv.id);
      }
    }
    if (mergedCount > 0) {
      console.log(`Successfully merged ${mergedCount} duplicate conversations.`);
    } else {
      console.log('No duplicate conversations found.');
    }
  } catch (err) {
    console.error('Error cleaning up duplicate conversations:', err);
  }
};

export function getDb() {
  if (!db) {
    throw new Error('Database not initialized. Call initializeDatabase() first.');
  }
  return db;
}

// User queries - conditional exports based on database type
export const userQueries = usePostgres ? {
  createUser: async (email: string, passwordHash: string | null, name: string, avatar?: string, bio?: string, location?: string, latitude?: number, longitude?: number, phone?: string, website?: string, interests?: string, services?: string, isHost?: number, role: string = 'user') => {
    const res = await pgClient.query(
      `INSERT INTO users (email, password_hash, name, avatar, bio, location, latitude, longitude, phone, website, interests, services, is_host, role)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [email, passwordHash, name, avatar || null, bio || null, location || null, latitude || null, longitude || null, phone || null, website || null, interests || null, services || null, isHost || 0, role]
    );
    return { lastID: res[0]?.id ?? null };
  },
  // Returns all users (for geocoding and admin scripts)
  getAllUsers: async () => {
    const rows = await pgClient.query('SELECT * FROM users');
    return rows || [];
  },

  getUserByEmail: async (email: string) => {
    const rows = await pgClient.query(`SELECT * FROM users WHERE email = $1 LIMIT 1`, [email]);
    return rows[0] ?? null;
  },

  getUserById: async (id: number) => {
    const rows = await pgClient.query(`SELECT id, email, name, avatar, bio, location, latitude, longitude, phone, website, interests, services, is_host, role, created_at, updated_at FROM users WHERE id = $1 LIMIT 1`, [id]);
    return rows[0] ?? null;
  },

  updateUser: async (id: number, name: string, avatar?: string, bio?: string, location?: string, latitude?: number, longitude?: number, phone?: string, website?: string, interests?: string, services?: string, isHost?: number) => {
    await pgClient.query(
      `UPDATE users SET name = $1, avatar = $2, bio = $3, location = $4, latitude = $5, longitude = $6, phone = $7, website = $8, interests = $9, services = $10, is_host = $11, updated_at = NOW() WHERE id = $12`,
      [name, avatar || null, bio || null, location || null, latitude || null, longitude || null, phone || null, website || null, interests || null, services || null, isHost || 0, id]
    );
  },

  updatePassword: async (id: number, passwordHash: string) => {
    await pgClient.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [passwordHash, id]
    );
  },

  getNearbyUsers: async (latitude: number, longitude: number, radiusKm: number, limit: number) => {
    const rows = await pgClient.query(
      `
      SELECT * FROM (
        SELECT
          id, email, name, avatar, bio, location, latitude, longitude, services, is_host,
          (6371 * acos(
            cos(radians($1)) * cos(radians(latitude)) *
            cos(radians(longitude) - radians($2)) +
            sin(radians($1)) * sin(radians(latitude))
          )) AS distance
        FROM users
        WHERE latitude IS NOT NULL AND longitude IS NOT NULL
      ) AS sub
      WHERE distance < $3
      ORDER BY distance
      LIMIT $4
      `,
      [latitude, longitude, radiusKm, limit]
    );
    return rows || [];
  },

  searchUsers: async (queryStr: string) => {
    const searchTerm = `%${queryStr}%`;
    const rows = await pgClient.query(
      `SELECT id, email, name, avatar, bio, location, services, is_host FROM users WHERE name ILIKE $1 OR bio ILIKE $2 OR services ILIKE $3 LIMIT 50`,
      [searchTerm, searchTerm, searchTerm]
    );
    return rows || [];
  }
  ,
  deleteUser: async (id: number) => {
    await pgClient.query(`DELETE FROM users WHERE id = $1`, [id]);
  }
} : {
  // Returns all users (for geocoding and admin scripts)
  getAllUsers: () => {
    const result = db.exec('SELECT * FROM users');
    return result[0]?.values.map((row: any) => rowToObject(result[0].columns, row)) || [];
  },
  createUser: (email: string, passwordHash: string | null, name: string, avatar?: string, bio?: string, location?: string, latitude?: number, longitude?: number, phone?: string, website?: string, interests?: string, services?: string, isHost?: number, role: string = 'user') => {
    db.run(
      `INSERT INTO users (email, password_hash, name, avatar, bio, location, latitude, longitude, phone, website, interests, services, is_host, role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [email, passwordHash, name, avatar || null, bio || null, location || null, latitude || null, longitude || null, phone || null, website || null, interests || null, services || null, isHost || 0, role]
    );
    saveDatabase();
    return { lastID: (db.exec('SELECT last_insert_rowid() as id')[0]?.values[0]?.[0] as number) || 0 };
  },

  getUserByEmail: (email: string) => {
    const result = db.exec(`SELECT * FROM users WHERE email = ?`, [email]);
    return result[0]?.values[0] ? rowToObject(result[0].columns, result[0].values[0]) : null;
  },

  getUserById: (id: number) => {
    const result = db.exec(
      `SELECT id, email, name, avatar, bio, location, latitude, longitude, phone, website, interests, services, is_host, role, created_at, updated_at
       FROM users WHERE id = ?`,
      [id]
    );
    return result[0]?.values[0] ? rowToObject(result[0].columns, result[0].values[0]) : null;
  },

  updateUser: (id: number, name: string, avatar?: string, bio?: string, location?: string, latitude?: number, longitude?: number, phone?: string, website?: string, interests?: string, services?: string, isHost?: number) => {
    db.run(
      `UPDATE users SET name = ?, avatar = ?, bio = ?, location = ?, latitude = ?, longitude = ?, phone = ?, website = ?, interests = ?, services = ?, is_host = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [name, avatar || null, bio || null, location || null, latitude || null, longitude || null, phone || null, website || null, interests || null, services || null, isHost || 0, id]
    );
    saveDatabase();
  },

  updatePassword: (id: number, passwordHash: string) => {
    db.run(
      `UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [passwordHash, id]
    );
    saveDatabase();
  },

  getNearbyUsers: (latitude: number, longitude: number, radiusKm: number, limit: number) => {
    const result = db.exec(
      `SELECT id, email, name, avatar, bio, location, latitude, longitude, services, is_host,
              (6371 * acos(cos(radians(?)) * cos(radians(latitude)) * cos(radians(longitude) - radians(?)) + sin(radians(?)) * sin(radians(latitude)))) AS distance
       FROM users
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL
       HAVING distance < ?
       ORDER BY distance
       LIMIT ?`,
      [latitude, longitude, latitude, radiusKm, limit]
    );
    return result[0]?.values.map((row: any) => rowToObject(result[0].columns, row)) || [];
  },

  searchUsers: (query: string) => {
    const searchTerm = `%${query}%`;
    const result = db.exec(
      `SELECT id, email, name, avatar, bio, location, services, is_host
       FROM users
       WHERE name LIKE ? OR bio LIKE ? OR services LIKE ?
       LIMIT 50`,
      [searchTerm, searchTerm, searchTerm]
    );
    return result[0]?.values.map((row: any) => rowToObject(result[0].columns, row)) || [];
  }
  ,
  deleteUser: (id: number) => {
    db.run(`DELETE FROM users WHERE id = ?`, [id]);
    saveDatabase();
  }
};

// Conversation queries
export const conversationQueries = usePostgres ? {
  createConversation: async (participant1Id: number, participant2Id: number) => {
    const res = await pgClient.query(`INSERT INTO conversations (participant1_id, participant2_id) VALUES ($1,$2) RETURNING id`, [participant1Id, participant2Id]);
    return { lastID: res[0]?.id ?? null };
  },

  getConversation: async (user1Id: number, user2Id: number) => {
    // `ORDER BY id` para que, si hay conversaciones duplicadas del mismo par
    // (dato histórico), se use SIEMPRE la más antigua: es la que tiene el
    // historial de mensajes. Sin ORDER BY, Postgres devolvía una al azar y
    // los mensajes se repartían entre chats distintos.
    const rows = await pgClient.query(`SELECT * FROM conversations WHERE (participant1_id = $1 AND participant2_id = $2) OR (participant1_id = $2 AND participant2_id = $1) ORDER BY id ASC LIMIT 1`, [user1Id, user2Id]);
    return rows[0] ?? null;
  },

  getConversationById: async (conversationId: number) => {
    const rows = await pgClient.query(`SELECT * FROM conversations WHERE id = $1 LIMIT 1`, [conversationId]);
    return rows[0] ?? null;
  },

  getUserConversations: async (userId: number) => {
    const rows = await pgClient.query(
      `SELECT c.id, c.participant1_id, c.participant2_id, c.created_at, c.updated_at,
              CASE WHEN c.participant1_id = $1 THEN c.participant2_id ELSE c.participant1_id END as other_user_id,
              u.name, u.avatar, u.email,
              (SELECT text FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) as last_message,
              (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) as last_message_time,
              (SELECT COUNT(*)::int FROM messages WHERE conversation_id = c.id AND receiver_id = $1 AND read = 0) as unread_count
       FROM conversations c
       LEFT JOIN users u ON u.id = (CASE WHEN c.participant1_id = $1 THEN c.participant2_id ELSE c.participant1_id END)
       WHERE c.participant1_id = $1 OR c.participant2_id = $1
       ORDER BY last_message_time DESC`,
      [userId]
    );
    // Sort in JS as well just in case last_message_time NULLs caused weird ordering
    const sortedRows = (rows || []).sort((a: any, b: any) => {
      const timeA = a.last_message_time ? new Date(a.last_message_time).getTime() : new Date(a.created_at).getTime();
      const timeB = b.last_message_time ? new Date(b.last_message_time).getTime() : new Date(b.created_at).getTime();
      return timeB - timeA;
    });
    return sortedRows.map((row: any) => ({
      ...row,
      unread_count: Number(row.unread_count) || 0,
    }));
  },

  updateConversation: async (conversationId: number) => {
    await pgClient.query(
      `UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [conversationId]
    );
  },

  deleteConversation: async (conversationId: number) => {
    await pgClient.query(`DELETE FROM messages WHERE conversation_id = $1`, [conversationId]);
    await pgClient.query(`DELETE FROM conversations WHERE id = $1`, [conversationId]);
  }
} : {
  createConversation: (participant1Id: number, participant2Id: number) => {
    db.run(
      `INSERT INTO conversations (participant1_id, participant2_id) VALUES (?, ?)`,
      [participant1Id, participant2Id]
    );
    saveDatabase();
    return { lastID: (db.exec('SELECT last_insert_rowid() as id')[0]?.values[0]?.[0] as number) || 0 };
  },

  getConversation: (user1Id: number, user2Id: number) => {
    const result = db.exec(
      `SELECT * FROM conversations
       WHERE (participant1_id = ? AND participant2_id = ?) OR (participant1_id = ? AND participant2_id = ?)`,
      [user1Id, user2Id, user2Id, user1Id]
    );
    return result[0]?.values[0] ? rowToObject(result[0].columns, result[0].values[0]) : null;
  },

  getConversationById: (conversationId: number) => {
    const result = db.exec(
      `SELECT * FROM conversations WHERE id = ? LIMIT 1`,
      [conversationId]
    );
    return result[0]?.values[0] ? rowToObject(result[0].columns, result[0].values[0]) : null;
  },

  getUserConversations: (userId: number) => {
    const result = db.exec(
      `SELECT c.id, c.created_at, c.updated_at,
              CASE WHEN c.participant1_id = ? THEN c.participant2_id ELSE c.participant1_id END as other_user_id,
              u.name, u.avatar, u.email,
              (SELECT text FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) as last_message,
              (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) as last_message_time,
              (SELECT COUNT(*) FROM messages WHERE conversation_id = c.id AND receiver_id = ? AND read = 0) as unread_count
       FROM conversations c
       LEFT JOIN users u ON u.id = CASE WHEN c.participant1_id = ? THEN c.participant2_id ELSE c.participant1_id END
       WHERE c.participant1_id = ? OR c.participant2_id = ?
       ORDER BY last_message_time DESC`,
      [userId, userId, userId, userId, userId]
    );
    return result[0]?.values.map((row: any) => {
      const conversation = rowToObject(result[0].columns, row);
      return {
        ...conversation,
        unread_count: Number(conversation.unread_count) || 0,
      };
    }) || [];
  },

  updateConversation: (conversationId: number) => {
    db.run(
      `UPDATE conversations SET updated_at = datetime('now') WHERE id = ?`,
      [conversationId]
    );
    saveDatabase();
  },

  deleteConversation: (conversationId: number) => {
    db.run(`DELETE FROM messages WHERE conversation_id = ?`, [conversationId]);
    db.run(`DELETE FROM conversations WHERE id = ?`, [conversationId]);
    saveDatabase();
  }
};

// Message queries
export const messageQueries = usePostgres ? {
  createMessage: async (conversationId: number, senderId: number, receiverId: number, text: string) => {
    const res = await pgClient.query(`INSERT INTO messages (conversation_id, sender_id, receiver_id, text) VALUES ($1,$2,$3,$4) RETURNING id`, [conversationId, senderId, receiverId, text]);
    return { lastID: res[0]?.id ?? null };
  },

  getConversationMessages: async (conversationId: number) => {
    const rows = await pgClient.query(`SELECT m.*, u.name as sender_name, u.avatar as sender_avatar FROM messages m LEFT JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = $1 ORDER BY m.created_at ASC`, [conversationId]);
    return rows || [];
  },

  getMessageById: async (id: number) => {
    const rows = await pgClient.query(
      `SELECT m.*, u.name as sender_name, u.avatar as sender_avatar 
       FROM messages m 
       LEFT JOIN users u ON m.sender_id = u.id 
       WHERE m.id = $1 LIMIT 1`,
      [id]
    );
    return rows[0] ?? null;
  },

  markAsRead: async (conversationId: number, receiverId: number) => {
    await pgClient.query(`UPDATE messages SET read = 1 WHERE conversation_id = $1 AND receiver_id = $2`, [conversationId, receiverId]);
  },

  getUnreadCount: async (userId: number) => {
    const rows = await pgClient.query(`SELECT COUNT(*)::int as count FROM messages WHERE receiver_id = $1 AND read = 0`, [userId]);
    return rows[0] ?? { count: 0 };
  }
} : {
  createMessage: (conversationId: number, senderId: number, receiverId: number, text: string) => {
    db.run(
      `INSERT INTO messages (conversation_id, sender_id, receiver_id, text) VALUES (?, ?, ?, ?)`,
      [conversationId, senderId, receiverId, text]
    );
    saveDatabase();
    return { lastID: (db.exec('SELECT last_insert_rowid() as id')[0]?.values[0]?.[0] as number) || 0 };
  },

  getConversationMessages: (conversationId: number) => {
    const result = db.exec(
      `SELECT m.*, u.name as sender_name, u.avatar as sender_avatar
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC`,
      [conversationId]
    );
    return result[0]?.values.map((row: any) => rowToObject(result[0].columns, row)) || [];
  },

  getMessageById: (id: number) => {
    const result = db.exec(
      `SELECT m.*, u.name as sender_name, u.avatar as sender_avatar 
       FROM messages m 
       LEFT JOIN users u ON m.sender_id = u.id 
       WHERE m.id = ? LIMIT 1`,
      [id]
    );
    return result[0]?.values[0] ? rowToObject(result[0].columns, result[0].values[0]) : null;
  },

  markAsRead: (conversationId: number, receiverId: number) => {
    db.run(
      `UPDATE messages SET read = 1 WHERE conversation_id = ? AND receiver_id = ?`,
      [conversationId, receiverId]
    );
    saveDatabase();
  },

  getUnreadCount: (userId: number) => {
    const result = db.exec(
      `SELECT COUNT(*) as count FROM messages WHERE receiver_id = ? AND read = 0`,
      [userId]
    );
    return result[0]?.values[0] ? rowToObject(result[0].columns, result[0].values[0]) : { count: 0 };
  }
};

// Compatibility query exports for legacy routes.
// These endpoints are mounted in server.ts and must exist for TypeScript builds.

/**
 * Normaliza una fila de `services` al shape que usa el front.
 *
 * El front consume camelCase (`startDate`, `isScheduled`, `schedule`,
 * `isActive`, `maxParticipants`, `availableSpots`, `permissions`) pero la
 * tabla guarda snake_case. Antes `schedule`/`startDate` NO venían, así que
 * la agenda del servicio se perdía al mostrarlo.
 */
function mapServiceRow(row: any): any {
  const parseJson = (value: any, fallback: any) => {
    if (value == null) return fallback;
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  };

  return {
    ...row,
    providerId: row.provider_id,
    isOnline: row.is_online,
    reviewCount: row.review_count ?? 0,
    rating: row.rating ?? 0,
    images: parseJson(row.images, []),
    tags: parseJson(row.tags, []),
    startDate: row.start_date ?? undefined,
    endDate: row.end_date ?? undefined,
    isScheduled: row.is_scheduled ?? false,
    schedule: parseJson(row.schedule, []),
    isActive: row.is_active ?? true,
    maxParticipants: row.max_participants ?? 10,
    availableSpots: row.available_spots ?? 10,
    permissions: parseJson(row.permissions, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export const serviceQueries: any = usePostgres ? {
  getAllServices: async () => {
    const rows = await pgClient.query(`
      SELECT s.*, u.name as provider_name, u.avatar as provider_avatar
      FROM services s
      LEFT JOIN users u ON u.id = s.provider_id
      WHERE s.status = 'active'
      ORDER BY s.created_at DESC
    `);
    return rows.map(mapServiceRow);
  },
  getServicesByProvider: async (userId: number) => {
    const rows = await pgClient.query(`
      SELECT * FROM services WHERE provider_id = $1 ORDER BY created_at DESC
    `, [userId]);
    return rows.map(mapServiceRow);
  },
  getServiceById: async (id: number) => {
    const rows = await pgClient.query(`
      SELECT s.*, u.name as provider_name, u.avatar as provider_avatar
      FROM services s
      LEFT JOIN users u ON u.id = s.provider_id
      WHERE s.id = $1
    `, [id]);
    if (!rows[0]) return null;
    return mapServiceRow(rows[0]);
  },
  createService: async (service: any) => {
    // Se persisten también las columnas de agenda y las de capacidad/permisos:
    // el front ya las envía y antes se descartaban en silencio.
    const res = await pgClient.query(
      `INSERT INTO services (
        provider_id, title, description, category, price, duration, location,
        is_online, rating, review_count, images, tags, status,
        start_date, end_date, is_scheduled, schedule, is_active,
        max_participants, available_spots, permissions
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                $14, $15, $16, $17, $18, $19, $20, $21)
      RETURNING id`,
      [
        service.providerId, service.title, service.description, service.category, service.price,
        service.duration, service.location, service.isOnline ?? false, service.rating ?? 0,
        service.reviewCount ?? 0, JSON.stringify(service.images || []),
        JSON.stringify(service.tags || []),
        service.status ?? (service.isActive === false ? 'inactive' : 'active'),
        service.startDate ?? service.start_date ?? null,
        service.endDate ?? service.end_date ?? null,
        service.isScheduled ?? service.is_scheduled ?? false,
        JSON.stringify(service.schedule || []),
        service.isActive ?? service.is_active ?? true,
        service.maxParticipants ?? service.max_participants ?? 10,
        service.availableSpots ?? service.available_spots ?? 10,
        service.permissions ? JSON.stringify(service.permissions) : null
      ]
    );
    return { lastID: res[0]?.id ?? null };
  },
  updateService: async (id: number, patch: any) => {
    // El front manda camelCase (`isOnline`, `isScheduled`, `startDate`...) y el
    // backend leía snake_case: los cambios se perdían.
    await pgClient.query(`
      UPDATE services SET
        title = COALESCE($1, title),
        description = COALESCE($2, description),
        category = COALESCE($3, category),
        price = COALESCE($4, price),
        duration = COALESCE($5, duration),
        location = COALESCE($6, location),
        is_online = COALESCE($7, is_online),
        images = COALESCE($8, images),
        tags = COALESCE($9, tags),
        status = COALESCE($10, status),
        start_date = COALESCE($11, start_date),
        end_date = COALESCE($12, end_date),
        is_scheduled = COALESCE($13, is_scheduled),
        schedule = COALESCE($14, schedule),
        is_active = COALESCE($15, is_active),
        max_participants = COALESCE($16, max_participants),
        available_spots = COALESCE($17, available_spots),
        permissions = COALESCE($18, permissions),
        updated_at = NOW()
      WHERE id = $19
    `, [
      patch.title, patch.description, patch.category, patch.price, patch.duration,
      patch.location, patch.isOnline ?? patch.is_online ?? null,
      patch.images ? JSON.stringify(patch.images) : null,
      patch.tags ? JSON.stringify(patch.tags) : null, patch.status ?? null,
      patch.startDate ?? patch.start_date ?? null,
      patch.endDate ?? patch.end_date ?? null,
      patch.isScheduled ?? patch.is_scheduled ?? null,
      patch.schedule ? JSON.stringify(patch.schedule) : null,
      patch.isActive ?? patch.is_active ?? null,
      patch.maxParticipants ?? patch.max_participants ?? null,
      patch.availableSpots ?? patch.available_spots ?? null,
      patch.permissions ? JSON.stringify(patch.permissions) : null,
      id
    ]);
  },
  deleteService: async (id: number) => {
    await pgClient.query(`DELETE FROM services WHERE id = $1`, [id]);
  },
} : {
  // SQLite fallback (minimal implementation for compilation, but we are using Postgres)
  getAllServices: async () => [],
  getServicesByProvider: async (_userId: number) => [],
  getServiceById: async (_id: number) => null,
  createService: async (_service: any) => ({ lastID: 0 }),
  updateService: async (_id: number, _patch: any) => undefined,
  deleteService: async (_id: number) => undefined,
};

export const lodgingQueries: any = usePostgres ? {
  getAllLodging: async () => {
    const rows = await pgClient.query(`
      SELECT l.*, u.name as host_name, u.avatar as host_avatar
      FROM lodging l
      LEFT JOIN users u ON u.id = l.host_id
      WHERE l.status = 'active'
      ORDER BY l.created_at DESC
    `);
    return rows.map((row: any) => ({
      ...row,
      hostId: row.host_id,
      pricePerNight: row.price_per_night,
      maxGuests: row.max_guests,
      reviewCount: row.review_count,
      amenities: row.amenities ? JSON.parse(row.amenities) : [],
      images: row.images ? JSON.parse(row.images) : [],
      availableDates: row.available_dates ? JSON.parse(row.available_dates) : []
    }));
  },
  getLodgingByHost: async (userId: number) => {
    const rows = await pgClient.query(`
      SELECT * FROM lodging WHERE host_id = $1 ORDER BY created_at DESC
    `, [userId]);
    return rows.map((row: any) => ({
      ...row,
      hostId: row.host_id,
      pricePerNight: row.price_per_night,
      maxGuests: row.max_guests,
      reviewCount: row.review_count,
      amenities: row.amenities ? JSON.parse(row.amenities) : [],
      images: row.images ? JSON.parse(row.images) : [],
      availableDates: row.available_dates ? JSON.parse(row.available_dates) : []
    }));
  },
  getLodgingById: async (id: number) => {
    const rows = await pgClient.query(`
      SELECT l.*, u.name as host_name, u.avatar as host_avatar
      FROM lodging l
      LEFT JOIN users u ON u.id = l.host_id
      WHERE l.id = $1
    `, [id]);
    if (!rows[0]) return null;
    const row = rows[0];
    return {
      ...row,
      hostId: row.host_id,
      pricePerNight: row.price_per_night,
      maxGuests: row.max_guests,
      reviewCount: row.review_count,
      amenities: row.amenities ? JSON.parse(row.amenities) : [],
      images: row.images ? JSON.parse(row.images) : [],
      availableDates: row.available_dates ? JSON.parse(row.available_dates) : []
    };
  },
  createLodging: async (lodging: any) => {
    const res = await pgClient.query(
      `INSERT INTO lodging (
        host_id, title, description, type, price_per_night, location, max_guests,
        rating, review_count, amenities, images, available_dates, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING id`,
      [
        lodging.hostId, lodging.title, lodging.description, lodging.type,
        lodging.pricePerNight, lodging.location, lodging.maxGuests,
        lodging.rating ?? 0, lodging.reviewCount ?? 0,
        JSON.stringify(lodging.amenities || []), JSON.stringify(lodging.images || []),
        JSON.stringify(lodging.availableDates || []), lodging.status ?? 'active'
      ]
    );
    return { lastID: res[0]?.id ?? null };
  },
  updateLodging: async (id: number, patch: any) => {
    await pgClient.query(`
      UPDATE lodging SET
        title = COALESCE($1, title),
        description = COALESCE($2, description),
        type = COALESCE($3, type),
        price_per_night = COALESCE($4, price_per_night),
        location = COALESCE($5, location),
        max_guests = COALESCE($6, max_guests),
        amenities = COALESCE($7, amenities),
        images = COALESCE($8, images),
        available_dates = COALESCE($9, available_dates),
        status = COALESCE($10, status),
        updated_at = NOW()
      WHERE id = $11
    `, [
      patch.title, patch.description, patch.type, patch.pricePerNight, patch.location,
      patch.maxGuests,
      patch.amenities ? JSON.stringify(patch.amenities) : null,
      patch.images ? JSON.stringify(patch.images) : null,
      patch.availableDates ? JSON.stringify(patch.availableDates) : null,
      patch.status, id
    ]);
  },
  deleteLodging: async (id: number) => {
    await pgClient.query(`DELETE FROM lodging WHERE id = $1`, [id]);
  },
} : {
  // SQLite fallback (minimal implementation for compilation — we are using Postgres)
  getAllLodging: async () => [],
  getLodgingByHost: async (_userId: number) => [],
  getLodgingById: async (_id: number) => null,
  createLodging: async (_lodging: any) => ({ lastID: 0 }),
  updateLodging: async (_id: number, _patch: any) => undefined,
  deleteLodging: async (_id: number) => undefined,
};

/** Parsea un JSON que puede venir como texto (columnas TEXT) o como array. */
function parseJsonArray(value: any): any[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Mapea una fila de `events` (snake_case) al shape que usa la app.
 *
 * Además de lo de siempre, expone los campos de RECURRENCIA (2026-12-04):
 * `isRecurring`, `recurringStartDate`, `recurringEndDate`, `daysOfWeek`
 * (0-6, 0 = domingo) y `parentEventId` (NULL en la raíz de la serie).
 */
function mapEventRow(row: any): any {
  return {
    ...row,
    providerId: row.provider_id,
    startTime: row.start_time,
    endTime: row.end_time,
    isOnline: row.is_online,
    maxParticipants: row.max_participants,
    currentParticipants: row.current_participants,
    tags: parseJsonArray(row.tags),
    // La foto se guarda como data-URI; acá se expone como URL pública para
    // que `GET /api/events` no devuelva todos los binarios.
    image:
      publicImageUrl('events', row.id, row.image) ??
      (isDataUriImage(row.image) ? imageEndpointPath('events', row.id) : null),
    meetingPoint: row.meeting_point,
    includeLocationInEmail: row.include_location_in_email !== false,
    isRecurring: Boolean(row.is_recurring),
    recurringStartDate: row.recurring_start_date ?? null,
    recurringEndDate: row.recurring_end_date ?? null,
    daysOfWeek: parseJsonArray(row.days_of_week),
    parentEventId: row.parent_event_id ?? null,
  };
}

/**
 * Inserta una fila de `events`.
 *
 * `parent_event_id` es NULL en la raíz de una serie y apunta a la raíz en
 * cada ocurrencia materializada (ver `expandRecurrenceDates`).
 */
async function insertEventRow(row: any): Promise<number> {
  const res = await pgClient.query(
    `INSERT INTO events (
      provider_id, title, description, category, start_time, end_time, date,
      location, is_online, max_participants, current_participants, price, image, tags, status,
      latitude, longitude, meeting_point, include_location_in_email,
      is_recurring, recurring_start_date, recurring_end_date, days_of_week, parent_event_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)
    RETURNING id`,
    [
      row.providerId, row.title, row.description, row.category, row.startTime, row.endTime, row.date,
      row.location, row.isOnline, row.maxParticipants, row.currentParticipants ?? 0, row.price, row.image,
      row.tags ? JSON.stringify(row.tags) : null, row.status ?? 'upcoming',
      row.latitude ?? null, row.longitude ?? null, row.meetingPoint ?? null,
      row.includeLocationInEmail === undefined ? true : row.includeLocationInEmail,
      row.isRecurring ? true : false,
      row.recurringStartDate ?? null, row.recurringEndDate ?? null,
      row.daysOfWeek && row.daysOfWeek.length ? JSON.stringify(row.daysOfWeek) : null,
      row.parentEventId ?? null,
    ]
  );
  return res[0]?.id ?? 0;
}

// Event queries
export const eventQueries = usePostgres ? {
  /**
   * Crea un evento. Si viene recurrente, MATERIALIZA la serie: una fila por
   * fecha (la primera es la raíz, las demás la apuntan con `parent_event_id`).
   *
   * Materializar (en vez de una fila "serie") es lo que permite que la agenda,
   * las reservas, el checkout y el tablero sigan funcionando sin cambios:
   * cada ocurrencia es un evento normal con su propia fecha.
   */
  createEvent: async (event: any) => {
    const isRecurring = Boolean(event.isRecurring ?? event.is_recurring ?? false);
    const daysOfWeek = normalizeDaysOfWeek(event.daysOfWeek ?? event.days_of_week);
    const recurringStartDate =
      event.recurringStartDate ?? event.recurring_start_date ?? event.date;
    const recurringEndDate =
      event.recurringEndDate ?? event.recurring_end_date ?? null;

    if (!isRecurring) {
      const id = await insertEventRow({
        ...event,
        isRecurring: false,
        recurringStartDate: null,
        recurringEndDate: null,
        daysOfWeek: [],
        parentEventId: null,
      });
      return { lastID: id };
    }

    const dates = expandRecurrenceDates({
      startDate: recurringStartDate,
      endDate: recurringEndDate,
      daysOfWeek,
    });

    const rootId = await insertEventRow({
      ...event,
      date: dates[0],
      isRecurring: true,
      recurringStartDate,
      recurringEndDate,
      daysOfWeek,
      parentEventId: null,
    });

    for (const date of dates.slice(1)) {
      await insertEventRow({
        ...event,
        date,
        isRecurring: true,
        recurringStartDate,
        recurringEndDate,
        daysOfWeek,
        parentEventId: rootId,
      });
    }

    return { lastID: rootId, occurrenceCount: dates.length };
  },

  getEvents: async () => {
    const rows = await pgClient.query(`
      SELECT e.*, u.name as provider_name, u.avatar as provider_avatar, u.email as provider_email
      FROM events e
      LEFT JOIN users u ON u.id = e.provider_id
      ORDER BY date ASC, start_time ASC
    `);

    // Map snake_case to camelCase y parseo de tags/recurrencia.
    return rows.map((row: any) => ({
      ...mapEventRow(row),
      provider: {
        id: row.provider_id,
        name: row.provider_name,
        avatar: row.provider_avatar,
        email: row.provider_email,
        // Add other minimal user fields to satisfy type
        isServiceProvider: true,
        rating: 0,
        reviewCount: 0,
        specialties: [],
        joinedDate: '',
        verified: false
      }
    }));
  },

  getEventsByProvider: async (providerId: number) => {
    const rows = await pgClient.query(`
      SELECT * FROM events WHERE provider_id = $1 ORDER BY date ASC, start_time ASC
    `, [providerId]);
    return rows.map((row: any) => mapEventRow(row));
  },

  getEventById: async (id: number) => {
    const rows = await pgClient.query(`
      SELECT e.*, u.name as provider_name, u.avatar as provider_avatar
      FROM events e
      LEFT JOIN users u ON u.id = e.provider_id
      WHERE e.id = $1
    `, [id]);

    if (!rows[0]) return null;

    return mapEventRow(rows[0]);
  },

  /**
   * Borra un evento.
   *
   * Si es parte de una serie recurrente, borra TODA la serie (la raíz y sus
   * ocurrencias). Borrar sólo una fecha dejaría la serie a medias, que es lo
   * que más confunde: la persona piensa que está borrando "el evento".
   */
  deleteEvent: async (id: number) => {
    const rows = await pgClient.query(
      `SELECT id, parent_event_id FROM events WHERE id = $1`,
      [id]
    );
    if (!rows[0]) return;
    const rootId = rows[0].parent_event_id
      ? Number(rows[0].parent_event_id)
      : Number(rows[0].id);
    await pgClient.query(
      `DELETE FROM events WHERE id = $1 OR parent_event_id = $1`,
      [rootId]
    );
  },

  // Columna `image` en crudo (puede ser un data-URI). Para GET /:id/image,
  // que necesita el binario y no la URL pública del listado.
  getImage: async (id: number): Promise<string | null> => {
    const rows = await pgClient.query(`SELECT image FROM events WHERE id = $1`, [id]);
    return rows[0]?.image ?? null;
  },

  /**
   * Actualiza un evento.
   *
   * Con recurrencia (2026-12-04) hay 4 casos:
   *  A) evento simple que sigue simple  -> UPDATE de la fila.
   *  B) evento simple que pasa a serie -> se materializa la serie.
   *  C) serie que sigue serie:
   *     - si cambian fechas o días -> se RE-MATERIALIZA (se borran las hijas y
   *       se recrean las ocurrencias);
   *     - si no cambian              -> se actualiza toda la serie (raíz +
   *       hijas) sin tocar las fechas de cada ocurrencia.
   *  D) serie que deja de ser serie -> se borran las hijas y queda una fila.
   */
  updateEvent: async (id: number, event: any) => {
    const rows = await pgClient.query(
      `SELECT * FROM events WHERE id = $1`,
      [id]
    );
    const current = rows[0];
    if (!current) return;

    const currentlyRecurring = Boolean(current.is_recurring);
    const wantsRecurring =
      event.isRecurring === undefined && event.is_recurring === undefined
        ? currentlyRecurring
        : Boolean(event.isRecurring ?? event.is_recurring);
    const rootId = current.parent_event_id ? Number(current.parent_event_id) : Number(current.id);

    /** Actualiza el contenido de un conjunto de filas (sin tocar la fecha). */
    const updateContent = async (ids: number[], date: string | null = null) => {
      if (!ids.length) return;
      await pgClient.query(
        `UPDATE events SET
          title = COALESCE($1, title),
          description = COALESCE($2, description),
          category = COALESCE($3, category),
          start_time = COALESCE($4, start_time),
          end_time = COALESCE($5, end_time),
          location = COALESCE($6, location),
          is_online = COALESCE($7, is_online),
          max_participants = COALESCE($8, max_participants),
          price = COALESCE($9, price),
          image = COALESCE($10, image),
          tags = COALESCE($11, tags),
          status = COALESCE($12, status),
          latitude = COALESCE($13, latitude),
          longitude = COALESCE($14, longitude),
          meeting_point = COALESCE($15, meeting_point),
          date = COALESCE($16, date),
          include_location_in_email = COALESCE($17, include_location_in_email),
          updated_at = NOW()
        WHERE id = ANY($18)`,
        [
          event.title ?? null,
          event.description ?? null,
          event.category ?? null,
          event.startTime ?? null,
          event.endTime ?? null,
          event.location ?? null,
          event.isOnline ?? null,
          event.maxParticipants ?? null,
          event.price ?? null,
          event.image ?? null,
          event.tags ? JSON.stringify(event.tags) : null,
          event.status ?? null,
          event.latitude ?? null,
          event.longitude ?? null,
          event.meetingPoint ?? null,
          date,
          // `includeLocationInEmail` es booleano y puede ser false con sentido:
          // por eso NO se ignora cuando viene false/true explícito.
          event.includeLocationInEmail === undefined ? null : event.includeLocationInEmail,
          ids,
        ]
      );
    };

    /** Fila base (con la imagen CRUDA, no la URL pública) para materializar hijas. */
    const baseRow = (date: string, parentEventId: number | null, startDate: string, endDate: string | null, days: number[]) => ({
      providerId: event.providerId ?? current.provider_id,
      title: event.title ?? current.title,
      description: event.description ?? current.description,
      category: event.category ?? current.category,
      startTime: event.startTime ?? current.start_time,
      endTime: event.endTime ?? current.end_time,
      date,
      location: event.location ?? current.location,
      isOnline: event.isOnline ?? current.is_online,
      maxParticipants: event.maxParticipants ?? current.max_participants,
      currentParticipants: 0,
      price: event.price ?? current.price,
      // OJO: `current.image` es el data-URI crudo (no la URL pública).
      image: event.image ?? current.image,
      tags: event.tags ?? parseJsonArray(current.tags),
      status: event.status ?? current.status,
      latitude: event.latitude ?? current.latitude,
      longitude: event.longitude ?? current.longitude,
      meetingPoint: event.meetingPoint ?? current.meeting_point,
      includeLocationInEmail:
        event.includeLocationInEmail === undefined
          ? current.include_location_in_email !== false
          : event.includeLocationInEmail,
      isRecurring: true,
      recurringStartDate: startDate,
      recurringEndDate: endDate,
      daysOfWeek: days,
      parentEventId,
    });

    const setRecurrenceMeta = async (
      targetId: number,
      startDate: string | null,
      endDate: string | null,
      days: number[],
      isRecurring: boolean,
      parentEventId: number | null
    ) => {
      await pgClient.query(
        `UPDATE events SET
          is_recurring = $2,
          recurring_start_date = $3,
          recurring_end_date = $4,
          days_of_week = $5,
          parent_event_id = $6
        WHERE id = $1`,
        [
          targetId,
          isRecurring,
          startDate,
          endDate,
          days.length ? JSON.stringify(days) : null,
          parentEventId,
        ]
      );
    };

    // --- A) evento simple que sigue simple ---------------------------------
    if (!currentlyRecurring && !wantsRecurring) {
      await updateContent([Number(current.id)], event.date ?? null);
      await setRecurrenceMeta(Number(current.id), null, null, [], false, null);
      return;
    }

    const daysOfWeek = normalizeDaysOfWeek(
      event.daysOfWeek ?? event.days_of_week ?? parseJsonArray(current.days_of_week)
    );
    const startDate =
      event.recurringStartDate ?? event.recurring_start_date ?? current.recurring_start_date ?? current.date;
    const endDate =
      event.recurringEndDate ?? event.recurring_end_date ?? current.recurring_end_date ?? null;

    // --- B) evento simple -> serie -----------------------------------------
    if (!currentlyRecurring && wantsRecurring) {
      const dates = expandRecurrenceDates({ startDate, endDate, daysOfWeek });
      await updateContent([Number(current.id)], dates[0]);
      await setRecurrenceMeta(Number(current.id), startDate, endDate, daysOfWeek, true, null);
      for (const date of dates.slice(1)) {
        await insertEventRow(baseRow(date, Number(current.id), startDate, endDate, daysOfWeek));
      }
      return;
    }

    // --- D) serie -> evento simple -----------------------------------------
    if (currentlyRecurring && !wantsRecurring) {
      await pgClient.query(`DELETE FROM events WHERE parent_event_id = $1`, [rootId]);
      await updateContent([rootId], event.date ?? current.date);
      await setRecurrenceMeta(rootId, null, null, [], false, null);
      return;
    }

    // --- C) serie que sigue serie ------------------------------------------
    const previousDays = normalizeDaysOfWeek(parseJsonArray(current.days_of_week));
    const rangeChanged =
      String(startDate) !== String(current.recurring_start_date ?? '') ||
      String(endDate ?? '') !== String(current.recurring_end_date ?? '') ||
      JSON.stringify(daysOfWeek) !== JSON.stringify(previousDays);

    if (rangeChanged) {
      // Re-materializar: las hijas viejas se van y se crean las nuevas.
      await pgClient.query(`DELETE FROM events WHERE parent_event_id = $1`, [rootId]);
      const dates = expandRecurrenceDates({ startDate, endDate, daysOfWeek });
      await updateContent([rootId], dates[0]);
      await setRecurrenceMeta(rootId, startDate, endDate, daysOfWeek, true, null);
      for (const date of dates.slice(1)) {
        await insertEventRow(baseRow(date, rootId, startDate, endDate, daysOfWeek));
      }
      return;
    }

    // Misma recurrencia: se actualiza toda la serie (cada una conserva su fecha).
    const serieRows = await pgClient.query(
      `SELECT id FROM events WHERE id = $1 OR parent_event_id = $1`,
      [rootId]
    );
    await updateContent(serieRows.map((r: any) => Number(r.id)), null);
  }

} : {
  // SQLite fallback (minimal implementation for compilation, but we are using Postgres)
  createEvent: (event: any) => { return { lastID: 0 }; },
  getEvents: () => [],
  getEventsByProvider: (id: number) => [],
  getEventById: (id: number) => null,
  getImage: (id: number): string | null => null,
  deleteEvent: (id: number) => { },
  updateEvent: (id: number, event: any) => { }
};

// Product queries
/**
 * Parsea `products.images` (JSON array) y reescribe los data-URIs por URLs
 * públicas (`/api/products/:id/image/:index`) para que los listados no
 * devuelvan binarios.
 */
function productImageUrls(row: any): string[] {
  let parsed: unknown = [];
  try {
    parsed = row.images ? JSON.parse(row.images) : [];
  } catch {
    parsed = [];
  }
  if (!Array.isArray(parsed)) return [];
  // Reescribimos sólo lo que podemos servir desde acá (data-URI → URL).
  // Lo demás (rutas `file://` del device, URLs de terceros) queda tal cual
  // para no romper lo que la app ya mostraba.
  return parsed.map((value, index) => {
    // El endpoint de productos es `/api/products/:id/image/:index`: sin el
    // índice todas las fotos apuntaban al mismo lugar (y ese lugar no
    // existía, así que ninguna se veía).
    const rewritten =
      publicImageUrl('products', row.id, value, undefined, index) ??
      (isDataUriImage(value) ? imageEndpointPath('products', row.id, index) : null);
    return rewritten ?? (typeof value === 'string' ? value : '');
  });
}

export const productQueries = usePostgres ? {
  createProduct: async (product: any) => {
    const res = await pgClient.query(
      `INSERT INTO products (
        provider_id, title, description, category, price, images, tags, 
        specifications, features, in_stock, stock_count, shipping_info
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) 
      RETURNING id`,
      [
        product.providerId, product.title, product.description, product.category, product.price,
        JSON.stringify(product.images || []), JSON.stringify(product.tags || []),
        product.specifications, product.features, product.inStock ?? true,
        product.stockCount ?? 0, product.shippingInfo
      ]
    );
    return { lastID: res[0]?.id ?? null };
  },

  getProducts: async () => {
    const rows = await pgClient.query(`
      SELECT p.*, u.name as provider_name, u.avatar as provider_avatar
      FROM products p
      LEFT JOIN users u ON u.id = p.provider_id
      ORDER BY p.created_at DESC
    `);
    return rows.map((row: any) => ({
      ...row,
      providerId: row.provider_id,
      inStock: row.in_stock,
      stockCount: row.stock_count,
      shippingInfo: row.shipping_info,
      images: productImageUrls(row),
      tags: row.tags ? JSON.parse(row.tags) : []
    }));
  },

  getProductById: async (id: number) => {
    const rows = await pgClient.query(`
      SELECT p.*, u.name as provider_name, u.avatar as provider_avatar
      FROM products p
      LEFT JOIN users u ON u.id = p.provider_id
      WHERE p.id = $1
    `, [id]);

    if (!rows[0]) return null;
    const row = rows[0];
    return {
      ...row,
      providerId: row.provider_id,
      inStock: row.in_stock,
      stockCount: row.stock_count,
      shippingInfo: row.shipping_info,
      images: productImageUrls(row),
      tags: row.tags ? JSON.parse(row.tags) : []
    };
  },

  // Columna `images` en crudo (array que puede contener data-URIs).
  // Para GET /:id/image/:index, que necesita el binario.
  getImages: async (id: number): Promise<string[]> => {
    const rows = await pgClient.query(`SELECT images FROM products WHERE id = $1`, [id]);
    if (!rows[0]?.images) return [];
    try {
      const parsed = JSON.parse(rows[0].images);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  getProductsByProvider: async (providerId: number) => {
    const rows = await pgClient.query(`
      SELECT * FROM products WHERE provider_id = $1 ORDER BY created_at DESC
    `, [providerId]);
    return rows.map((row: any) => ({
      ...row,
      providerId: row.provider_id,
      inStock: row.in_stock,
      stockCount: row.stock_count,
      shippingInfo: row.shipping_info,
      images: productImageUrls(row),
      tags: row.tags ? JSON.parse(row.tags) : []
    }));
  },

  updateProduct: async (id: number, product: any) => {
    await pgClient.query(`
      UPDATE products SET
        title = COALESCE($1, title),
        description = COALESCE($2, description),
        category = COALESCE($3, category),
        price = COALESCE($4, price),
        images = COALESCE($5, images),
        tags = COALESCE($6, tags),
        specifications = COALESCE($7, specifications),
        features = COALESCE($8, features),
        in_stock = COALESCE($9, in_stock),
        stock_count = COALESCE($10, stock_count),
        shipping_info = COALESCE($11, shipping_info),
        updated_at = NOW()
      WHERE id = $12
    `, [
      product.title, product.description, product.category, product.price,
      product.images ? JSON.stringify(product.images) : null,
      product.tags ? JSON.stringify(product.tags) : null,
      product.specifications, product.features, product.inStock,
      product.stockCount, product.shippingInfo, id
    ]);
  },

  deleteProduct: async (id: number) => {
    await pgClient.query(`DELETE FROM products WHERE id = $1`, [id]);
  }
} : {
  createProduct: (product: any) => ({ lastID: 0 }),
  getProducts: () => [],
  getProductById: (id: number) => null,
  getImages: (id: number): string[] => [],
  getProductsByProvider: (id: number) => [],
  updateProduct: (id: number, product: any) => { },
  deleteProduct: (id: number) => { }
};

// Notification queries
export const notificationQueries = usePostgres ? {
  createNotification: async (notif: any) => {
    const res = await pgClient.query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [notif.userId, notif.type, notif.title, notif.message, notif.data ? JSON.stringify(notif.data) : null]
    );
    return { lastID: res[0]?.id ?? null };
  },

  getUserNotifications: async (userId: number) => {
    const rows = await pgClient.query(
      `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [userId]
    );
    return rows.map((row: any) => ({
      ...row,
      userId: row.user_id,
      data: row.data ? JSON.parse(row.data) : null
    }));
  },

  markAsRead: async (id: number) => {
    await pgClient.query(`UPDATE notifications SET read = true WHERE id = $1`, [id]);
  },

  markAllAsRead: async (userId: number) => {
    await pgClient.query(`UPDATE notifications SET read = true WHERE user_id = $1`, [userId]);
  },

  getUnreadCount: async (userId: number) => {
    const res = await pgClient.query(
      `SELECT COUNT(*)::int as count FROM notifications WHERE user_id = $1 AND read = false`,
      [userId]
    );
    return res[0]?.count ?? 0;
  }
} : {
  createNotification: (notif: any) => ({ lastID: 0 }),
  getUserNotifications: (userId: number) => [],
  markAsRead: (id: number) => { },
  markAllAsRead: (userId: number) => { },
  getUnreadCount: (userId: number) => 0
};
