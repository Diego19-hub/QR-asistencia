import type { SupabaseClient } from "@supabase/supabase-js";

export type OwnerDirectAcknowledgementStatus = "pending" | "confirmed";
export type OwnerDirectAcknowledgementRecord = {
  status: OwnerDirectAcknowledgementStatus;
  recordVersion: number;
  recordHash: string;
  capturedAt: string;
};

export function isOwnerDirectAcknowledgedVersion(
  record: { sessionId: string; recordVersion: number; recordHash: string },
  acknowledgements: ReadonlySet<string>,
) {
  return acknowledgements.has(`${record.sessionId}:${record.recordVersion}:${record.recordHash}`);
}

/** Loads only the direct-record sessions in the current, already authorized page. */
export async function loadOwnerDirectAcknowledgementStatuses(
  supabase: SupabaseClient,
  companyId: string,
  sessionIds: string[],
): Promise<{ statuses: Map<string, OwnerDirectAcknowledgementStatus>; records: Map<string, OwnerDirectAcknowledgementRecord>; error: unknown | null }> {
  const statuses = new Map<string, OwnerDirectAcknowledgementStatus>();
  const records = new Map<string, OwnerDirectAcknowledgementRecord>();
  if (!sessionIds.length) return { statuses, records, error: null };
  const { data: rawEntries, error: entriesError } = await supabase.rpc("owner_direct_acknowledgement_statuses", {
    p_company_id: companyId,
    p_session_ids: sessionIds,
  });
  if (entriesError) return { statuses, records, error: entriesError };
  const entries = rawEntries as Array<{ session_id: string; record_version: number; record_hash: string; captured_at: string }> | null;
  if (!entries?.length) return { statuses, records, error: null };
  const { data: acknowledgements, error: acknowledgementsError } = await supabase.from("attendance_owner_direct_acknowledgements")
    .select("session_id,record_version,record_hash")
    .eq("company_id", companyId).in("session_id", entries.map((entry) => entry.session_id));
  if (acknowledgementsError) return { statuses, records, error: acknowledgementsError };
  const acknowledged = new Set((acknowledgements ?? []).map((item) => `${item.session_id}:${item.record_version}:${item.record_hash}`));
  for (const entry of entries) {
    const status = isOwnerDirectAcknowledgedVersion({ sessionId: entry.session_id, recordVersion: entry.record_version, recordHash: entry.record_hash }, acknowledged) ? "confirmed" : "pending";
    statuses.set(entry.session_id, status);
    records.set(entry.session_id, { status, recordVersion: entry.record_version, recordHash: entry.record_hash, capturedAt: entry.captured_at });
  }
  return { statuses, records, error: null };
}
