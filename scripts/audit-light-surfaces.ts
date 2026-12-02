#!/usr/bin/env tsx
/**
 * Auditoría + fix de superficies claras con texto claro (tema night sky).
 *
 * El problema: la paleta migró a tema oscuro (`Colors.text` = `#eef2f7`,
 * claro) pero muchas superficies quedaron de la era scaffold en blanco.
 * Card blanca + texto claro = ilegible.
 *
 * Qué hace este script:
 *  1. Parsea los `StyleSheet.create({...})` de cada .tsx de app/ y
 *     components/ (parser de llaves, sin AST).
 *  2. Parsea el JSX para saber qué <Text> vive dentro de qué contenedor
 *     (stack de tags, saltando strings y comentarios).
 *  3. Para cada <Text> calcula el FONDO EFECTIVO: el ancestro más
 *     cercano que tenga `backgroundColor` (no el más cercano "claro"),
 *     así un texto blanco sobre un botón `primary` dentro de una card
 *     blanca no se marca como falso positivo.
 *  4. Clasifica cada par:
 *       ILEGIBLE  → texto claro sobre fondo claro  (el bug)
 *       DARKTEXT  → texto oscuro sobre fondo claro  (se rompe al migrar)
 *  5. Con `--fix` migra los fondos claros a tokens night sky y reescribe
 *     los textos oscuros que quedaban tapados.
 *
 * Salida: exit 1 si queda algún caso ILEGIBLE (red de seguridad).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIRS = ['app', 'components'];

/* ── tokens ────────────────────────────────────────────────────────────── */
const SURFACE_TOKENS = {
  surface: 'Colors.surface',
  surfaceStrong: 'Colors.surfaceStrong',
  panel: 'Colors.panel',
  panelElevated: 'Colors.panelElevated',
};

/** Tokens de texto CLARO (legibles sobre superficie oscura). */
const LIGHT_TEXT = new Set([
  'Colors.text',
  'Colors.textLight',
  'Colors.textSecondary',
  'Colors.textMuted',
  'Colors.textOnDark',
  'Colors.white',
  'Colors.textOnPrimary',
]);

/** Tokens de texto OSCURO (legibles sobre superficie clara, ciegos en la oscura). */
const DARK_TEXT = new Set([
  'Colors.primary',
  'Colors.ink',
  'Colors.textOnGold',
]);

/**
 * Fondos que NO son "blancos" pero tampoco soportan texto claro:
 * el gris medio de la paleta (`#8f8b80`) da 3.03:1 con `Colors.text`.
 */
const MEDIUM_BG = new Set(['Colors.secondary']);

/**
 * Fondos OSCUROS: si el texto encima es oscuro (`Colors.primary`, `Colors.ink`),
 * tampoco se lee. Es el caso inverso al que buscaba el auditor original
 * y aparece cuando una superficie clara pasa a `Colors.surface` y el texto
 * se queda con el color que tenía para el fondo blanco.
 */
const DARK_BG = new Set([
  'Colors.surface',
  'Colors.surfaceStrong',
  'Colors.surfaceLight',
  'Colors.panel',
  'Colors.panelElevated',
  'Colors.primary',
  'Colors.primaryLight',
  'Colors.deep',
  'Colors.background',
  'Colors.ink',
]);

/**
 * Overrides explícitos por nombre de estilo (ganan sobre las heurísticas).
 * Se fueron nutriendo con los casos reales del repo.
 */
const SURFACE_OVERRIDES: Record<string, string> = {
  // Dots de indicador de galería: van sobre la foto, no sobre el tema.
  imageIndicatorActive: 'Colors.white',
  imageIndicatorDotActive: 'Colors.white',
  // Inputs: necesitan opacidad o el placeholder se pierde.
  input: 'Colors.panel',
  textArea: 'Colors.panel',
  inputWithIcon: 'Colors.panel',
  // Superficies de contenido: se transparentan al gradiente night sky.
  card: 'Colors.surface',
  typeCard: 'Colors.surface',
  categoryChip: 'Colors.surface',
  reviewCard: 'Colors.surface',
  scheduleSection: 'Colors.surface',
  navButton: 'Colors.surface',
  itemCard: 'Colors.surface',
  accountCard: 'Colors.surface',
  instructionsContainer: 'Colors.surface',
  dateChip: 'Colors.surface',
  bookingFooter: 'Colors.surface',
  infoCard: 'Colors.surface',
  statItem: 'Colors.surface',
  statCard: 'Colors.surface',
  quickActionCard: 'Colors.surface',
  // Botón de acción principal: destaca con borde, no con fondo claro.
  addNewButton: 'Colors.panel',
  saveBtn: 'Colors.primary',
  bookBtn: 'Colors.primary',
  payMpBtn: 'Colors.primary',
  // Chips y etiquetas: un punto por encima del fondo.
  categoryTag: 'Colors.surfaceStrong',
  dayTag: 'Colors.surfaceStrong',
  chip: 'Colors.surfaceStrong',
  typeChip: 'Colors.surfaceStrong',
  toggleButton: 'Colors.surfaceStrong',
};

/** Overrides de color de texto para casos que la heurística no resuelve. */
const TEXT_OVERRIDES: Record<string, string> = {
  // Precios: el acento dorado es el token de "dinero" de la paleta.
  itemPrice: 'Colors.gold',
  totalPrice: 'Colors.gold',
  price: 'Colors.gold',
  amount: 'Colors.gold',
  // Botones primarios: texto claro sobre `Colors.primary`.
  payButtonText: 'Colors.white',
  bookBtnText: 'Colors.white',
  saveBtnText: 'Colors.white',
};

/* ── helpers ───────────────────────────────────────────────────────────── */

/** ¿El fondo es oscuro? (no soporta texto oscuro encima) */
function isDarkBg(value: string): boolean {
  const v = value.trim();
  if (DARK_BG.has(colorKey(v))) return true;
  // `Colors.primary + '30'`, `Colors.deep + '40'`: sigue siendo oscuro.
  if (/^Colors\.(primary|primaryLight|deep|background|ink)\s*\+\s*['"][0-9a-fA-F]{2}['"]$/.test(v)) {
    return true;
  }
  return false;
}

/** ¿El fondo soporta texto claro? (blanco, pastel o gris medio) */
function isLightBg(value: string): boolean {
  const v = value.trim();
  if (/^Colors\.white$/.test(v)) return true;
  if (/^Colors\.white\s*\+\s*['"][0-9a-fA-F]{2}['"]$/.test(v)) return true;
  if (/^['"]#fff['"]$/i.test(v)) return true;
  if (/^['"]#ffffff['"]$/i.test(v)) return true;
  if (/^['"]rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[\d.]+\s*\)/i.test(v)) return true;
  if (MEDIUM_BG.has(colorKey(v))) return true;
  // `Colors.secondary + '25'`: el gris medio con alpha sigue siendo claro.
  if (/^Colors\.secondary\s*\+\s*['"][0-9a-fA-F]{2}['"]$/.test(v)) return true;
  return false;
}

/** Extrae la opacidad de un rgba(255,255,255,X). null si no aplica. */
function extractAlpha(value: string): number | null {
  const m = value.match(/rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([\d.]+)\s*\)/i);
  if (m) return parseFloat(m[1]);
  const hex = value.match(/^Colors\.white\s*\+\s*['"]([0-9a-fA-F]{2})['"]$/);
  if (hex) return parseInt(hex[1], 16) / 255;
  return null;
}

/** Clave de comparación de un valor de color (normaliza comillas/espacios). */
function colorKey(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '');
}

function isLightText(value: string): boolean {
  return LIGHT_TEXT.has(colorKey(value));
}

function isDarkText(value: string): boolean {
  return DARK_TEXT.has(colorKey(value));
}

/**
 * Decide el token night sky destino de una superficie clara.
 * La heurística usa el nombre del estilo: inputs y hojas modales necesitan
 * opacidad; cards y chips se transparentan al gradiente.
 */
function targetToken(styleName: string, rawValue: string): string {
  const override = SURFACE_OVERRIDES[styleName];
  if (override) return override;

  const n = styleName.toLowerCase();
  const alpha = extractAlpha(rawValue);

  // El gris medio de la paleta (`Colors.secondary`) no es opaco pero tampoco
  // soporta texto claro: 3.03:1. Se comporta como una superficie clara.
  if (MEDIUM_BG.has(colorKey(rawValue)) || /^Colors\.secondary\s*\+/.test(rawValue.trim())) {
    return /modal|sheet|panel|overlay/.test(n)
      ? SURFACE_TOKENS.panel
      : SURFACE_TOKENS.surfaceStrong;
  }

  if (alpha !== null) {
    if (alpha >= 0.5) return SURFACE_TOKENS.panel;
    if (alpha >= 0.1) return SURFACE_TOKENS.surfaceStrong;
    return SURFACE_TOKENS.surface;
  }

  if (/input|field|textarea|modal|sheet|popup|dropdown|overlay|drawer/.test(n)) {
    return SURFACE_TOKENS.panel;
  }
  if (/chip|tag|pill|badge|step/.test(n)) {
    return SURFACE_TOKENS.surfaceStrong;
  }
  if (/button|btn|action|cta|primary|submit|save|book|pay/.test(n)) {
    return SURFACE_TOKENS.panel;
  }
  return SURFACE_TOKENS.surface;
}

/** Color de texto claro equivalente cuando el texto era oscuro. */
function accentFor(styleName: string): string {
  const override = TEXT_OVERRIDES[styleName];
  if (override) return override;
  const n = styleName.toLowerCase();
  if (/price|amount|cost|total/.test(n)) return 'Colors.gold';
  if (/btn|button|badge|caret/.test(n)) return 'Colors.white';
  if (/date|time|when/.test(n)) return 'Colors.clay';
  return 'Colors.clay';
}

/* ── parser de StyleSheet ──────────────────────────────────────────────── */

type StyleEntry = {
  name: string;
  line: number;
  body: string;
  bodyStart: number;
  bodyEnd: number;
  props: Record<string, string>;
  propOffsets: Record<string, { start: number; end: number }>;
};

function findMatching(src: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (c === openCh) depth++;
    else if (c === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lineOf(src: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx; i++) if (src[i] === '\n') line++;
  return line;
}

function parseStyles(src: string): { entries: StyleEntry[] } {
  const entries: StyleEntry[] = [];

  const re = /StyleSheet\.create\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const braceIdx = src.indexOf('{', m.index);
    if (braceIdx === -1) continue;
    const closeIdx = findMatching(src, braceIdx, '{', '}');
    if (closeIdx === -1) continue;

    let i = braceIdx + 1;
    while (i < closeIdx) {
      const entryMatch = /^\s*([A-Za-z_$][\w$]*)\s*:\s*\{/gm;
      entryMatch.lastIndex = i;
      const em = entryMatch.exec(src);
      if (!em || em.index >= closeIdx) break;

      const name = em[1];
      const bodyStart = src.indexOf('{', em.index);
      const bodyEnd = findMatching(src, bodyStart, '{', '}');
      if (bodyEnd === -1 || bodyEnd > closeIdx) break;

      const body = src.slice(bodyStart + 1, bodyEnd);
      const props: StyleEntry['props'] = {};
      const propOffsets: StyleEntry['propOffsets'] = {};

      const propRe = /(backgroundColor|color|borderColor|shadowColor)\s*:\s*([^,\n}]+)/g;
      let pm: RegExpExecArray | null;
      while ((pm = propRe.exec(body))) {
        const value = pm[2].trim();
        props[pm[1]] = value;
        const start = bodyStart + 1 + pm.index + pm[0].indexOf(value);
        propOffsets[pm[1]] = { start, end: start + value.length };
      }

      entries.push({
        name,
        line: lineOf(src, em.index),
        body,
        bodyStart,
        bodyEnd,
        props,
        propOffsets,
      });

      i = bodyEnd + 1;
      while (i < closeIdx && src[i] !== ',') i++;
      i++;
    }
  }

  return { entries };
}

/* ── parser de JSX (stack de contenedores) ─────────────────────────────── */

type TextUse = {
  styleName: string | null;
  ancestors: string[];
  line: number;
};

function parseJsxTexts(src: string): TextUse[] {
  const uses: TextUse[] = [];
  const stack: string[][] = [];
  let i = 0;
  const len = src.length;

  const stylesIn = (attrs: string): string[] => {
    const out: string[] = [];
    const re = /styles\.([A-Za-z_$][\w$]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(attrs))) out.push(m[1]);
    return out;
  };

  while (i < len) {
    const c = src[i];

    if (c === '/' && src[i + 1] === '/') {
      while (i < len && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < len) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) break;
        i++;
      }
      i++;
      continue;
    }

    if (c === '<') {
      if (src[i + 1] === '/') {
        const gt = src.indexOf('>', i);
        if (gt === -1) break;
        stack.pop();
        i = gt + 1;
        continue;
      }

      const tagMatch = /^<([A-Za-z][\w.]*)/.exec(src.slice(i, i + 80));
      if (!tagMatch) {
        i++;
        continue;
      }
      const tag = tagMatch[1];

      let j = i + tagMatch[0].length;
      let depthBrace = 0;
      let selfClosing = false;
      while (j < len) {
        const ch = src[j];
        if (ch === '"' || ch === "'" || ch === '`') {
          const q = ch;
          j++;
          while (j < len) {
            if (src[j] === '\\') {
              j += 2;
              continue;
            }
            if (src[j] === q) break;
            j++;
          }
          j++;
          continue;
        }
        if (ch === '{') {
          depthBrace++;
          j++;
          continue;
        }
        if (ch === '}') {
          depthBrace--;
          j++;
          continue;
        }
        if (ch === '>' && depthBrace === 0) {
          selfClosing = src[j - 1] === '/';
          break;
        }
        j++;
      }
      const attrs = src.slice(i + tagMatch[0].length, j);
      const applied = stylesIn(attrs);

      if (tag === 'Text') {
        uses.push({
          styleName: applied[0] ?? null,
          ancestors: stack.flat(),
          line: lineOf(src, i),
        });
      }

      if (!selfClosing) stack.push(applied);
      i = j + 1;
      continue;
    }

    i++;
  }

  return uses;
}

/* ── modelo de superficies ─────────────────────────────────────────────── */

type Surface = {
  name: string;
  bg: string;
  line: number;
};

type Finding = {
  file: string;
  line: number;
  surface: string;
  bg: string;
  text: string;
  textColor: string;
  kind: 'ILEGIBLE' | 'DARKTEXT';
};

/**
 * Empareja cada superficie con sus estilos de texto asociados por convención
 * de nombre (`foo` -> `fooText`, `fooTitle`, `fooLabel`, ...).
 *
 * El stack del JSX no alcanza cuando el `<Text>` es hermano del `<View>`
 * con fondo (o cuando el texto vive dentro de un `<TouchableOpacity>`
 * que sí tiene el fondo pero cuyo ancestro con `backgroundColor` es otro).
 * Esta regla por nombre cubre ese hueco.
 */
const TEXT_SUFFIXES = [
  'Text',
  'Title',
  'Label',
  'Subtext',
  'Subtitle',
  'Description',
  'Caption',
  'Placeholder',
  'Value',
  'Name',
  'Hint',
  'Sub',
  'Note',
  'Price',
  'Count',
  'Number',
  'Badge',
  'ButtonText',
  'BtnText',
  'Item',
  'Info',
  'Slot',
  'Preview',
  'Summary',
  'Type',
  'Date',
  'Category',
  'Status',
  'Action',
  'Chip',
  'Tag',
  'Role',
  'Email',
  'Location',
  'Rating',
  'Meta',
  'Amount',
  'Total',
  'Duration',
  'Schedule',
  'Amenity',
  'Header',
  'Row',
];

function childTextStyles(surfaceName: string, allNames: string[]): string[] {
  const out: string[] = [];
  for (const suffix of TEXT_SUFFIXES) {
    const candidate = surfaceName + suffix;
    if (allNames.includes(candidate)) out.push(candidate);
  }
  return out;
}

function analyze(src: string) {
  const { entries } = parseStyles(src);
  const texts = parseJsxTexts(src);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const allNames = entries.map((e) => e.name);

  const surfaces: Surface[] = entries
    .filter((e) => e.props.backgroundColor && isLightBg(e.props.backgroundColor))
    .map((e) => ({
      name: e.name,
      bg: e.props.backgroundColor!,
      line: e.line,
    }));

  const findings: Finding[] = [];
  const seen = new Set<string>();

  const report = (
    use: TextUse,
    textEntry: StyleEntry,
    textColor: string,
    effective: { name: string; bg: string },
    kind: Finding['kind']
  ) => {
    const key = `${use.styleName}|${effective.name}|${kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      file: '',
      line: use.line,
      surface: effective.name,
      bg: effective.bg,
      text: textEntry.name,
      textColor,
      kind,
    });
  };

  for (const use of texts) {
    if (!use.styleName) continue;
    const textEntry = byName.get(use.styleName);
    if (!textEntry) continue;
    const textColor = textEntry.props.color;
    if (!textColor) continue;

    // FONDO EFECTIVO: el ancestro más cercano (más interno) con fondo.
    let effective: { name: string; bg: string } | null = null;
    for (let i = use.ancestors.length - 1; i >= 0; i--) {
      const anc = byName.get(use.ancestors[i]);
      if (anc?.props.backgroundColor) {
        effective = { name: anc.name, bg: anc.props.backgroundColor };
        break;
      }
    }
    if (!effective) continue;

    // A) Texto claro sobre fondo claro → ilegible.
    if (isLightText(textColor) && isLightBg(effective.bg)) {
      report(use, textEntry, textColor, effective, 'ILEGIBLE');
      continue;
    }

    // B) Texto oscuro sobre fondo oscuro → ilegible (el inverso: una card
    //    que pasó a `Colors.surface` y dejó su texto en `Colors.primary`).
    if (isDarkText(textColor) && isDarkBg(effective.bg)) {
      report(use, textEntry, textColor, effective, 'DARKTEXT');
      continue;
    }

    // C) Texto oscuro sobre fondo claro → se rompe al migrar el fondo.
    if (isDarkText(textColor) && isLightBg(effective.bg)) {
      report(use, textEntry, textColor, effective, 'DARKTEXT');
    }
  }

  // D) Regla por nombre: cubre el caso en que el <Text> es hermano del
  //    <View> con fondo y el stack del JSX no los relaciona.
  for (const surface of surfaces) {
    for (const childName of childTextStyles(surface.name, allNames)) {
      const child = byName.get(childName)!;
      const childColor = child.props.color;
      if (!childColor) continue;
      if (isLightText(childColor)) {
        findings.push({
          file: '',
          line: child.line,
          surface: surface.name,
          bg: surface.bg,
          text: child.name,
          textColor: childColor,
          kind: 'ILEGIBLE',
        });
      }
    }
  }

  // E) Textos oscuros sobre superficies OSCURAS emparejadas por nombre.
  for (const entry of entries) {
    if (!entry.props.backgroundColor) continue;
    if (!isDarkBg(entry.props.backgroundColor)) continue;
    for (const childName of childTextStyles(entry.name, allNames)) {
      const child = byName.get(childName)!;
      const childColor = child.props.color;
      if (!childColor || !isDarkText(childColor)) continue;
      findings.push({
        file: '',
        line: child.line,
        surface: entry.name,
        bg: entry.props.backgroundColor,
        text: child.name,
        textColor: childColor,
        kind: 'DARKTEXT',
      });
    }
  }

  return { entries, surfaces, findings, byName };
}

/* ── fix ───────────────────────────────────────────────────────────────── */

function fixFile(file: string): { changed: number; notes: string[] } {
  let src = fs.readFileSync(file, 'utf8');
  const { entries, surfaces, findings, byName } = analyze(src);
  if (!surfaces.length && !findings.length) return { changed: 0, notes: [] };

  // Textos que hay que aclarar: los oscuros que viven sobre una superficie clara.
  const darkTextsToFix = new Set(
    findings.filter((f) => f.kind === 'DARKTEXT').map((f) => f.text)
  );

  const edits: { start: number; end: number; replacement: string; note: string }[] = [];

  for (const surface of surfaces) {
    const entry = byName.get(surface.name)!;
    const off = entry.propOffsets.backgroundColor;
    if (!off) continue;
    const token = targetToken(entry.name, entry.props.backgroundColor!);
    edits.push({
      start: off.start,
      end: off.end,
      replacement: token,
      note: `${entry.name}: ${entry.props.backgroundColor} -> ${token}`,
    });
  }

  for (const entry of entries) {
    if (!darkTextsToFix.has(entry.name)) continue;
    const off = entry.propOffsets.color;
    if (!off) continue;
    const replacement = accentFor(entry.name);
    edits.push({
      start: off.start,
      end: off.end,
      replacement,
      note: `${entry.name}: ${entry.props.color} -> ${replacement}`,
    });
  }

  edits.sort((a, b) => b.start - a.start);
  const notes: string[] = [];
  for (const edit of edits) {
    src = src.slice(0, edit.start) + edit.replacement + src.slice(edit.end);
    notes.push(edit.note);
  }

  if (edits.length) fs.writeFileSync(file, src, 'utf8');
  return { changed: edits.length, notes };
}

/* ── main ──────────────────────────────────────────────────────────────── */

const shouldFix = process.argv.includes('--fix');
const files = DIRS.flatMap((d) => walk(path.join(ROOT, d)));

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // `_archive/` es código muerto: no es parte del árbol de rutas de
      // expo-router y no se compila para la app.
      if (entry.name.startsWith('_')) continue;
      walk(full, out);
    } else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

let totalIllegible = 0;
let totalDark = 0;

for (const file of files) {
  const rel = path.relative(ROOT, file);

  if (shouldFix) {
    const { changed, notes } = fixFile(file);
    if (changed) {
      console.log(`\n✎ ${rel}`);
      notes.forEach((n) => console.log(`    ${n}`));
    }
    continue;
  }

  const src = fs.readFileSync(file, 'utf8');
  const { findings } = analyze(src);
  if (!findings.length) continue;

  const illegible = findings.filter((f) => f.kind === 'ILEGIBLE');
  const dark = findings.filter((f) => f.kind === 'DARKTEXT');
  totalIllegible += illegible.length;
  totalDark += dark.length;

  console.log(`\n── ${rel}`);
  for (const f of illegible) {
    console.log(`   ILEGIBLE  línea ${f.line}: <${f.text}> (${f.textColor}) sobre <${f.surface}> (${f.bg})`);
  }
  for (const f of dark) {
    console.log(`   DARKTEXT  línea ${f.line}: <${f.text}> (${f.textColor}) sobre <${f.surface}> (${f.bg})`);
  }
}

if (shouldFix) {
  console.log('\n✔ fix aplicado. Vuelve a correr sin --fix para verificar.');
  process.exit(0);
}

console.log(`\n═══ ILEGIBLE: ${totalIllegible} · DARKTEXT: ${totalDark}`);
process.exit(totalIllegible > 0 ? 1 : 0);
