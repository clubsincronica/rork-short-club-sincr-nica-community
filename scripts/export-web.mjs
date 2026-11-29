#!/usr/bin/env node
/**
 * Export web con la URL de la API explícita.
 *
 * Por qué existe: `EXPO_PUBLIC_API_BASE_URL` se INLINEA en el bundle en tiempo
 * de build. Si un export queda con `relative` y después se publica ese bundle
 * (o al revés), la app pide `/api/...` al host estático en vez de al backend
 * y el hosting devuelve el HTML del SPA: la app carga "bien" pero no tiene
 * datos ni sesión. Es un fallo silencioso y por eso lo|Forzamos explícito.
 *
 *   node scripts/export-web.mjs local   → dist-local  (API relativa, para el proxy)
 *   node scripts/export-web.mjs prod    → dist       (API absoluta, Render)
 *
 * Siempre limpia la caché de Metro (`--clear`) para que no reusen un módulo
 * ya transformado con otra variable de entorno.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const BACKEND = process.env.BACKEND_URL || 'https://clubsincronica-backend.onrender.com';

const target = (process.argv[2] || 'prod').toLowerCase();

const TARGETS = {
  local: {
    api: 'relative',
    out: 'dist-local',
    label: 'LOCAL (proxy con rutas relativas)',
  },
  prod: {
    api: BACKEND,
    out: 'dist',
    label: `PROD (API absoluta: ${BACKEND})`,
  },
};

if (!TARGETS[target]) {
  console.error(`Target inválido: "${target}". Usá "local" o "prod".`);
  process.exit(1);
}

const { api, out, label } = TARGETS[target];

console.log(`── Export web: ${label}`);
console.log(`   EXPO_PUBLIC_API_BASE_URL=${api}`);
console.log(`   salida: ${out}\n`);

const args = ['expo', 'export', '--platform', 'web', '--output-dir', out, '--clear'];
const child = spawn('npx', args, {
  cwd: ROOT,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    EXPO_PUBLIC_API_BASE_URL: api,
    // El host de la API tiene que estar en la allowlist CORS de Render.
    NODE_ENV: 'production',
  },
});

child.on('exit', (code) => {
  if (code === 0) {
    console.log(`\n✔ Export ${target} listo en ${out}/ (API: ${api})`);
  } else {
    console.error(`\n✘ Export falló (exit ${code})`);
  }
  process.exit(code ?? 1);
});
