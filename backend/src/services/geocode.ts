/**
 * Geocoding de direcciones con Nominatim (OpenStreetMap).
 *
 * Gratis y sin API key (a diferencia de Google). El patrón ya se usó en
 * `scripts/geocode-and-update-users.ts`. Google Maps se usa sólo para el
 * LINK y la imagen estática en el email; las coordenadas salen de acá.
 *
 * Nominatim pide máximo 1 request/segundo por uso; el endpoint de eventos
 * es de baja frecuencia (crear/editar un evento), así que está bien.
 */

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'ClubSincronica/1.0';

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
}

/**
 * Geocodifica una dirección y devuelve las coordenadas, o `null` si no se
 * encontró (o el servicio falló — nunca tiramos un error por esto).
 */
export async function geocodeAddress(address: string): Promise<GeoCoordinates | null> {
  const query = address?.trim();
  if (!query) return null;

  try {
    const url = `${NOMINATIM_URL}?format=json&limit=1&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      console.warn(`Geocoding: Nominatim respondió ${res.status} para "${query}"`);
      return null;
    }

    const results = (await res.json()) as Array<{ lat: string; lon: string }>;
    const first = results?.[0];
    if (!first) return null;

    const latitude = parseFloat(first.lat);
    const longitude = parseFloat(first.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

    return { latitude, longitude };
  } catch (error) {
    console.warn('Geocoding failed (non-fatal):', error);
    return null;
  }
}
