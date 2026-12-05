/**
 * Caché en memoria de fotos de eventos (services/image-cache.ts).
 *
 * Cubre: roundtrip, TTL, cap LRU y invalidación. Se manipula `Date.now`
 * con spyOn (no fake timers) para no depender de la versión de Jest.
 */
import {
  getCachedImage,
  setCachedImage,
  invalidateImageCache,
  imageCacheSize,
  IMAGE_CACHE_TTL_MS,
  IMAGE_CACHE_MAX_ENTRIES,
} from '../services/image-cache';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

describe('image-cache', () => {
  let now: number;
  // Tipo estructural: las types de Jest de este repo no exportan SpyInstance.
  let dateSpy: { mockRestore(): void };

  beforeEach(() => {
    invalidateImageCache();
    now = Date.now();
    dateSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    dateSpy.mockRestore();
    invalidateImageCache();
  });

  it('guarda y devuelve la entrada con mime y buffer', () => {
    setCachedImage(1, 'image/jpeg', JPEG);

    const hit = getCachedImage(1);
    expect(hit).not.toBeNull();
    expect(hit!.mime).toBe('image/jpeg');
    expect(hit!.buffer).toBe(JPEG);
    expect(imageCacheSize()).toBe(1);
  });

  it('devuelve null para ids sin entrada', () => {
    expect(getCachedImage(123)).toBeNull();
  });

  it('expira exactamente al pasar el TTL', () => {
    setCachedImage(1, 'image/jpeg', JPEG);

    now += IMAGE_CACHE_TTL_MS - 1;
    expect(getCachedImage(1)).not.toBeNull();

    now += 2; // supera el TTL en 1 ms
    expect(getCachedImage(1)).toBeNull();
    expect(imageCacheSize()).toBe(0); // la entrada vencida se borra
  });

  it('respeta el cap: al superarlo evcciona la más vieja (LRU)', () => {
    const max = IMAGE_CACHE_MAX_ENTRIES;
    for (let i = 0; i < max; i++) setCachedImage(i, 'image/jpeg', JPEG);
    expect(imageCacheSize()).toBe(max);

    setCachedImage(999, 'image/jpeg', JPEG); // excede el cap
    expect(imageCacheSize()).toBe(max);
    expect(getCachedImage(0)).toBeNull(); // la primera entró se fue
    expect(getCachedImage(999)).not.toBeNull();
  });

  it('tocar una entrada la salva de la evicción (LRU de verdad)', () => {
    const max = IMAGE_CACHE_MAX_ENTRIES;
    for (let i = 0; i < max; i++) setCachedImage(i, 'image/jpeg', JPEG);

    expect(getCachedImage(0)).not.toBeNull(); // refresca el id 0
    setCachedImage(999, 'image/jpeg', JPEG);

    expect(getCachedImage(0)).not.toBeNull(); // sobrevivió
    expect(getCachedImage(1)).toBeNull();     // la segunda más vieja se fue
  });

  it('invalidate(id) borra sólo esa entrada; invalidate() borre todo', () => {
    setCachedImage(1, 'image/jpeg', JPEG);
    setCachedImage(2, 'image/jpeg', JPEG);

    invalidateImageCache(1);
    expect(getCachedImage(1)).toBeNull();
    expect(getCachedImage(2)).not.toBeNull();

    invalidateImageCache();
    expect(imageCacheSize()).toBe(0);
  });

  it('set de un id ya cacheado lo reemplaza sin duplicar', () => {
    setCachedImage(1, 'image/jpeg', JPEG);
    const otro = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    setCachedImage(1, 'image/png', otro);

    expect(imageCacheSize()).toBe(1);
    expect(getCachedImage(1)!.mime).toBe('image/png');
    expect(getCachedImage(1)!.buffer).toBe(otro);
  });
});
