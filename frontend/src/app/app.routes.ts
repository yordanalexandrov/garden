import { Route, Routes } from '@angular/router';

import { LoginPage } from './features/auth/pages/login-page/login-page';
import { BedDetailPage } from './features/beds/pages/bed-detail-page/bed-detail-page';
import { BedEditPage } from './features/beds/pages/bed-edit-page/bed-edit-page';
import { inventoryRoutes } from './features/inventory/inventory.routes';
import { NotFoundPage } from './features/not-found/not-found-page';
import { FeaturePlaceholderPage } from './features/placeholders/feature-placeholder-page';
import { placesRoutes } from './features/places/places.routes';
import { plantsRoutes } from './features/plants/plants.routes';
import { productRulesRoutes, productsRoutes } from './features/products/products.routes';

const placeholderRoute = (path: string, title: string, pathMatch?: 'full'): Route => ({
  path,
  pathMatch,
  title,
  component: FeaturePlaceholderPage,
  data: { title },
});

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: 'login', title: 'Sign in', component: LoginPage },
  {
    path: 'dashboard',
    loadChildren: () =>
      import('./features/dashboard/dashboard.routes').then((module) => module.dashboardRoutes),
  },
  { path: 'places', children: placesRoutes },
  { path: 'beds/:bedId/edit', title: 'Edit Bed', component: BedEditPage },
  { path: 'beds/:bedId', title: 'Bed Detail', component: BedDetailPage },
  { path: 'plants', children: plantsRoutes },
  { path: 'products', children: productsRoutes },
  { path: 'product-rules', children: productRulesRoutes },
  { path: 'inventory', children: inventoryRoutes },
  {
    path: 'activities',
    loadChildren: () =>
      import('./features/activities/activities.routes').then((module) => module.activitiesRoutes),
  },
  {
    path: 'problems',
    loadChildren: () =>
      import('./features/problems/problems.routes').then((module) => module.problemsRoutes),
  },
  {
    path: 'calendar',
    loadChildren: () =>
      import('./features/calendar/calendar.routes').then((module) => module.calendarRoutes),
  },
  {
    path: 'tasks',
    loadChildren: () =>
      import('./features/tasks/tasks.routes').then((module) => module.tasksRoutes),
  },
  {
    path: 'schedules',
    loadChildren: () =>
      import('./features/schedules/schedules.routes').then((module) => module.schedulesRoutes),
  },
  {
    path: 'ai',
    loadChildren: () => import('./features/ai/ai.routes').then((module) => module.aiRoutes),
  },
  {
    path: 'settings',
    children: [
      placeholderRoute('', 'Settings', 'full'),
      {
        path: 'notifications',
        title: 'Notification Settings',
        loadComponent: () =>
          import(
            './features/settings/notifications/pages/notification-settings-page/notification-settings-page'
          ).then((module) => module.NotificationSettingsPage),
      },
      placeholderRoute('account', 'Account Settings'),
    ],
  },
  {
    path: '**',
    title: 'Page not found',
    component: NotFoundPage,
    data: { title: 'Page not found' },
  },
];
