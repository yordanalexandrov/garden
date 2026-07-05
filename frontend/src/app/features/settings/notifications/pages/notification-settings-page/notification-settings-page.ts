import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../../../../../core/errors/api-error';
import { mapApiError } from '../../../../../core/errors/api-error.mapper';
import { EmptyState } from '../../../../../shared/components/empty-state/empty-state';
import { LoadingIndicator } from '../../../../../shared/components/loading-indicator/loading-indicator';
import { PageHeader } from '../../../../../shared/components/page-header/page-header';
import { ApiErrorSummary } from '../../../../../shared/forms/api-error-summary/api-error-summary';
import { NotificationTestDialog } from '../../components/notification-test-dialog/notification-test-dialog';
import { BrowserPushSubscriptionService } from '../../data-access/browser-push.service';
import { NotificationsApiService } from '../../data-access/notifications-api.service';
import {
  BrowserPushSupport,
  NotificationPermissionState,
  PushSubscriptionListItem,
  RegisterPushSubscriptionRequest,
  SendTestNotificationRequest,
} from '../../notifications.models';

@Component({
  selector: 'app-notification-settings-page',
  imports: [
    ApiErrorSummary,
    DatePipe,
    EmptyState,
    LoadingIndicator,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    PageHeader,
  ],
  templateUrl: './notification-settings-page.html',
  styleUrl: './notification-settings-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationSettingsPage {
  readonly support = signal<BrowserPushSupport>('unsupported-browser');
  readonly permission = signal<NotificationPermissionState>('unsupported');
  readonly subscriptions = signal<readonly PushSubscriptionListItem[]>([]);
  readonly loadingList = signal(false);
  readonly listError = signal<ApiError | null>(null);
  readonly busy = signal(false);
  readonly actionMessage = signal<string | null>(null);
  /** Endpoint of this browser's current push subscription, if any. */
  readonly localEndpoint = signal<string | null>(null);

  readonly isSupported = computed(() => this.support() === 'supported');
  readonly isBlocked = computed(() => this.permission() === 'denied');
  readonly canEnable = computed(() => this.isSupported() && this.permission() !== 'denied' && !this.busy());
  /** True only when *this* device (its endpoint) is registered and permitted. */
  readonly isEnabled = computed(() => {
    const endpoint = this.localEndpoint();
    return (
      this.permission() === 'granted' &&
      endpoint !== null &&
      this.subscriptions().some((subscription) => subscription.endpoint === endpoint)
    );
  });

  readonly unsupportedReason = computed<string | null>(() => reasonCopy(this.support()));

  private readonly browserPush = inject(BrowserPushSubscriptionService);
  private readonly notificationsApi = inject(NotificationsApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);

  constructor() {
    this.refreshBrowserState();
    void this.syncLocalEndpoint();
    this.loadSubscriptions();
  }

  /** Re-reads browser support and permission (no side effects, no prompts). */
  refreshBrowserState(): void {
    this.support.set(this.browserPush.getSupport());
    this.permission.set(this.browserPush.getPermission());
  }

  /** Reads this browser's existing subscription endpoint (no prompt, no create). */
  private async syncLocalEndpoint(): Promise<void> {
    try {
      const existing = await this.browserPush.getExistingSubscription();
      this.localEndpoint.set(existing?.endpoint ?? null);
    } catch {
      this.localEndpoint.set(null);
    }
  }

  loadSubscriptions(): void {
    this.loadingList.set(true);
    this.listError.set(null);

    this.notificationsApi
      .listSubscriptions()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.subscriptions.set(result.items);
          this.loadingList.set(false);
        },
        error: (error: unknown) => {
          this.listError.set(mapApiError(error));
          this.loadingList.set(false);
        },
      });
  }

  /**
   * Explicit, user-initiated enable flow: request permission (only here),
   * create the browser subscription, then register it with the backend.
   */
  async enableNotifications(): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.actionMessage.set(null);

    try {
      const permission = await this.browserPush.requestPermission();
      this.permission.set(permission);

      if (permission !== 'granted') {
        this.actionMessage.set(
          permission === 'denied'
            ? 'Notifications are blocked in your browser. Enable them in browser settings to continue.'
            : 'Notification permission was not granted.',
        );
        return;
      }

      const outcome = await this.browserPush.subscribe();

      if (outcome.status !== 'subscribed') {
        this.actionMessage.set(outcomeCopy(outcome));
        return;
      }

      await this.registerSubscription(outcome.subscription);
    } finally {
      this.busy.set(false);
    }
  }

  /** Re-register a stale or missing browser subscription. */
  async reRegister(): Promise<void> {
    await this.enableNotifications();
  }

  async deactivate(subscription: PushSubscriptionListItem): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.actionMessage.set(null);

    try {
      await firstValueFrom(this.notificationsApi.deactivateSubscription(subscription.id));

      // Only unsubscribe this browser when the deactivated row is this device's
      // own subscription; deactivating another device must not disable this one.
      // Backend deactivation is authoritative; browser unsubscribe is best-effort.
      if (subscription.endpoint === this.localEndpoint()) {
        await this.browserPush.unsubscribe().catch(() => false);
        await this.syncLocalEndpoint();
      }

      this.loadSubscriptions();
    } catch (error) {
      this.actionMessage.set(mapApiError(error).message);
    } finally {
      this.busy.set(false);
    }
  }

  private async registerSubscription(subscription: RegisterPushSubscriptionRequest): Promise<void> {
    try {
      await firstValueFrom(this.notificationsApi.registerSubscription(subscription));
      // Track the just-registered endpoint as this device's local subscription.
      this.localEndpoint.set(subscription.endpoint);
      this.actionMessage.set('Notifications enabled on this device.');
      this.loadSubscriptions();
    } catch (error) {
      this.actionMessage.set(mapApiError(error).message);
    }
  }

  /**
   * Temporary developer tool: opens the test dialog and, on submit, sends the
   * notification to all of the account's active devices via the backend.
   */
  async openTestDialog(): Promise<void> {
    if (this.busy()) {
      return;
    }

    const dialogRef = this.dialog.open<
      NotificationTestDialog,
      undefined,
      SendTestNotificationRequest
    >(NotificationTestDialog);
    const request = await firstValueFrom(dialogRef.afterClosed());

    if (request === undefined) {
      return;
    }

    this.busy.set(true);
    this.actionMessage.set(null);

    try {
      const result = await firstValueFrom(this.notificationsApi.sendTestNotification(request));
      this.actionMessage.set(
        result.devices === 0
          ? 'Няма регистрирани устройства за този акаунт.'
          : `Изпратени: ${result.sent} / ${result.devices} устройства (грешки: ${result.failed}).`,
      );
    } catch (error) {
      this.actionMessage.set(mapApiError(error).message);
    } finally {
      this.busy.set(false);
    }
  }
}

function reasonCopy(support: BrowserPushSupport): string | null {
  switch (support) {
    case 'unsupported-browser':
      return 'This browser does not support push notifications.';
    case 'service-worker-unavailable':
      return 'A service worker is required for notifications and is not available here.';
    case 'missing-public-key':
      return 'Push notifications are not configured for this deployment.';
    case 'supported':
      return null;
  }
}

function outcomeCopy(
  outcome: Awaited<ReturnType<BrowserPushSubscriptionService['subscribe']>>,
): string {
  switch (outcome.status) {
    case 'permission-denied':
      return 'Notifications are blocked in your browser.';
    case 'unsupported':
      return reasonCopy(outcome.reason) ?? 'Push notifications are unavailable.';
    case 'error':
      return `Could not enable notifications: ${outcome.message}`;
    case 'subscribed':
      return 'Notifications enabled.';
  }
}
