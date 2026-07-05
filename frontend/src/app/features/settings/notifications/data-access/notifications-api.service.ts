import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClient } from '../../../../core/api/api-client';
import {
  DeactivatePushSubscriptionResult,
  PushSubscriptionListResult,
  RegisterPushSubscriptionRequest,
  RegisterPushSubscriptionResult,
  SendTestNotificationRequest,
  SendTestNotificationResult,
} from '../notifications.models';

@Injectable({ providedIn: 'root' })
export class NotificationsApiService {
  private readonly api = inject(ApiClient);

  registerSubscription(
    request: RegisterPushSubscriptionRequest,
  ): Observable<RegisterPushSubscriptionResult> {
    return this.api.post<RegisterPushSubscriptionResult>('/push/subscriptions', request);
  }

  listSubscriptions(): Observable<PushSubscriptionListResult> {
    return this.api.get<PushSubscriptionListResult>('/push/subscriptions');
  }

  deactivateSubscription(subscriptionId: string): Observable<DeactivatePushSubscriptionResult> {
    return this.api.post<DeactivatePushSubscriptionResult>(
      `/push/subscriptions/${encodeURIComponent(subscriptionId)}/deactivate`,
      {},
    );
  }

  /** Temporary: sends a test notification to all of the account's active devices. */
  sendTestNotification(
    request: SendTestNotificationRequest,
  ): Observable<SendTestNotificationResult> {
    return this.api.post<SendTestNotificationResult>('/push/test', request);
  }
}
