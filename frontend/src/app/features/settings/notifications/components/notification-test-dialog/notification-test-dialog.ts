import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { SendTestNotificationRequest, TestNotificationType } from '../../notifications.models';

interface TestTypeOption {
  readonly value: TestNotificationType;
  readonly label: string;
}

/**
 * Temporary developer tool: collects the fields of a push notification and
 * returns them so the settings page can trigger a manual test send. Purely a
 * form; it performs no I/O itself.
 */
@Component({
  selector: 'app-notification-test-dialog',
  imports: [
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
  ],
  templateUrl: './notification-test-dialog.html',
  styleUrl: './notification-test-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationTestDialog {
  private readonly dialogRef = inject(
    MatDialogRef<NotificationTestDialog, SendTestNotificationRequest>,
  );
  private readonly fb = inject(FormBuilder);

  readonly typeOptions: readonly TestTypeOption[] = [
    { value: 'schedule_occurrence', label: 'Поливане (schedule_occurrence)' },
    { value: 'task_reminder', label: 'Напомняне за задача (task_reminder)' },
  ];

  readonly form = this.fb.group({
    title: ['Тест', [Validators.required, Validators.maxLength(120)]],
    body: ['Тестова нотификация', [Validators.required, Validators.maxLength(300)]],
    tag: ['', [Validators.maxLength(120)]],
    type: this.fb.control<TestNotificationType>('schedule_occurrence', {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  cancel(): void {
    this.dialogRef.close();
  }

  submit(): void {
    if (this.form.invalid) return;

    const { title, body, tag, type } = this.form.getRawValue();
    const trimmedTag = tag?.trim();

    this.dialogRef.close({
      title: title!.trim(),
      body: body!.trim(),
      type: type!,
      ...(trimmedTag ? { tag: trimmedTag } : {}),
    });
  }
}
