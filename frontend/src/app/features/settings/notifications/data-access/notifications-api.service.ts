import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClient } from '../../../../core/api/api-client';
import {
  DeactivatePushSubscriptionResult,
  PushSubscriptionListResult,
  RegisterPushSubscriptionRequest,
  RegisterPushSubscriptionResult,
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
}
