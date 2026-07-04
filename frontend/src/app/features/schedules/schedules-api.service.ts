import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClient } from '../../core/api/api-client';
import { buildQueryParams } from '../../core/api/query-params';
import {
  CreateScheduleRequest,
  ListSchedulesFilters,
  ScheduleDetail,
  ScheduleOccurrenceDetail,
  SchedulesPage,
  SnoozeType,
} from './schedules.models';

@Injectable({ providedIn: 'root' })
export class SchedulesApiService {
  private readonly api = inject(ApiClient);

  list(filters: ListSchedulesFilters = {}): Observable<SchedulesPage> {
    return this.api.get<SchedulesPage>('/schedules', {
      params: buildQueryParams(filters),
    });
  }

  create(request: CreateScheduleRequest): Observable<ScheduleDetail> {
    return this.api.post<ScheduleDetail>('/schedules', request);
  }

  get(scheduleId: string): Observable<ScheduleDetail> {
    return this.api.get<ScheduleDetail>(`/schedules/${encodeURIComponent(scheduleId)}`);
  }

  pause(scheduleId: string): Observable<ScheduleDetail> {
    return this.api.post<ScheduleDetail>(`/schedules/${encodeURIComponent(scheduleId)}/pause`, {});
  }

  resume(scheduleId: string): Observable<ScheduleDetail> {
    return this.api.post<ScheduleDetail>(`/schedules/${encodeURIComponent(scheduleId)}/resume`, {});
  }

  archive(scheduleId: string): Observable<ScheduleDetail> {
    return this.api.post<ScheduleDetail>(`/schedules/${encodeURIComponent(scheduleId)}/archive`, {});
  }

  getOccurrence(occurrenceId: string): Observable<ScheduleOccurrenceDetail> {
    return this.api.get<ScheduleOccurrenceDetail>(
      `/schedule-occurrences/${encodeURIComponent(occurrenceId)}`,
    );
  }

  snoozeOccurrence(occurrenceId: string, type: SnoozeType): Observable<ScheduleOccurrenceDetail> {
    return this.api.post<ScheduleOccurrenceDetail>(
      `/schedule-occurrences/${encodeURIComponent(occurrenceId)}/snooze`,
      { type },
    );
  }

  discardOccurrence(occurrenceId: string): Observable<ScheduleOccurrenceDetail> {
    return this.api.post<ScheduleOccurrenceDetail>(
      `/schedule-occurrences/${encodeURIComponent(occurrenceId)}/discard`,
      {},
    );
  }
}
