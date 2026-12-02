export const Colors = {
  // microCósmos palette — temporada Verano 26/27
  primary: '#16293a',       // Cielo amanecer profundo
  primaryLight: '#2a4c60', // Cielo medio
  primaryDark: '#357188',  // Acento principal (logo)
  secondary: '#8f8b80',    // Tierra suave
  secondaryLight: '#99eef5', // Arcilla / clay
  accent: '#fdae93',        // Tierra / coral
  accentLight: '#f4c542',  // Luz maíz
  clay: '#99eef5',          // Arcilla (logo)
  deep: '#1d3e4b',          // Deep - noche informativa
  earth: '#fdae93',         // Earth - tono cálido
  clayPastel: '#afc6fe',    // Lila pastel (logo)
  violet: '#af8fb4',        // Violeta pastel (logo)
  gold: '#f4c542',          // Gold - mismo que accentLight
  goldLight: '#f8df8e',     // Gold claro (degradados)
  goldDark: '#c9a227',      // Gold profundo (bordes)
  textOnGold: '#16293a',    // Tinta sobre gold/pasteles
  ink: '#16293a',           // Tinta oscura (superficies claras)
  // Superficies de vidrio (tema oscuro microCósmos)
  surface: 'rgba(255, 255, 255, 0.08)',
  surfaceStrong: 'rgba(255, 255, 255, 0.13)',
  surfaceLight: 'rgba(255, 255, 255, 0.14)', // alias histórico
  surfaceBorder: 'rgba(255, 255, 255, 0.18)',
  // Paneles opacos: para modales/hojas donde el texto debe leerse bien.
  // `Colors.surface` es 8% de blanco: sirve para tarjetas sobre el gradiente,
  // pero como fondo de un pop-up queda casi transparente y confunde.
  panel: '#16293a',        // Hoja modal (primary opaco)
  panelElevated: '#1d3e4b', // Un tono más claro para inputs dentro del panel
  // Texto sobre superficies OSCURAS
  text: '#eef2f7',          // Texto principal
  textLight: '#c9ced8',     // Texto secundario
  textSecondary: '#c9ced8', // alias histórico (pantallas traídas de master)
  textMuted: '#9fb0bf',     // Texto terciario 
  textOnDark: '#eef2f7',
  textOnPrimary: '#ffffff', // Texto sobre primary (blanco)
  background: '#0f1a24',    // Fondo temporada
  white: '#FFFFFF',
  success: '#27756b',       // Verde oscuro para success (rellenos)
  successText: '#7fe3c4',   // Verde legible sobre fondo oscuro
  warning: '#d4a853',       // Ámbar warning
  error: '#b32611',         // Rojo error (rellenos)
  danger: '#ff9a85',        // Rojo legible sobre fondo oscuro (texto/iconos)
  info: '#357188',          // Info = primaryDark
  border: '#5d7d88',        // Border color
  shadow: 'rgba(22, 41, 58, 0.15)',
  overlay: 'rgba(22, 41, 58, 0.4)',
};

export const Gradients = {
  // microCósmos gradients — temporada Verano 26/27
  primary: ['#16293a', '#2a4c60'] as const,       // Cielo amanecer
  secondary: ['#8f8b80', '#99eef5'] as const,    // Tierra + clay
  accent: ['#357188', '#fdae93'] as const,        // Acento coral
  cream: ['#99eef5', '#fdae93'] as const,         // Clay gradient
  ocean: ['#16293a', '#357188'] as const,         // Deep to accent
  sage: ['#69b0d1', '#afc6fe'] as const,           // Mint-cielito
  coral: ['#fdae93', '#f4c542'] as const,          // Coral gradient
  mint: ['#99eef5', '#afc6fe'] as const,           // Mint pastel
  // Card effects
  purpleGreen: ['#af8fb4', '#99eef5'] as const,    // Violeta + clay
  glow: ['rgba(255, 255, 255, 0.3)', 'transparent'] as const,
  // Superficie de las "floating cards". Antes era un pastel claro
  // (clay/coral) y los textos de la paleta actual son claros: quedaban
  // ilegibles. Ahora es un gradiente night sky translúcido: mantiene el
  // efecto de vidrio y deja leer `Colors.text` encima.
  floating: ['rgba(42, 76, 96, 0.92)', 'rgba(29, 62, 75, 0.88)'] as const,
  // Background gradients
  //
  // DNR: el fondo de la app NO puede terminar en coral (#fdae93). Ese stop
  // venía de la paleta pastel pre-night-sky y en Android terminaba pintando
  // TODO el fondo del tab Perfil de coral (la web interpolaba bien).
  //
  // La causa: `expo-linear-gradient` en Android ABORTA el gradiente si
  // `colors.length !== locations.length`
  // (android/.../LinearGradientView.java -> drawGradient():
  //  `if (mColors == null || (mLocations != null && mColors.length != mLocations.length)) return;`)
  // y queda el shader degenerado, que pinta todo con el ÚLTIMO color.
  // Por eso: sólo tonos night sky y `locations` con el MISMO largo que
  // `colors` (en ConstellationBackground se derivan de la longitud).
  nightSky: ['#0f1a24', '#16293a', '#2a4c60', '#357188'] as const,
  galaxy: ['#16293a', '#357188', '#5d7d88'] as const,
  constellation: ['rgba(22, 41, 58, 0.8)', 'rgba(29, 62, 75, 0.4)', 'rgba(53, 113, 136, 0.2)'] as const,
};

export const TabThemes = {
  services: { headerGradient: ['#16293a', '#2a4c60'] as const, accentColor: '#fdae93' },
  messages: { headerGradient: ['#16293a', '#2a4c60'] as const, accentColor: '#afc6fe' },
  profile: { headerGradient: ['#16293a', '#2a4c60'] as const, accentColor: '#f4c542' },
  nearMe: { headerGradient: ['#16293a', '#2a4c60'] as const, accentColor: '#99eef5' },
};
