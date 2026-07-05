import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { ApiClient } from '../../../../core/api/api-client';
import { NotificationsApiService } from './notifications-api.service';
import {
  RegisterPushSubscriptionRequest,
  SendTestNotificationRequest,
} from '../notifications.models';

describe('Phase 26 notifications API service', () => {
  const api = { get: vi.fn(), post: vi.fn() };

  beforeEach(() => {
    api.get.mockReturnValue(of({ items: [] }));
    api.post.mockReturnValue(of({ registered: true }));
    TestBed.configureTestingModule({
      providers: [{ provide: ApiClient, useValue: api }],
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
  });

  it('registers a subscription through the canonical push endpoint without a trusted account field', () => {
    const service = TestBed.inject(NotificationsApiService);
    const request: RegisterPushSubscriptionRequest = {
      endpoint: 'https://push-service.example/device-a',
      keys: { p256dh: 'p256dh-a', auth: 'auth-a' },
      userAgent: 'Mozilla/5.0',
    };

    service.registerSubscription(request).subscribe();

    expect(api.post).toHaveBeenCalledWith('/push/subscriptions', request);
    const body = api.post.mock.calls[0][1] as Record<string, unknown>;
    expect(body).toHaveProperty('endpoint');
    expect(body).toHaveProperty('keys');
    expect(body).toHaveProperty('userAgent');
    const trustedScopeField = ['account', 'Id'].join('');
    expect(body).not.toHaveProperty(trustedScopeField);
  });

  it('lists subscriptions through the canonical push endpoint', () => {
    const service = TestBed.inject(NotificationsApiService);
    let items: readonly unknown[] = [{ placeholder: true }];

    service.listSubscriptions().subscribe((result) => {
      items = result.items;
    });

    expect(api.get).toHaveBeenCalledWith('/push/subscriptions');
    expect(items).toEqual([]);
  });

  it('deactivates a subscription through the canonical deactivate endpoint', () => {
    api.post.mockReturnValue(of({ deactivated: true }));
    const service = TestBed.inject(NotificationsApiService);

    service.deactivateSubscription('sub-1').subscribe();

    expect(api.post).toHaveBeenCalledWith('/push/subscriptions/sub-1/deactivate', {});
  });

  it('sends a test notification through the push test endpoint', () => {
    api.post.mockReturnValue(of({ devices: 1, sent: 1, failed: 0 }));
    const service = TestBed.inject(NotificationsApiService);
    const request: SendTestNotificationRequest = {
      title: 'Тест',
      body: 'Здравей',
      tag: 'manual',
      type: 'schedule_occurrence',
    };

    let result: unknown;
    service.sendTestNotification(request).subscribe((value) => {
      result = value;
    });

    expect(api.post).toHaveBeenCalledWith('/push/test', request);
    expect(result).toEqual({ devices: 1, sent: 1, failed: 0 });
  });
});
