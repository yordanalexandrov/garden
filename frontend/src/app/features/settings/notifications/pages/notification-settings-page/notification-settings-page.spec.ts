import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of, throwError } from 'rxjs';

import { ApiError } from '../../../../../core/errors/api-error';
import { BrowserPushSubscriptionService } from '../../data-access/browser-push.service';
import { NotificationsApiService } from '../../data-access/notifications-api.service';
import { NotificationSettingsPage } from './notification-settings-page';

const SUBSCRIPTION_PAYLOAD = {
  endpoint: 'https://push-service.example/new',
  keys: { p256dh: 'p256dh-value', auth: 'auth-value' },
  userAgent: 'Mozilla/5.0 (Test)',
};

describe('Phase 26 notification settings page', () => {
  const browserPush = {
    getSupport: vi.fn(),
    getPermission: vi.fn(),
    requestPermission: vi.fn(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  };
  const notificationsApi = {
    listSubscriptions: vi.fn(),
    registerSubscription: vi.fn(),
    deactivateSubscription: vi.fn(),
  };

  beforeEach(() => {
    browserPush.getSupport.mockReturnValue('supported');
    browserPush.getPermission.mockReturnValue('default');
    browserPush.requestPermission.mockResolvedValue('granted');
    browserPush.subscribe.mockResolvedValue({ status: 'subscribed', subscription: SUBSCRIPTION_PAYLOAD });
    browserPush.unsubscribe.mockResolvedValue(true);
    notificationsApi.listSubscriptions.mockReturnValue(of({ items: [] }));
    notificationsApi.registerSubscription.mockReturnValue(of({ registered: true }));
    notificationsApi.deactivateSubscription.mockReturnValue(of({ deactivated: true }));

    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        { provide: BrowserPushSubscriptionService, useValue: browserPush },
        { provide: NotificationsApiService, useValue: notificationsApi },
      ],
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
  });

  it('renders an unsupported state without an enable action', () => {
    browserPush.getSupport.mockReturnValue('unsupported-browser');
    browserPush.getPermission.mockReturnValue('unsupported');
    const fixture = TestBed.createComponent(NotificationSettingsPage);

    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('This browser does not support push notifications.');
    const enableButton = (fixture.nativeElement as HTMLElement).querySelector('button[color="primary"]');
    expect(enableButton).toBeNull();
  });

  it('renders a blocked state when permission is denied', () => {
    browserPush.getPermission.mockReturnValue('denied');
    const fixture = TestBed.createComponent(NotificationSettingsPage);

    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Notifications blocked');
  });

  it('enables notifications through permission → browser subscription → backend register', async () => {
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();

    await fixture.componentInstance.enableNotifications();
    fixture.detectChanges();

    expect(browserPush.requestPermission).toHaveBeenCalledTimes(1);
    expect(browserPush.subscribe).toHaveBeenCalledTimes(1);
    expect(notificationsApi.registerSubscription).toHaveBeenCalledWith(SUBSCRIPTION_PAYLOAD);
    const body = notificationsApi.registerSubscription.mock.calls[0][0] as Record<string, unknown>;
    const trustedScopeField = ['account', 'Id'].join('');
    expect(body).not.toHaveProperty(trustedScopeField);
    // The list is refreshed after registration (initial load + refresh).
    expect(notificationsApi.listSubscriptions).toHaveBeenCalledTimes(2);
  });

  it('does not register when permission is refused', async () => {
    browserPush.requestPermission.mockResolvedValue('denied');
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();

    await fixture.componentInstance.enableNotifications();
    fixture.detectChanges();

    expect(browserPush.subscribe).not.toHaveBeenCalled();
    expect(notificationsApi.registerSubscription).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('blocked');
  });

  it('deactivates a registered device through the backend', async () => {
    notificationsApi.listSubscriptions.mockReturnValue(
      of({ items: [{ id: 'sub-1', endpoint: 'https://push-service.example/a', isActive: true, createdAt: '2026-05-13T12:00:00.000Z' }] }),
    );
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();

    await fixture.componentInstance.deactivate('sub-1');
    fixture.detectChanges();

    expect(notificationsApi.deactivateSubscription).toHaveBeenCalledWith('sub-1');
  });

  it('renders a canonical API error when the subscription list fails to load', () => {
    notificationsApi.listSubscriptions.mockReturnValue(
      throwError(() => new ApiError('EXTERNAL_SERVICE_ERROR', 'Could not load subscriptions.')),
    );
    const fixture = TestBed.createComponent(NotificationSettingsPage);

    fixture.detectChanges();

    expect(fixture.componentInstance.listError()?.code).toBe('EXTERNAL_SERVICE_ERROR');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Could not load subscriptions.');
  });
});
