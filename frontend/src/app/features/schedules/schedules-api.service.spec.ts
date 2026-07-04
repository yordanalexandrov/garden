import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { ApiClient } from '../../core/api/api-client';
import { SchedulesApiService } from './schedules-api.service';

describe('SchedulesApiService', () => {
  const api = { get: vi.fn(), post: vi.fn() };

  beforeEach(() => {
    api.get.mockReturnValue(of({ items: [], page: 1, pageSize: 20, total: 0 }));
    api.post.mockReturnValue(of({}));
    TestBed.configureTestingModule({
      providers: [{ provide: ApiClient, useValue: api }],
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
  });

  it('lists schedules with filters', () => {
    const service = TestBed.inject(SchedulesApiService);

    service.list({ placeId: 'place-1', status: 'active', page: 1, pageSize: 50 }).subscribe();

    expect(api.get).toHaveBeenCalledWith('/schedules', {
      params: { placeId: 'place-1', status: 'active', page: 1, pageSize: 50 },
    });
  });

  it('creates a schedule', () => {
    const service = TestBed.inject(SchedulesApiService);
    const request = {
      placeId: 'place-1',
      activityType: 'watering' as const,
      targetScopeType: 'all_beds_in_place' as const,
      frequency: 'weekly' as const,
      interval: 1,
      weekdays: [1, 3, 5],
      timeOfDay: '09:00',
      startsOn: '2026-07-01',
    };

    service.create(request).subscribe();

    expect(api.post).toHaveBeenCalledWith('/schedules', request);
  });

  it('snoozes an occurrence with the chosen type', () => {
    const service = TestBed.inject(SchedulesApiService);

    service.snoozeOccurrence('occ-1', 'half_day').subscribe();

    expect(api.post).toHaveBeenCalledWith('/schedule-occurrences/occ-1/snooze', { type: 'half_day' });
  });

  it('discards an occurrence', () => {
    const service = TestBed.inject(SchedulesApiService);

    service.discardOccurrence('occ-1').subscribe();

    expect(api.post).toHaveBeenCalledWith('/schedule-occurrences/occ-1/discard', {});
  });
});
