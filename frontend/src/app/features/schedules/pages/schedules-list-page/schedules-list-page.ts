import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatOptionModule } from '@angular/material/core';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';

import { ApiError } from '../../../../core/errors/api-error';
import { mapApiError } from '../../../../core/errors/api-error.mapper';
import { EmptyState } from '../../../../shared/components/empty-state/empty-state';
import { LoadingIndicator } from '../../../../shared/components/loading-indicator/loading-indicator';
import { PageHeader } from '../../../../shared/components/page-header/page-header';
import { ApiErrorSummary } from '../../../../shared/forms/api-error-summary/api-error-summary';
import { PlacesApiService } from '../../../places/places-api.service';
import { PlaceListItem } from '../../../places/places.models';
import { SchedulesApiService } from '../../schedules-api.service';
import { SCHEDULE_STATUSES, ScheduleListItem, ScheduleStatus } from '../../schedules.models';

@Component({
  selector: 'app-schedules-list-page',
  imports: [
    LoadingIndicator,
    ApiErrorSummary,
    EmptyState,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatOptionModule,
    MatSelectModule,
    PageHeader,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './schedules-list-page.html',
  styleUrl: './schedules-list-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SchedulesListPage {
  readonly scheduleStatuses = SCHEDULE_STATUSES;
  readonly schedules = signal<readonly ScheduleListItem[]>([]);
  readonly places = signal<readonly PlaceListItem[]>([]);
  readonly loading = signal(false);
  readonly acting = signal<string | null>(null);
  readonly error = signal<ApiError | null>(null);
  readonly filters = new FormGroup({
    placeId: new FormControl<string | null>(null),
    status: new FormControl<ScheduleStatus | null>(null),
  });

  private readonly schedulesApi = inject(SchedulesApiService);
  private readonly placesApi = inject(PlacesApiService);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    this.placesApi
      .list({ page: 1, pageSize: 100 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => this.places.set(result.items));
    this.search();
  }

  search(): void {
    this.loading.set(true);
    this.error.set(null);
    const value = this.filters.getRawValue();

    this.schedulesApi
      .list({
        placeId: value.placeId || undefined,
        status: value.status || undefined,
        page: 1,
        pageSize: 50,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.schedules.set(result.items);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.error.set(mapApiError(error));
          this.loading.set(false);
        },
      });
  }

  recurrenceSummary(schedule: ScheduleListItem): string {
    if (schedule.frequency === 'weekly') {
      return schedule.interval === 1 ? 'Всяка седмица' : `На всеки ${schedule.interval} седмици`;
    }
    return schedule.interval === 1 ? 'Всеки ден' : `На всеки ${schedule.interval} дни`;
  }

  pause(schedule: ScheduleListItem): void {
    this.runAction(schedule.id, this.schedulesApi.pause(schedule.id));
  }

  resume(schedule: ScheduleListItem): void {
    this.runAction(schedule.id, this.schedulesApi.resume(schedule.id));
  }

  archive(schedule: ScheduleListItem): void {
    this.runAction(schedule.id, this.schedulesApi.archive(schedule.id));
  }

  private runAction(id: string, action: ReturnType<SchedulesApiService['pause']>): void {
    this.acting.set(id);
    action.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.acting.set(null);
        this.search();
      },
      error: (error: unknown) => {
        this.acting.set(null);
        this.error.set(mapApiError(error));
      },
    });
  }
}
