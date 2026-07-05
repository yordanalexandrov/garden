import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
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
    getExistingSubscription: vi.fn(),
  };
  const notificationsApi = {
    listSubscriptions: vi.fn(),
    registerSubscription: vi.fn(),
    deactivateSubscription: vi.fn(),
    sendTestNotification: vi.fn(),
  };
  const dialog = { open: vi.fn() };

  beforeEach(() => {
    browserPush.getSupport.mockReturnValue('supported');
    browserPush.getPermission.mockReturnValue('default');
    browserPush.requestPermission.mockResolvedValue('granted');
    browserPush.subscribe.mockResolvedValue({ status: 'subscribed', subscription: SUBSCRIPTION_PAYLOAD });
    browserPush.unsubscribe.mockResolvedValue(true);
    browserPush.getExistingSubscription.mockResolvedValue(null);
    notificationsApi.listSubscriptions.mockReturnValue(of({ items: [] }));
    notificationsApi.registerSubscription.mockReturnValue(of({ registered: true }));
    notificationsApi.deactivateSubscription.mockReturnValue(of({ deactivated: true }));
    notificationsApi.sendTestNotification.mockReturnValue(of({ devices: 1, sent: 1, failed: 0 }));
    dialog.open.mockReturnValue({ afterClosed: () => of(undefined) });

    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        { provide: BrowserPushSubscriptionService, useValue: browserPush },
        { provide: NotificationsApiService, useValue: notificationsApi },
        { provide: MatDialog, useValue: dialog },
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

  it('deactivates a remote device without unsubscribing the local browser', async () => {
    // Local browser is subscribed to endpoint /local; the row being deactivated
    // is a different device (/remote).
    browserPush.getExistingSubscription.mockResolvedValue({
      endpoint: 'https://push-service.example/local',
      keys: { p256dh: 'p', auth: 'a' },
    });
    const remoteDevice = {
      id: 'sub-remote',
      endpoint: 'https://push-service.example/remote',
      isActive: true,
      createdAt: '2026-05-13T12:00:00.000Z',
    };
    notificationsApi.listSubscriptions.mockReturnValue(of({ items: [remoteDevice] }));
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();
    await fixture.whenStable();

    await fixture.componentInstance.deactivate(remoteDevice);
    fixture.detectChanges();

    expect(notificationsApi.deactivateSubscription).toHaveBeenCalledWith('sub-remote');
    expect(browserPush.unsubscribe).not.toHaveBeenCalled();
  });

  it('unsubscribes the local browser only when deactivating this device', async () => {
    browserPush.getExistingSubscription.mockResolvedValue({
      endpoint: 'https://push-service.example/local',
      keys: { p256dh: 'p', auth: 'a' },
    });
    const localDevice = {
      id: 'sub-local',
      endpoint: 'https://push-service.example/local',
      isActive: true,
      createdAt: '2026-05-13T12:00:00.000Z',
    };
    notificationsApi.listSubscriptions.mockReturnValue(of({ items: [localDevice] }));
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();
    await fixture.whenStable();

    await fixture.componentInstance.deactivate(localDevice);
    fixture.detectChanges();

    expect(notificationsApi.deactivateSubscription).toHaveBeenCalledWith('sub-local');
    expect(browserPush.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('reports enabled only when this device is registered, not when only another device is', async () => {
    browserPush.getPermission.mockReturnValue('granted');
    browserPush.getExistingSubscription.mockResolvedValue(null); // this browser not subscribed
    notificationsApi.listSubscriptions.mockReturnValue(
      of({
        items: [
          { id: 'sub-other', endpoint: 'https://push-service.example/other', isActive: true, createdAt: '2026-05-13T12:00:00.000Z' },
        ],
      }),
    );
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    // Another device is registered, but not this browser → not enabled here.
    expect(fixture.componentInstance.isEnabled()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('enabled on this device');
  });

  it('sends a test notification with the dialog result and reports the outcome', async () => {
    const request = { title: 'Тест', body: 'Здравей', type: 'schedule_occurrence' as const };
    dialog.open.mockReturnValue({ afterClosed: () => of(request) });
    notificationsApi.sendTestNotification.mockReturnValue(of({ devices: 2, sent: 2, failed: 0 }));
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();

    await fixture.componentInstance.openTestDialog();
    fixture.detectChanges();

    expect(notificationsApi.sendTestNotification).toHaveBeenCalledWith(request);
    expect(fixture.componentInstance.actionMessage()).toContain('2 / 2');
  });

  it('does not send a test notification when the dialog is dismissed', async () => {
    dialog.open.mockReturnValue({ afterClosed: () => of(undefined) });
    const fixture = TestBed.createComponent(NotificationSettingsPage);
    fixture.detectChanges();

    await fixture.componentInstance.openTestDialog();

    expect(notificationsApi.sendTestNotification).not.toHaveBeenCalled();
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
