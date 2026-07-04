import { Injectable, inject } from '@angular/core';

import { VAPID_PUBLIC_KEY } from '../../../../core/config/vapid-public-key';
import {
  BrowserPushSupport,
  BrowserSubscriptionOutcome,
  NotificationPermissionState,
  RegisterPushSubscriptionRequest,
} from '../notifications.models';

/**
 * Thin, testable wrapper around the browser Notification / Service Worker /
 * PushManager APIs. It only collects a browser `PushSubscription`; it never
 * calls the backend and never schedules reminders. Backend registration is the
 * caller's job (through `NotificationsApiService`).
 */
@Injectable({ providedIn: 'root' })
export class BrowserPushSubscriptionService {
  private readonly vapidPublicKey = inject(VAPID_PUBLIC_KEY);

  getSupport(): BrowserPushSupport {
    if (typeof Notification === 'undefined' || typeof PushManager === 'undefined' || !this.hasServiceWorker()) {
      return 'unsupported-browser';
    }

    if (this.vapidPublicKey.length === 0) {
      return 'missing-public-key';
    }

    return 'supported';
  }

  isSupported(): boolean {
    return this.getSupport() === 'supported';
  }

  getPermission(): NotificationPermissionState {
    if (typeof Notification === 'undefined') {
      return 'unsupported';
    }

    return Notification.permission;
  }

  async requestPermission(): Promise<NotificationPermissionState> {
    if (typeof Notification === 'undefined') {
      return 'unsupported';
    }

    return Notification.requestPermission();
  }

  async getExistingSubscription(): Promise<RegisterPushSubscriptionRequest | null> {
    if (!this.hasServiceWorker()) {
      return null;
    }

    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    return subscription === null ? null : this.toRegisterRequest(subscription);
  }

  async subscribe(): Promise<BrowserSubscriptionOutcome> {
    const support = this.getSupport();

    if (support !== 'supported') {
      return { status: 'unsupported', reason: support };
    }

    if (this.getPermission() === 'denied') {
      return { status: 'permission-denied' };
    }

    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(this.vapidPublicKey) as BufferSource,
        }));

      return { status: 'subscribed', subscription: this.toRegisterRequest(subscription) };
    } catch (error) {
      if (this.getPermission() === 'denied') {
        return { status: 'permission-denied' };
      }

      return { status: 'error', message: toErrorMessage(error) };
    }
  }

  async unsubscribe(): Promise<boolean> {
    if (!this.hasServiceWorker()) {
      return false;
    }

    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    if (subscription === null) {
      return false;
    }

    return subscription.unsubscribe();
  }

  private toRegisterRequest(subscription: PushSubscription): RegisterPushSubscriptionRequest {
    const json = subscription.toJSON();
    const keys = json.keys ?? {};
    const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent;

    return {
      endpoint: json.endpoint ?? subscription.endpoint,
      keys: {
        p256dh: keys['p256dh'] ?? '',
        auth: keys['auth'] ?? '',
      },
      ...(userAgent.length > 0 ? { userAgent } : {}),
    };
  }

  private hasServiceWorker(): boolean {
    return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  }
}

/**
 * Converts a URL-safe base64 VAPID public key into the `Uint8Array` that
 * `PushManager.subscribe` expects as `applicationServerKey`.
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return 'Unknown push subscription error';
}
