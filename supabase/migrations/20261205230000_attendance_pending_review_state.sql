-- QR-065.3: add a durable marker for an open session detached from the
-- operational sequence. This migration only adds the enum value; its use is
-- intentionally introduced by the following migration after this commits.
begin;
alter type public.attendance_session_status add value if not exists 'pending_review';
commit;
