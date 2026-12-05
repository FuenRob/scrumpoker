import { generateSecureId, sanitizeUserId } from './validation';

export const STORAGE_KEYS = {
  USER_ID: 'scrumpoker_user_id',
  USERNAME: 'scrumpoker_username',
  AVATAR_COLOR: 'scrumpoker_avatar_color',
  IS_SPECTATOR: 'scrumpoker_is_spectator',
  RECENT_ROOMS: 'scrumpoker_recent_rooms',
  CRAB_MODE: 'scrumpoker_crab_mode',
  THEME: 'scrumpoker_theme',
};

export function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage restrictions (strict incognito, etc.)
  }
}

/**
 * Unique persistent user ID for session identification across page refreshes.
 */
export function getStoredUserId(): string {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.USER_ID);
    let id = sanitizeUserId(raw);
    if (!id) {
      id = `usr_${generateSecureId(16)}`;
      localStorage.setItem(STORAGE_KEYS.USER_ID, id);
    }
    return id;
  } catch {
    return `usr_${generateSecureId(16)}`;
  }
}

/**
 * Persistencia mediante localStorage:
 * Es la opción óptima para esta aplicación ya que es una SPA que se comunica
 * por WebSockets y no requiere enviar cabeceras Cookie en cada petición HTTP,
 * evitando sobrecarga innecesaria de red y problemas de expiración.
 */
export function getStoredUserName(): string {
  try {
    return (localStorage.getItem(STORAGE_KEYS.USERNAME) || '').trim();
  } catch {
    return '';
  }
}

/**
 * Borra la cookie heredada `scrumpoker_username` (versiones antiguas la usaban; hoy solo se usa
 * localStorage). El atributo `Secure` se envía siempre: en `localhost` y HTTPS el navegador lo
 * acepta; en HTTP plano la cookie heredada simplemente no se toca.
 */
export function clearLegacyUsernameCookie(): void {
  if (typeof document === 'undefined') return;
  document.cookie = 'scrumpoker_username=; path=/; max-age=0; SameSite=Lax; Secure';
}

export function setStoredUserName(name: string): void {
  const clean = name.trim();
  try {
    if (clean) {
      localStorage.setItem(STORAGE_KEYS.USERNAME, clean);
    } else {
      localStorage.removeItem(STORAGE_KEYS.USERNAME);
    }

    // Limpieza de cookie residual si existiese previamente
    if (typeof document !== 'undefined' && document.cookie.includes('scrumpoker_username=')) {
      clearLegacyUsernameCookie();
    }
  } catch {
    // Manejo de restricciones en navegadores (modo incógnito estricto, etc.)
  }
}

export function getStoredCrabMode(): boolean {
  try {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('crab') === '1' || params.get('crab') === 'true') {
        localStorage.setItem(STORAGE_KEYS.CRAB_MODE, 'true');
        return true;
      }
    }
    return localStorage.getItem(STORAGE_KEYS.CRAB_MODE) === 'true';
  } catch {
    return false;
  }
}

export function setStoredCrabMode(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(STORAGE_KEYS.CRAB_MODE, 'true');
    } else {
      localStorage.removeItem(STORAGE_KEYS.CRAB_MODE);
    }
  } catch {
    // Ignore storage restrictions
  }
}
