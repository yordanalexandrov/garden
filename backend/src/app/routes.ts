import type { FastifyPluginAsync } from "fastify";

import type { AppConfig } from "../config/config.js";
import type { DbClient } from "../db/transaction.js";
import type { WeatherPort } from "../integrations/weather/weather.port.js";
import type { AiPort } from "../integrations/ai/ai.port.js";
import type { StoragePort } from "../modules/files/storage.port.js";
import { registerAiRoutes } from "../modules/ai/ai.routes.js";
import { registerActivitiesRoutes } from "../modules/activities/activities.routes.js";
import { registerBedsRoutes, registerPlaceBedsRoutes } from "../modules/beds/beds.routes.js";
import { registerCalendarRoutes } from "../modules/calendar/calendar.routes.js";
import { registerDashboardRoutes } from "../modules/dashboard/dashboard.routes.js";
import { registerHealthRoutes } from "../modules/health/health.routes.js";
import { registerInventoryRoutes, registerProductInventoryRoutes } from "../modules/inventory/inventory.routes.js";
import { registerPushRoutes } from "../modules/notifications/notifications.routes.js";
import { registerBedPersistentPlantsRoutes, registerPersistentBedPlantsRoutes } from "../modules/plantings/persistent-bed-plants.routes.js";
import { registerBedPlantingsRoutes, registerYearlyBedPlantingsRoutes } from "../modules/plantings/yearly-bed-plantings.routes.js";
import { registerPerennialsRoutes, registerPlacePerennialsRoutes } from "../modules/perennials/perennials.routes.js";
import { registerPlacesRoutes } from "../modules/places/places.routes.js";
import { registerPlantsRoutes } from "../modules/plants/plants.routes.js";
import { registerProblemsRoutes } from "../modules/problems/problems.routes.js";
import { registerProductUsageRuleRoutes, registerProductsRoutes } from "../modules/products/products.routes.js";
import { registerScheduleOccurrencesRoutes } from "../modules/schedules/schedule-occurrences.routes.js";
import { registerSchedulesRoutes } from "../modules/schedules/schedules.routes.js";
import { registerTasksRoutes } from "../modules/tasks/tasks.routes.js";
import { registerPlaceWeatherRoutes, registerWeatherRoutes } from "../modules/weather/weather.routes.js";
import { installAuth, type AuthPluginOptions } from "../shared/plugins/auth.js";
import { registerTestRoutes } from "./test-routes.js";

export type ApiRouteOptions = {
  enableTestRoutes?: boolean;
  auth?: AuthPluginOptions;
  db?: DbClient;
  config?: AppConfig;
  storage?: StoragePort;
  weather?: WeatherPort;
  ai?: AiPort;
};

export const API_PREFIX = "/api/v1";

export const registerApiRoutes: FastifyPluginAsync<ApiRouteOptions> = async (app, options) => {
  if (options.auth !== undefined) {
    installAuth(app, options.auth);
  }

  await app.register(registerHealthRoutes, { prefix: "/health" });

  const businessRouteOptions = {
    ...(options.db === undefined ? {} : { db: options.db }),
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.storage === undefined ? {} : { storage: options.storage }),
    ...(options.weather === undefined ? {} : { weather: options.weather }),
    ...(options.ai === undefined ? {} : { ai: options.ai })
  };
  await app.register(registerPlacesRoutes, { prefix: "/places", ...businessRouteOptions });
  await app.register(registerPlantsRoutes, { prefix: "/plants", ...businessRouteOptions });
  await app.register(registerPlacePerennialsRoutes, { prefix: "/places/:placeId/perennials", ...businessRouteOptions });
  await app.register(registerPerennialsRoutes, { prefix: "/perennials", ...businessRouteOptions });
  await app.register(registerPlaceBedsRoutes, { prefix: "/places/:placeId/beds", ...businessRouteOptions });
  await app.register(registerBedsRoutes, { prefix: "/beds", ...businessRouteOptions });
  await app.register(registerBedPersistentPlantsRoutes, { prefix: "/beds/:bedId/persistent-plants", ...businessRouteOptions });
  await app.register(registerPersistentBedPlantsRoutes, { prefix: "/persistent-bed-plants", ...businessRouteOptions });
  await app.register(registerBedPlantingsRoutes, { prefix: "/beds/:bedId/plantings", ...businessRouteOptions });
  await app.register(registerYearlyBedPlantingsRoutes, { prefix: "/plantings", ...businessRouteOptions });
  await app.register(registerProductsRoutes, { prefix: "/products", ...businessRouteOptions });
  await app.register(registerProductInventoryRoutes, { prefix: "/products", ...businessRouteOptions });
  await app.register(registerProductUsageRuleRoutes, { prefix: "/product-rules", ...businessRouteOptions });
  await app.register(registerInventoryRoutes, { prefix: "/inventory", ...businessRouteOptions });
  await app.register(registerActivitiesRoutes, { prefix: "/activities", ...businessRouteOptions });
  await app.register(registerProblemsRoutes, { prefix: "/problems", ...businessRouteOptions });
  await app.register(registerTasksRoutes, { prefix: "/tasks", ...businessRouteOptions });
  await app.register(registerSchedulesRoutes, { prefix: "/schedules", ...businessRouteOptions });
  await app.register(registerScheduleOccurrencesRoutes, { prefix: "/schedule-occurrences", ...businessRouteOptions });
  await app.register(registerPlaceWeatherRoutes, { prefix: "/places/:placeId/weather", ...businessRouteOptions });
  await app.register(registerWeatherRoutes, { prefix: "/weather", ...businessRouteOptions });
  await app.register(registerCalendarRoutes, { prefix: "/calendar", ...businessRouteOptions });
  await app.register(registerDashboardRoutes, { prefix: "/dashboard", ...businessRouteOptions });
  await app.register(registerAiRoutes, { prefix: "/ai", ...businessRouteOptions });
  await app.register(registerPushRoutes, { prefix: "/push", ...businessRouteOptions });

  if (options.enableTestRoutes === true) {
    await app.register(registerTestRoutes, { prefix: "/__test" });
  }
};
