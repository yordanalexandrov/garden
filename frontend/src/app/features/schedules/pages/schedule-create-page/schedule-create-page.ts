import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatOptionModule } from '@angular/material/core';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';

import { ApiError } from '../../../../core/errors/api-error';
import { mapApiError } from '../../../../core/errors/api-error.mapper';
import { PageHeader } from '../../../../shared/components/page-header/page-header';
import { ApiErrorSummary } from '../../../../shared/forms/api-error-summary/api-error-summary';
import {
  BulkTargetIntent,
  BulkTargetSelector,
} from '../../../../shared/selectors/bulk-target-selector/bulk-target-selector';
import { PlacesApiService } from '../../../places/places-api.service';
import { PlaceListItem } from '../../../places/places.models';
import { SchedulesApiService } from '../../schedules-api.service';
import { CreateScheduleRequest, Frequency } from '../../schedules.models';

type EndMode = 'never' | 'until' | 'count';

const WEEKDAY_OPTIONS: readonly { readonly value: number; readonly label: string }[] = [
  { value: 1, label: 'Пон' },
  { value: 2, label: 'Вт' },
  { value: 3, label: 'Ср' },
  { value: 4, label: 'Чет' },
  { value: 5, label: 'Пет' },
  { value: 6, label: 'Съб' },
  { value: 0, label: 'Нед' },
];

function localDateString(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

@Component({
  selector: 'app-schedule-create-page',
  imports: [
    ApiErrorSummary,
    BulkTargetSelector,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatOptionModule,
    MatRadioModule,
    MatSelectModule,
    PageHeader,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './schedule-create-page.html',
  styleUrl: './schedule-create-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleCreatePage {
  readonly weekdayOptions = WEEKDAY_OPTIONS;
  readonly places = signal<readonly PlaceListItem[]>([]);
  readonly saving = signal(false);
  readonly error = signal<ApiError | null>(null);
  readonly targetIntent = signal<BulkTargetIntent | null>(null);

  readonly form = new FormGroup({
    placeId: new FormControl<string | null>(null, { validators: [Validators.required] }),
    name: new FormControl<string>('', { nonNullable: true }),
    amountMinutes: new FormControl<number | null>(null),
    frequency: new FormControl<Frequency>('weekly', { nonNullable: true }),
    interval: new FormControl<number>(1, { nonNullable: true, validators: [Validators.min(1)] }),
    weekdays: new FormControl<readonly number[]>([1, 3, 5], { nonNullable: true }),
    timeOfDay: new FormControl<string>('09:00', { nonNullable: true }),
    startsOn: new FormControl<string>(localDateString(), { nonNullable: true }),
    endMode: new FormControl<EndMode>('never', { nonNullable: true }),
    endsOn: new FormControl<string | null>(null),
    maxOccurrences: new FormControl<number | null>(null),
    notes: new FormControl<string>('', { nonNullable: true }),
  });

  readonly placeId = signal<string | null>(null);
  readonly isWeekly = computed(() => this.form.controls.frequency.value === 'weekly');

  private readonly schedulesApi = inject(SchedulesApiService);
  private readonly placesApi = inject(PlacesApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    this.placesApi
      .list({ page: 1, pageSize: 100 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        this.places.set(result.items);
        if (result.items.length === 1) {
          this.form.controls.placeId.setValue(result.items[0].id);
          this.placeId.set(result.items[0].id);
        }
      });

    this.form.controls.placeId.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((placeId) => this.placeId.set(placeId));
  }

  onTargetIntent(intent: BulkTargetIntent): void {
    this.targetIntent.set(intent);
  }

  submit(): void {
    this.form.markAllAsTouched();
    const intent = this.targetIntent();
    if (this.form.invalid || !intent) {
      return;
    }

    const value = this.form.getRawValue();
    const request: CreateScheduleRequest = {
      placeId: value.placeId as string,
      activityType: 'watering',
      targetScopeType: intent.targetScopeType,
      frequency: value.frequency,
      interval: value.interval,
      timeOfDay: value.timeOfDay,
      startsOn: value.startsOn,
      ...(value.name.trim() ? { name: value.name.trim() } : {}),
      ...(value.amountMinutes ? { amountMinutes: value.amountMinutes } : {}),
      ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
      ...(intent.targetSelection ? { targetSelection: intent.targetSelection } : {}),
      ...(value.frequency === 'weekly' ? { weekdays: value.weekdays } : {}),
      ...(value.endMode === 'until' && value.endsOn ? { endsOn: value.endsOn } : {}),
      ...(value.endMode === 'count' && value.maxOccurrences
        ? { maxOccurrences: value.maxOccurrences }
        : {}),
    };

    this.saving.set(true);
    this.error.set(null);
    this.schedulesApi
      .create(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          void this.router.navigate(['/schedules']);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(mapApiError(error));
        },
      });
  }
}
