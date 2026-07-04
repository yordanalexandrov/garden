import { Routes } from '@angular/router';

import { ScheduleCreatePage } from './pages/schedule-create-page/schedule-create-page';
import { SchedulesListPage } from './pages/schedules-list-page/schedules-list-page';

export const schedulesRoutes: Routes = [
  { path: '', pathMatch: 'full', title: 'Графици', component: SchedulesListPage },
  { path: 'new', title: 'Нов график', component: ScheduleCreatePage },
];
