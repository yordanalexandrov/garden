import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { NotificationTestDialog } from './notification-test-dialog';

function setup(close = vi.fn()): {
  fixture: ComponentFixture<NotificationTestDialog>;
  close: ReturnType<typeof vi.fn>;
} {
  TestBed.configureTestingModule({
    imports: [NotificationTestDialog],
    providers: [provideNoopAnimations(), { provide: MatDialogRef, useValue: { close } }],
  });

  const fixture = TestBed.createComponent(NotificationTestDialog);
  fixture.detectChanges();
  return { fixture, close };
}

describe('NotificationTestDialog', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('closes with the trimmed request and omits an empty tag', () => {
    const { fixture, close } = setup();
    const component = fixture.componentInstance;

    component.form.patchValue({ title: '  Тест  ', body: '  Здравей  ', tag: '  ', type: 'task_reminder' });
    component.submit();

    expect(close).toHaveBeenCalledWith({ title: 'Тест', body: 'Здравей', type: 'task_reminder' });
  });

  it('includes a non-empty tag in the request', () => {
    const { fixture, close } = setup();
    const component = fixture.componentInstance;

    component.form.patchValue({ title: 'T', body: 'B', tag: 'manual', type: 'schedule_occurrence' });
    component.submit();

    expect(close).toHaveBeenCalledWith({
      title: 'T',
      body: 'B',
      type: 'schedule_occurrence',
      tag: 'manual',
    });
  });

  it('does not close when required fields are missing', () => {
    const { fixture, close } = setup();
    const component = fixture.componentInstance;

    component.form.patchValue({ title: '', body: '', tag: '', type: 'task_reminder' });
    component.submit();

    expect(close).not.toHaveBeenCalled();
  });

  it('closes with no result on cancel', () => {
    const { fixture, close } = setup();

    fixture.componentInstance.cancel();

    expect(close).toHaveBeenCalledWith();
  });
});
