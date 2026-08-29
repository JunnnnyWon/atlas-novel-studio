BEGIN;

ALTER TABLE atlas2_audit_events DROP CONSTRAINT IF EXISTS atlas2_audit_events_action_check;
ALTER TABLE atlas2_audit_events ADD CONSTRAINT atlas2_audit_events_action_check
  CHECK (action IN (
    'canon.approve',
    'canon.reject',
    'canon.retire',
    'assist.apply',
    'note.accept',
    'review.report'
  ));

COMMIT;
