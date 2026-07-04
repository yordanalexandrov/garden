import { InjectionToken, inject } from '@angular/core';

import { FRONTEND_ENVIRONMENT } from './frontend-environment';

/**
 * Frontend-safe VAPID public key used only for browser push subscription.
 * Empty string means push is not configured for this deployment (notifications
 * are optional). The VAPID private key is backend-only and never exposed here.
 */
export const VAPID_PUBLIC_KEY = new InjectionToken<string>('VapidPublicKey', {
  providedIn: 'root',
  factory: () => inject(FRONTEND_ENVIRONMENT).vapidPublicKey?.trim() ?? '',
});
