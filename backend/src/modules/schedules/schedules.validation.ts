import { z } from "zod";

import { paginationQuerySchema, uuidSchema } from "../../shared/validation/common-schemas.js";
import { TARGET_SCOPE_TYPES } from "../targets/target-resolver.types.js";
import { SCHEDULE_ACTIVITY_TYPES, SCHEDULE_FREQUENCIES, SCHEDULE_STATUSES, SNOOZE_TYPES } from "./schedule.types.js";

const optionalTextBodyFieldSchema = z.string().trim().nullable().optional();
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD date");
const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM time");
const weekdaysSchema = z.array(z.number().int().min(0).max(6)).min(1);
const intervalSchema = z.number().int().min(1);
const amountMinutesSchema = z.number().int().positive().nullable().optional();
const maxOccurrencesSchema = z.number().int().positive().nullable().optional();

const optionalTargetSelectionSchema = z
  .object({
    perennialIds: z.array(uuidSchema).optional(),
    bedIds: z.array(uuidSchema).optional(),
    yearlyPlantingIds: z.array(uuidSchema).optional(),
    persistentBedPlantIds: z.array(uuidSchema).optional()
  })
  .strict()
  .optional();

export const scheduleParamsSchema = z.object({
  scheduleId: uuidSchema
});

export const occurrenceParamsSchema = z.object({
  occurrenceId: uuidSchema
});

export const snoozeOccurrenceBodySchema = z
  .object({
    type: z.enum(SNOOZE_TYPES)
  })
  .strict();

export const scheduleListQuerySchema = paginationQuerySchema.extend({
  placeId: z.preprocess((value) => (value === undefined || value === "" ? undefined : value), uuidSchema.optional()),
  status: z.enum(SCHEDULE_STATUSES).optional()
});

export const createScheduleBodySchema = z
  .object({
    placeId: uuidSchema,
    activityType: z.enum(SCHEDULE_ACTIVITY_TYPES).default("watering"),
    name: optionalTextBodyFieldSchema,
    amountMinutes: amountMinutesSchema,
    notes: optionalTextBodyFieldSchema,
    targetScopeType: z.enum(TARGET_SCOPE_TYPES),
    targetSelection: optionalTargetSelectionSchema,
    frequency: z.enum(SCHEDULE_FREQUENCIES),
    interval: intervalSchema.default(1),
    weekdays: weekdaysSchema.optional(),
    timeOfDay: timeOfDaySchema.default("09:00"),
    startsOn: dateOnlySchema,
    endsOn: dateOnlySchema.nullable().optional(),
    maxOccurrences: maxOccurrencesSchema
  })
  .strict()
  .superRefine((body, ctx) => {
    validateRecurrence(body, ctx);
    validateEndsOn(body.startsOn, body.endsOn, ctx);
    validateTargetSelectionForScope(body, ctx);
  });

export const updateScheduleBodySchema = z
  .object({
    name: optionalTextBodyFieldSchema,
    amountMinutes: amountMinutesSchema,
    notes: optionalTextBodyFieldSchema,
    targetScopeType: z.enum(TARGET_SCOPE_TYPES).optional(),
    targetSelection: optionalTargetSelectionSchema,
    frequency: z.enum(SCHEDULE_FREQUENCIES).optional(),
    interval: intervalSchema.optional(),
    weekdays: weekdaysSchema.nullable().optional(),
    timeOfDay: timeOfDaySchema.optional(),
    startsOn: dateOnlySchema.optional(),
    endsOn: dateOnlySchema.nullable().optional(),
    maxOccurrences: maxOccurrencesSchema
  })
  .strict()
  .superRefine((body, ctx) => {
    if (Object.keys(body).length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["body"], message: "must contain at least one editable field" });
    }

    if (body.frequency !== undefined) {
      validateRecurrence({ frequency: body.frequency, weekdays: body.weekdays ?? undefined }, ctx);
    }

    if (body.targetSelection !== undefined && body.targetScopeType === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetScopeType"],
        message: "is required when targetSelection is provided"
      });
    }

    if (body.targetScopeType !== undefined) {
      validateTargetSelectionForScope(
        { targetScopeType: body.targetScopeType, targetSelection: body.targetSelection },
        ctx
      );
    }
  });

export type ScheduleParams = z.infer<typeof scheduleParamsSchema>;
export type OccurrenceParams = z.infer<typeof occurrenceParamsSchema>;
export type SnoozeOccurrenceBody = z.infer<typeof snoozeOccurrenceBodySchema>;
export type ScheduleListQuery = z.infer<typeof scheduleListQuerySchema>;
export type CreateScheduleBody = z.infer<typeof createScheduleBodySchema>;
export type UpdateScheduleBody = z.infer<typeof updateScheduleBodySchema>;

type TargetSelectionBody = z.infer<NonNullable<typeof optionalTargetSelectionSchema>>;
type RecurrenceBody = {
  frequency: (typeof SCHEDULE_FREQUENCIES)[number];
  weekdays?: number[] | null | undefined;
};
type ScopeBody = {
  targetScopeType: (typeof TARGET_SCOPE_TYPES)[number];
  targetSelection?: TargetSelectionBody | null | undefined;
};

function validateRecurrence(body: RecurrenceBody, ctx: z.RefinementCtx): void {
  if (body.frequency === "weekly") {
    if (body.weekdays === undefined || body.weekdays === null || body.weekdays.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["weekdays"],
        message: "is required for weekly schedules"
      });
    }
    return;
  }

  if (body.weekdays !== undefined && body.weekdays !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["weekdays"],
      message: "is only allowed for weekly schedules"
    });
  }
}

function validateEndsOn(startsOn: string, endsOn: string | null | undefined, ctx: z.RefinementCtx): void {
  if (endsOn !== undefined && endsOn !== null && endsOn < startsOn) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["endsOn"],
      message: "must be on or after startsOn"
    });
  }
}

function validateTargetSelectionForScope(body: ScopeBody, ctx: z.RefinementCtx): void {
  const selection = body.targetSelection ?? {};
  const allowedField = allowedSelectionField(body.targetScopeType);

  for (const field of ["perennialIds", "bedIds", "yearlyPlantingIds", "persistentBedPlantIds"] as const) {
    if (allowedField !== field && selection[field] !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetSelection", field],
        message: "is not allowed for this target scope"
      });
    }
  }

  if (allowedField === undefined) {
    return;
  }

  const ids = selection[allowedField];
  if (ids === undefined || ids.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["targetSelection", allowedField],
      message: "must contain at least one id"
    });
    return;
  }

  if (body.targetScopeType === "single_bed" && ids.length !== 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["targetSelection", allowedField],
      message: "must contain exactly 1 id"
    });
  }

  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["targetSelection", allowedField],
      message: "must not contain duplicate ids"
    });
  }
}

function allowedSelectionField(scope: (typeof TARGET_SCOPE_TYPES)[number]):
  | "perennialIds"
  | "bedIds"
  | "yearlyPlantingIds"
  | "persistentBedPlantIds"
  | undefined {
  switch (scope) {
    case "selected_perennials":
      return "perennialIds";
    case "selected_beds":
    case "single_bed":
      return "bedIds";
    case "selected_yearly_plantings":
      return "yearlyPlantingIds";
    case "selected_persistent_bed_plants":
      return "persistentBedPlantIds";
    case "whole_place":
    case "all_perennials_in_place":
    case "all_beds_in_place":
      return undefined;
  }
}
