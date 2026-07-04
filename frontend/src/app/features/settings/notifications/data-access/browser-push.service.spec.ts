import { TestBed } from '@angular/core/testing';

import { VAPID_PUBLIC_KEY } from '../../../../core/config/vapid-public-key';
import { BrowserPushSubscriptionService, urlBase64ToUint8Array } from './browser-push.service';

const PUBLIC_KEY = 'dGVzdA'; // url-safe base64 for "test"

interface MockPushManager {
  getSubscription: ReturnType<typeof vi.fn>;
  subscribe: ReturnType<typeof vi.fn>;
}

function fakeSubscription(endpoint: string) {
  return {
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: 'p256dh-value', auth: 'auth-value' } }),
    unsubscribe: vi.fn().mockResolvedValue(true),
  };
}

function configureService(publicKey = PUBLIC_KEY): BrowserPushSubscriptionService {
  TestBed.configureTestingModule({
    providers: [{ provide: VAPID_PUBLIC_KEY, useValue: publicKey }],
  });
  return TestBed.inject(BrowserPushSubscriptionService);
}

describe('Phase 26 browser push subscription service', () => {
  let pushManager: MockPushManager;
  const originals: Record<string, PropertyDescriptor | undefined> = {};

  const setGlobal = (key: string, value: unknown): void => {
    originals[key] ??= Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };

  const setPermission = (permission: NotificationPermission): void => {
    const notification = vi.fn() as unknown as { permission: NotificationPermission; requestPermission: () => Promise<NotificationPermission> };
    notification.permission = permission;
    notification.requestPermission = vi.fn().mockResolvedValue(permission);
    setGlobal('Notification', notification);
  };

  beforeEach(() => {
    pushManager = {
      getSubscription: vi.fn().mockResolvedValue(null),
      subscribe: vi.fn().mockResolvedValue(fakeSubscription('https://push-service.example/new')),
    };
    setGlobal('PushManager', class {});
    setPermission('granted');
    setGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Test)',
      serviceWorker: { ready: Promise.resolve({ pushManager }) },
    });
  });

  afterEach(() => {
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        Object.defineProperty(globalThis, key, descriptor);
      }
      delete originals[key];
    }
    vi.clearAllMocks();
    TestBed.resetTestingModule();
  });

  it('reports unsupported when PushManager is unavailable', () => {
    delete (globalThis as Record<string, unknown>)['PushManager'];
    const service = configureService();

    expect(service.getSupport()).toBe('unsupported-browser');
    expect(service.isSupported()).toBe(false);
  });

  it('reports missing-public-key when no VAPID public key is configured', () => {
    const service = configureService('');

    expect(service.getSupport()).toBe('missing-public-key');
  });

  it('reads the current permission state', () => {
    setPermission('denied');
    const service = configureService();

    expect(service.getPermission()).toBe('denied');
  });

  it('returns an existing subscription without creating a duplicate', async () => {
    pushManager.getSubscription.mockResolvedValue(fakeSubscription('https://push-service.example/existing'));
    const service = configureService();

    const result = await service.getExistingSubscription();

    expect(result?.endpoint).toBe('https://push-service.example/existing');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('creates a new subscription with the public key and userVisibleOnly', async () => {
    const service = configureService();

    const outcome = await service.subscribe();

    expect(outcome.status).toBe('subscribed');
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    const options = pushManager.subscribe.mock.calls[0][0] as {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    };
    expect(options.userVisibleOnly).toBe(true);
    expect(options.applicationServerKey).toEqual(urlBase64ToUint8Array(PUBLIC_KEY));
    if (outcome.status === 'subscribed') {
      expect(outcome.subscription).toEqual({
        endpoint: 'https://push-service.example/new',
        keys: { p256dh: 'p256dh-value', auth: 'auth-value' },
        userAgent: 'Mozilla/5.0 (Test)',
      });
    }
  });

  it('does not subscribe when permission is denied', async () => {
    setPermission('denied');
    const service = configureService();

    const outcome = await service.subscribe();

    expect(outcome.status).toBe('permission-denied');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('unsubscribes the current browser subscription when present', async () => {
    const subscription = fakeSubscription('https://push-service.example/existing');
    pushManager.getSubscription.mockResolvedValue(subscription);
    const service = configureService();

    const result = await service.unsubscribe();

    expect(result).toBe(true);
    expect(subscription.unsubscribe).toHaveBeenCalled();
  });

  it('converts a url-safe base64 VAPID key to a Uint8Array', () => {
    expect(Array.from(urlBase64ToUint8Array(PUBLIC_KEY))).toEqual(Array.from(new TextEncoder().encode('test')));
  });
});
